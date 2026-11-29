<?php

declare(strict_types=1);

namespace App\Services\Coins;

use App\Models\User;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;

/**
 * The few PayPal REST calls the platform needs (Orders v2). The micropayments rate is a setting of
 * the PayPal business account, not of the API: nothing here differs for it.
 */
class PayPalClient
{
    public function configured(): bool
    {
        return (bool) (config('services.paypal.client_id') && config('services.paypal.secret'));
    }

    public function live(): bool
    {
        return config('services.paypal.mode') === 'live';
    }

    /**
     * May this user pay now? Test (sandbox) money must not buy coins on the public site, so there
     * only super admins can use the sandbox.
     */
    public function availableTo(User $user): bool
    {
        return $this->configured()
            && ($this->live() || ! app()->environment('production') || $user->isSuperAdmin());
    }

    public function createOrder(array $body, string $requestId): Response
    {
        return $this->api()->withHeaders(['PayPal-Request-Id' => $requestId, 'Prefer' => 'return=representation'])
            ->post('/v2/checkout/orders', $body);
    }

    public function captureOrder(string $orderId, string $requestId): Response
    {
        return $this->api()->withHeaders(['PayPal-Request-Id' => $requestId, 'Prefer' => 'return=representation'])
            ->withBody('{}', 'application/json')
            ->post('/v2/checkout/orders/'.rawurlencode($orderId).'/capture');
    }

    public function getOrder(string $orderId): Response
    {
        return $this->api()->get('/v2/checkout/orders/'.rawurlencode($orderId));
    }

    /**
     * Did PayPal send this webhook? The event goes back byte for byte as it arrived: re-encoding it
     * would break the signature.
     *
     * @param  array<string, string>  $fields  the signature headers of the webhook request
     */
    public function verifyWebhook(array $fields, string $rawBody): bool
    {
        $webhookId = (string) config('services.paypal.webhook_id');
        if (! $this->configured() || $webhookId === '' || ! is_array(json_decode($rawBody, true))) {
            return false;
        }

        $head = json_encode($fields + ['webhook_id' => $webhookId], JSON_UNESCAPED_SLASHES);
        $body = substr($head, 0, -1).',"webhook_event":'.$rawBody.'}';

        return $this->api()->withBody($body, 'application/json')
            ->post('/v1/notifications/verify-webhook-signature')
            ->throw()->json('verification_status') === 'SUCCESS';
    }

    private function api(): PendingRequest
    {
        return Http::baseUrl($this->baseUrl())->withToken($this->token())->acceptJson()->asJson()->timeout(20);
    }

    private function baseUrl(): string
    {
        return $this->live() ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
    }

    private function token(): string
    {
        $key = 'paypal.token.'.sha1($this->baseUrl().config('services.paypal.client_id'));
        if ($token = Cache::get($key)) {
            return $token;
        }

        $response = Http::baseUrl($this->baseUrl())
            ->withBasicAuth((string) config('services.paypal.client_id'), (string) config('services.paypal.secret'))
            ->asForm()->timeout(20)
            ->post('/v1/oauth2/token', ['grant_type' => 'client_credentials'])
            ->throw();

        $token = (string) $response->json('access_token');
        Cache::put($key, $token, max(60, (int) $response->json('expires_in') - 120));

        return $token;
    }
}
