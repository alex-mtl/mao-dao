<?php

namespace App\Http\Controllers;

use App\Models\CoinOrder;
use App\Services\Coins\CoinPurchases;
use App\Services\Coins\PayPalClient;
use Illuminate\Http\Request;
use Illuminate\Http\Response;

/**
 * PayPal's notifications: finishes a purchase whose buyer never came back, and takes coins back on
 * refunds. Signature checked with PayPal. A failure answers 500 so that PayPal sends it again.
 */
class PayPalWebhookController extends Controller
{
    public function __invoke(Request $request, PayPalClient $paypal, CoinPurchases $purchases): Response
    {
        $fields = [];
        foreach (['auth_algo', 'cert_url', 'transmission_id', 'transmission_sig', 'transmission_time'] as $field) {
            $fields[$field] = (string) $request->header('paypal-'.str_replace('_', '-', $field));
        }
        abort_if(in_array('', $fields, true) || ! $paypal->verifyWebhook($fields, $request->getContent()), 400);

        $event = (string) $request->input('event_type');
        $resource = (array) $request->input('resource');

        if ($event === 'CHECKOUT.ORDER.APPROVED') {
            if ($order = CoinOrder::where('paypal_order_id', $resource['id'] ?? '')->first()) {
                $purchases->capture($order);
            }
        } elseif (in_array($event, ['PAYMENT.CAPTURE.COMPLETED', 'PAYMENT.CAPTURE.PENDING', 'PAYMENT.CAPTURE.DENIED', 'PAYMENT.CAPTURE.DECLINED'], true)) {
            $orderId = $resource['supplementary_data']['related_ids']['order_id'] ?? null;
            if ($orderId && $order = CoinOrder::where('paypal_order_id', $orderId)->first()) {
                $purchases->settle($order, $resource);
            }
        } elseif (in_array($event, ['PAYMENT.CAPTURE.REFUNDED', 'PAYMENT.CAPTURE.REVERSED'], true)) {
            // the resource is the refund; its "up" link is the capture it belongs to
            $up = collect($resource['links'] ?? [])->firstWhere('rel', 'up')['href'] ?? null;
            $captureId = $up ? basename((string) parse_url($up, PHP_URL_PATH)) : ($resource['id'] ?? null);
            if ($captureId && $order = CoinOrder::where('paypal_capture_id', $captureId)->first()) {
                $cents = (int) round(((float) ($resource['amount']['value'] ?? 0)) * 100);
                $purchases->refunded($order, (string) ($resource['id'] ?? $captureId), $cents);
            }
        }

        return response()->noContent();
    }
}
