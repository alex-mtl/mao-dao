<?php

use App\Models\User;
use Inertia\Testing\AssertableInertia as Assert;

beforeEach(function () {
    $this->withoutVite();
    config(['guessword.engine_secret' => 's3cret', 'guessword.engine_url' => 'http://engine.test']);
});

/** the engine's check (stream-engine/app/web_app.py check_ticket), in PHP */
function openTicket(string $ticket, string $secret = 's3cret'): ?array
{
    [$payload, $sig] = explode('.', $ticket);
    if (! hash_equals(hash_hmac('sha256', $payload, $secret), $sig)) {
        return null;
    }

    return json_decode(base64_decode(strtr($payload, '-_', '+/')), true);
}

it('gives a guest a signed ticket under a temporary nickname, the same one for the whole session', function () {
    $first = $this->getJson(route('guessword.play.ticket'))->assertOk()->json();
    $data = openTicket($first['token']);

    expect($data['id'])->toStartWith('wg')
        ->and($data['name'])->toStartWith('Guest ')
        ->and($data['exp'])->toBeGreaterThan(time())
        ->and($first['member'])->toBeFalse()
        ->and($first['ws'])->toEndWith('/guessword/engine/web/ws')
        ->and($first['ws'])->toStartWith('ws');

    $again = $this->getJson(route('guessword.play.ticket'))->json();
    expect(openTicket($again['token'])['id'])->toBe($data['id'])
        ->and(openTicket($again['token'])['name'])->toBe($data['name']);
});

it('gives a member a ticket with their own name and account id', function () {
    $user = User::factory()->create(['name' => 'Алиса']);

    $res = $this->actingAs($user)->getJson(route('guessword.play.ticket'))->assertOk()->json();
    $data = openTicket($res['token']);

    expect($data['id'])->toBe('u'.$user->id)->and($data['name'])->toBe('Алиса')->and($res['member'])->toBeTrue();
});

it('does not sign a ticket the engine would accept with another secret', function () {
    $res = $this->getJson(route('guessword.play.ticket'))->json();

    expect(openTicket($res['token'], 'other'))->toBeNull();
});

it('refuses a ticket when the engine secret is not set', function () {
    config(['guessword.engine_secret' => null]);

    $this->getJson(route('guessword.play.ticket'))->assertStatus(503);
});

it('shows the game section to everyone and on the home page', function () {
    \Illuminate\Support\Facades\Http::fake(['engine.test/*' => \Illuminate\Support\Facades\Http::response(['rooms' => []])]);

    $this->get('/guessword')->assertOk();
    $this->get('/')->assertOk()->assertInertia(fn (Assert $page) => $page
        ->where('games', fn ($games) => collect($games)->pluck('key')->contains('guessword')));
});
