<?php

use App\Models\CoinOrder;
use App\Models\CoinTransaction;
use App\Models\User;
use App\Services\Coins\CoinPacks;
use App\Services\Coins\InsufficientCoins;
use App\Services\Coins\Wallet;
use Illuminate\Support\Facades\Http;

beforeEach(function () {
    config([
        'services.paypal.mode' => 'sandbox',
        'services.paypal.client_id' => 'test-client',
        'services.paypal.secret' => 'test-secret',
        'services.paypal.webhook_id' => 'WH-1',
    ]);
    Http::preventStrayRequests();
});

function fakeCapture(string $value = '0.50', string $status = 'COMPLETED'): array
{
    return ['id' => 'CAP-1', 'status' => $status, 'amount' => ['value' => $value, 'currency_code' => 'USD']];
}

function fakePayPal(?array $capture = null, string $verification = 'SUCCESS'): void
{
    Http::fake([
        '*/v1/oauth2/token' => Http::response(['access_token' => 't', 'expires_in' => 3600]),
        '*/v1/notifications/verify-webhook-signature' => Http::response(['verification_status' => $verification]),
        '*/v2/checkout/orders/ORDER-1/capture' => Http::response(['purchase_units' => [['payments' => ['captures' => [$capture ?? fakeCapture()]]]]], 201),
        '*/v2/checkout/orders' => Http::response(['id' => 'ORDER-1', 'links' => [['rel' => 'payer-action', 'href' => 'https://www.sandbox.paypal.com/checkoutnow?token=ORDER-1']]], 201),
    ]);
}

function paypalEvent(string $type, array $resource)
{
    return test()->postJson('/internal/paypal/webhook', ['event_type' => $type, 'resource' => $resource], [
        'PAYPAL-AUTH-ALGO' => 'SHA256withRSA',
        'PAYPAL-CERT-URL' => 'https://api.paypal.com/cert',
        'PAYPAL-TRANSMISSION-ID' => 'id',
        'PAYPAL-TRANSMISSION-SIG' => 'sig',
        'PAYPAL-TRANSMISSION-TIME' => '2026-11-29T00:00:00Z',
    ]);
}

function buyFirstPack(User $user): CoinOrder
{
    test()->actingAs($user)->post('/profile/wallet/orders', ['pack' => 'p1'])
        ->assertRedirect('https://www.sandbox.paypal.com/checkoutnow?token=ORDER-1');

    return CoinOrder::sole();
}

function balanceOf(User $user): int
{
    return app(Wallet::class)->balance($user);
}

it('prices the packs and computes their bonuses', function () {
    expect(array_column(CoinPacks::all(), 'bonusPercent'))->toBe([0.0, 13.6, 19.0, 25.0, 31.6, 38.9, 50.0])
        ->and(array_column(CoinPacks::all(), 'cents'))->toBe([50, 110, 210, 400, 950, 2700, 5000]);
});

it('shows the wallet and the top-up form to a signed-in user only', function () {
    $this->get('/profile/wallet')->assertRedirect('/login');

    $this->actingAs(User::factory()->create());
    $this->get('/profile/wallet')->assertOk()->assertInertia(fn ($page) => $page->component('Profile/Wallet')->where('balance', 0));
    $this->get('/profile/wallet/top-up')->assertOk()
        ->assertInertia(fn ($page) => $page->component('Profile/TopUp')->has('packs', 7)->where('available', true));
});

it('creates a PayPal order at the server price and credits the coins once on return', function () {
    fakePayPal();
    $user = User::factory()->create();
    $order = buyFirstPack($user);

    expect($order->amount_cents)->toBe(50)->and($order->coins)->toBe(1000)->and(balanceOf($user))->toBe(0);
    Http::assertSent(fn ($r) => str_ends_with($r->url(), '/v2/checkout/orders') && $r['purchase_units'][0]['amount']['value'] === '0.50');

    $this->get('/profile/wallet/paypal/return?token=ORDER-1')->assertRedirect('/profile/wallet')
        ->assertSessionHas('wallet_status', 'completed');
    $this->get('/profile/wallet/paypal/return?token=ORDER-1')->assertRedirect('/profile/wallet');
    paypalEvent('PAYMENT.CAPTURE.COMPLETED', fakeCapture() + ['supplementary_data' => ['related_ids' => ['order_id' => 'ORDER-1']]])
        ->assertNoContent();

    expect(balanceOf($user))->toBe(1000)
        ->and(CoinTransaction::count())->toBe(1)
        ->and($order->fresh()->status)->toBe(CoinOrder::COMPLETED);
});

