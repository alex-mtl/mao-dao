<?php

namespace App\Http\Controllers;

use App\Models\CoinOrder;
use App\Models\CoinTransaction;
use App\Services\Coins\CoinPacks;
use App\Services\Coins\CoinPurchases;
use App\Services\Coins\PayPalClient;
use App\Services\Coins\Wallet;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use Inertia\Inertia;
use Inertia\Response;
use Symfony\Component\HttpFoundation\Response as HttpResponse;

/** The "Wallet" tab of the profile: balance, history, buying coins with PayPal. */
class WalletController extends Controller
{
    public function __construct(private Wallet $wallet, private PayPalClient $paypal, private CoinPurchases $purchases) {}

    public function index(Request $request): Response
    {
        $user = $request->user();

        return Inertia::render('Profile/Wallet', [
            'balance' => $this->wallet->balance($user),
            'status' => session('wallet_status'),
            'pendingOrders' => CoinOrder::where('user_id', $user->id)->where('status', CoinOrder::PENDING)->count(),
            'transactions' => CoinTransaction::where('user_id', $user->id)->orderByDesc('id')->paginate(20)
                ->through(fn (CoinTransaction $t) => [
                    'id' => $t->id,
                    'amount' => $t->amount,
                    'balanceAfter' => $t->balance_after,
                    'type' => $t->type,
                    'note' => $t->meta['note'] ?? null,
                    'at' => $t->created_at?->toIso8601String(),
                ]),
        ]);
    }

    public function topUp(Request $request): Response
    {
        return Inertia::render('Profile/TopUp', [
            'balance' => $this->wallet->balance($request->user()),
            'packs' => CoinPacks::all(),
            'currency' => config('coins.currency'),
            'available' => $this->paypal->availableTo($request->user()),
            'sandbox' => $this->paypal->configured() && ! $this->paypal->live(),
            'status' => session('wallet_status'),
        ]);
    }

    /** creates the PayPal order and leaves for PayPal's page */
    public function store(Request $request): HttpResponse
    {
        $validated = $request->validate(['pack' => ['required', 'string', Rule::in(array_keys(config('coins.packs')))]]);
        abort_unless($this->paypal->availableTo($request->user()), 403);

        try {
            $url = $this->purchases->start($request->user(), $validated['pack']);
        } catch (\Throwable $e) {
            report($e);

            return redirect()->route('wallet.top-up')->with('wallet_status', 'error');
        }

        return Inertia::location($url);
    }

    /** PayPal sends the buyer here after they approve the payment (?token=<PayPal order id>) */
    public function paypalReturn(Request $request): RedirectResponse
    {
        $token = (string) $request->query('token');
        abort_if($token === '', 404);
        $order = CoinOrder::where('paypal_order_id', $token)->where('user_id', $request->user()->id)->firstOrFail();

        try {
            $status = $this->purchases->capture($order);
        } catch (\Throwable $e) {
            report($e);

            // the webhook will finish it if the money was taken
            return redirect()->route('wallet.index')->with('wallet_status', 'processing');
        }

        return redirect()->route('wallet.index')->with('wallet_status', match ($status) {
            CoinOrder::COMPLETED => 'completed',
            CoinOrder::PENDING => 'processing',
            default => 'failed',
        });
    }

    public function paypalCancel(): RedirectResponse
    {
        return redirect()->route('wallet.top-up')->with('wallet_status', 'cancelled');
    }
}
