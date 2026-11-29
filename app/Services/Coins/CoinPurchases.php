<?php

declare(strict_types=1);

namespace App\Services\Coins;

use App\Models\CoinOrder;
use App\Models\CoinTransaction;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use RuntimeException;

/**
 * Buying a coin pack with PayPal: create the order, send the buyer to PayPal, capture the money
 * when they come back, credit the coins. The buyer's return and PayPal's webhooks both end here and
 * may arrive in any order or more than once - coins are credited once (coin_orders.credited_at).
 */
class CoinPurchases
{
    public function __construct(private PayPalClient $paypal, private Wallet $wallet) {}

    /** @return string the PayPal page to send the buyer to */
    public function start(User $user, string $packKey): string
    {
        $pack = CoinPacks::find($packKey) ?? throw new RuntimeException("Unknown coin pack {$packKey}");

        $order = CoinOrder::create([
            'user_id' => $user->id,
            'pack' => $packKey,
            'coins' => $pack['coins'],
            'amount_cents' => $pack['cents'],
            'currency' => config('coins.currency'),
            'status' => CoinOrder::CREATED,
            'live' => $this->paypal->live(),
        ]);

        $name = number_format($pack['coins'], 0, '.', ' ').' coins - Mao Dao';
        $money = ['currency_code' => $order->currency, 'value' => $order->amountValue()];

        $response = $this->paypal->createOrder([
            'intent' => 'CAPTURE',
            'purchase_units' => [[
                'custom_id' => (string) $order->id,
                'description' => $name,
                'amount' => $money + ['breakdown' => ['item_total' => $money]],
                'items' => [['name' => $name, 'quantity' => '1', 'category' => 'DIGITAL_GOODS', 'unit_amount' => $money]],
            ]],
            'payment_source' => ['paypal' => ['experience_context' => [
                'brand_name' => 'Mao Dao',
                'shipping_preference' => 'NO_SHIPPING',
                'user_action' => 'PAY_NOW',
                'return_url' => route('wallet.paypal.return'),
                'cancel_url' => route('wallet.paypal.cancel'),
            ]]],
        ], 'coin-order-'.$order->id.'-'.$order->created_at->timestamp)->throw();

        $url = collect($response->json('links'))->first(fn ($link) => in_array($link['rel'], ['payer-action', 'approve'], true))['href'] ?? null;
        if (! $response->json('id') || ! $url) {
            throw new RuntimeException('PayPal did not return an order to approve.');
        }
        $order->update(['paypal_order_id' => $response->json('id')]);

        return $url;
    }

    /**
     * Takes the money of an order the buyer approved and credits the coins.
     *
     * @return string the order's status afterwards
     */
    public function capture(CoinOrder $order): string
    {
        if ($order->status !== CoinOrder::CREATED) {
            return $order->status;
        }

        $response = $this->paypal->captureOrder($order->paypal_order_id, 'coin-capture-'.$order->paypal_order_id);
        if ($response->status() === 422 && $response->json('details.0.issue') === 'ORDER_ALREADY_CAPTURED') {
            $response = $this->paypal->getOrder($order->paypal_order_id);
        }
        if ($response->status() === 422) {
            // not approved, card declined, ...: nothing was taken
            Log::warning('PayPal capture refused', ['order' => $order->id, 'issue' => $response->json('details.0.issue')]);

            return $order->status;
        }
        $capture = $response->throw()->json('purchase_units.0.payments.captures.0');

        return $capture ? $this->settle($order, $capture) : $order->status;
    }

    /** applies the state of a PayPal capture to the order; @return string the order's status */
    public function settle(CoinOrder $order, array $capture): string
    {
        return DB::transaction(function () use ($order, $capture) {
            $order = CoinOrder::lockForUpdate()->findOrFail($order->id);
            if ($order->credited_at || $order->status === CoinOrder::REFUNDED) {
                return $order->status;
            }

            $state = $capture['status'] ?? '';
            $captureId = $capture['id'] ?? null;
            if (! $captureId) {
                return $order->status;
            }

            if ($state === 'PENDING') {
                $order->update(['status' => CoinOrder::PENDING, 'paypal_capture_id' => $captureId]);
            } elseif (in_array($state, ['DECLINED', 'DENIED', 'FAILED'], true)) {
                $order->update(['status' => CoinOrder::FAILED, 'paypal_capture_id' => $captureId]);
            } elseif ($state === 'COMPLETED') {
                if (($capture['amount']['value'] ?? null) !== $order->amountValue()
                    || ($capture['amount']['currency_code'] ?? null) !== $order->currency) {
                    Log::error('PayPal capture does not match the order', ['order' => $order->id, 'capture' => $captureId]);
                    $order->update(['status' => CoinOrder::FAILED, 'paypal_capture_id' => $captureId]);

                    return $order->status;
                }
                if ($order->user_id) {
                    $this->wallet->credit($order->user_id, $order->coins, CoinTransaction::PURCHASE, 'paypal:'.$captureId, [
                        'order_id' => $order->id,
                        'cents' => $order->amount_cents,
                        'currency' => $order->currency,
                    ]);
                }
                $order->update(['status' => CoinOrder::COMPLETED, 'paypal_capture_id' => $captureId, 'credited_at' => now()]);
            }

            return $order->status;
        });
    }

    /**
     * PayPal gave money back (refund, reversal, chargeback): take back the same share of the coins,
     * even if they are already spent (the balance may go negative).
     */
    public function refunded(CoinOrder $order, string $refundId, int $cents): void
    {
        DB::transaction(function () use ($order, $refundId, $cents) {
            $order = CoinOrder::lockForUpdate()->findOrFail($order->id);
            $seen = $order->refund_ids ?? [];
            if (in_array($refundId, $seen, true)) {
                return;
            }

            $before = $order->refunded_cents;
            $after = min($order->amount_cents, $before + max(0, $cents));
            $coins = intdiv($order->coins * $after, $order->amount_cents) - intdiv($order->coins * $before, $order->amount_cents);

            if ($order->credited_at && $order->user_id && $coins > 0) {
                $this->wallet->debit($order->user_id, $coins, CoinTransaction::REFUND, 'paypal-refund:'.$refundId,
                    ['order_id' => $order->id], allowNegative: true);
            }

            $order->update([
                'refunded_cents' => $after,
                'refund_ids' => [...$seen, $refundId],
                'status' => $after >= $order->amount_cents ? CoinOrder::REFUNDED : $order->status,
            ]);
        });
    }
}