it('credits nothing when the captured amount differs or the payment is pending', function (array $capture, string $status) {
    fakePayPal($capture);
    $user = User::factory()->create();
    $order = buyFirstPack($user);

    $this->get('/profile/wallet/paypal/return?token=ORDER-1');

    expect(balanceOf($user))->toBe(0)->and($order->fresh()->status)->toBe($status);
})->with([
    'wrong amount' => [fakeCapture('0.01'), CoinOrder::FAILED],
    'pending' => [fakeCapture('0.50', 'PENDING'), CoinOrder::PENDING],
]);

it('does not let a user capture somebody else\'s order or choose an unknown pack', function () {
    fakePayPal();
    buyFirstPack(User::factory()->create());

    $this->actingAs(User::factory()->create());
    $this->get('/profile/wallet/paypal/return?token=ORDER-1')->assertNotFound();
    $this->post('/profile/wallet/orders', ['pack' => 'p99'])->assertSessionHasErrors('pack');
});

it('finishes a purchase by webhook and takes the coins back on refunds', function () {
    fakePayPal();
    $user = User::factory()->create();
    buyFirstPack($user);

    paypalEvent('CHECKOUT.ORDER.APPROVED', ['id' => 'ORDER-1'])->assertNoContent();
    expect(balanceOf($user))->toBe(1000);
    app(Wallet::class)->debit($user->id, 900, CoinTransaction::SPEND);

    $refund = fn (string $id, string $value) => paypalEvent('PAYMENT.CAPTURE.REFUNDED', [
        'id' => $id,
        'amount' => ['value' => $value, 'currency_code' => 'USD'],
        'links' => [['rel' => 'up', 'href' => 'https://api.sandbox.paypal.com/v2/payments/captures/CAP-1']],
    ])->assertNoContent();

    $refund('REF-1', '0.25');
    $refund('REF-1', '0.25');
    expect(balanceOf($user))->toBe(-400);
    $refund('REF-2', '0.25');
    expect(balanceOf($user))->toBe(-900)->and(CoinOrder::sole()->status)->toBe(CoinOrder::REFUNDED);
});

it('rejects a webhook PayPal does not vouch for', function () {
    fakePayPal(verification: 'FAILURE');
    $user = User::factory()->create();
    buyFirstPack($user);

    paypalEvent('CHECKOUT.ORDER.APPROVED', ['id' => 'ORDER-1'])->assertStatus(400);
    $this->postJson('/internal/paypal/webhook', ['event_type' => 'CHECKOUT.ORDER.APPROVED'])->assertStatus(400);
    expect(balanceOf($user))->toBe(0);
});

it('sells nothing without keys, and keeps the sandbox from the public site', function () {
    $user = User::factory()->create();
    $this->app->detectEnvironment(fn () => 'production');
    expect(app(\App\Services\Coins\PayPalClient::class)->availableTo($user))->toBeFalse();

    config(['services.paypal.mode' => 'live']);
    expect(app(\App\Services\Coins\PayPalClient::class)->availableTo($user))->toBeTrue();

    config(['services.paypal.client_id' => null]);
    expect(app(\App\Services\Coins\PayPalClient::class)->availableTo($user))->toBeFalse();
});

it('never spends below zero and applies a referenced change once', function () {
    $user = User::factory()->create();
    $wallet = app(Wallet::class);

    $wallet->credit($user->id, 100, CoinTransaction::GRANT, 'ref-1');
    $wallet->credit($user->id, 100, CoinTransaction::GRANT, 'ref-1');
    expect(fn () => $wallet->debit($user->id, 101, CoinTransaction::SPEND))->toThrow(InsufficientCoins::class)
        ->and(balanceOf($user))->toBe(100);
});

it('grants and takes coins from the console', function () {
    $user = User::factory()->create(['email' => 'Coins@Example.com']);

    $this->artisan('coins', ['action' => 'grant', 'user' => 'coins@example.com', 'amount' => '500', '--note' => 'prize'])
        ->expectsOutputToContain('balance: 500')->assertSuccessful();
    $this->artisan('coins', ['action' => 'take', 'user' => 'coins@example.com', 'amount' => '900'])->assertFailed();
    $this->artisan('coins', ['action' => 'grant', 'user' => 'coins@example.com', 'amount' => '-5'])->assertFailed();
    expect(balanceOf($user))->toBe(500);
});
