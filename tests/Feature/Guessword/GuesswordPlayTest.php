<?php

use App\Games\Guessword\Models\GuesswordGame;
use App\Models\User;
use Illuminate\Support\Facades\Http;
use Inertia\Testing\AssertableInertia as Assert;

beforeEach(function () {
    $this->withoutVite();
    config(['guessword.engine_secret' => 's3cret', 'guessword.engine_url' => 'http://engine.test']);
    app()->instance('gw.live', []);              // what the engine says is playing now: code => {online}
    Http::fake(fn () => Http::response(['rooms' => app('gw.live')]));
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

function makeGame(array $attrs = []): GuesswordGame
{
    return GuesswordGame::create($attrs + [
        'user_id' => User::factory()->create(['name' => 'Owner'])->id,
        'name' => 'Friends',
        'visibility' => 'open',
        'lang' => 'ru',
        'level' => 2,
        'round_min' => 10,
    ]);
}

it('shows the lobby to everyone, with open games only', function () {
    makeGame(['name' => 'Open one']);
    makeGame(['name' => 'Secret one', 'visibility' => 'closed']);

    $this->get('/guessword')->assertOk()->assertInertia(fn (Assert $p) => $p
        ->component('Guessword/Lobby')->where('canCreate', false)->has('games', 1)
        ->where('games.0.name', 'Open one')->where('engineOnline', true));
});

it('puts the live player count of the engine in the lobby row', function () {
    $g = makeGame();
    app()->instance('gw.live', [$g->code => ['online' => 3]]);

    $this->getJson('/guessword/lobby/games')->assertOk()->assertJsonPath('games.0.online', 3);
});

it('hides games nobody has opened for a week', function () {
    $g = makeGame();
    $g->forceFill(['last_active_at' => now()->subDays(8)])->save();

    $this->get('/guessword')->assertInertia(fn (Assert $p) => $p->has('games', 0));
});

it('lets a member make a game and send friends to it, a guest cannot', function () {
    $this->post('/guessword/play', ['visibility' => 'open', 'lang' => 'ru', 'level' => 2, 'round_min' => 10])
        ->assertRedirect(route('login'));

    $user = User::factory()->create(['name' => 'Anna']);
    $res = $this->actingAs($user)->post('/guessword/play', ['name' => '', 'visibility' => 'closed', 'lang' => 'en', 'level' => 3, 'round_min' => 20]);
    $game = GuesswordGame::firstOrFail();

    $res->assertRedirect(route('guessword.play', $game->code));
    expect($game->name)->toContain('Anna')->and($game->level)->toBe(2)   // hard exists in Russian only
        ->and($game->visibility)->toBe('closed')->and($game->round_min)->toBe(20)->and($game->code)->toMatch('/^[a-z0-9]{8}$/');

});

it('does not list a closed game but opens it by its link, for guests too', function () {
    $game = makeGame(['visibility' => 'closed']);

    $this->get('/guessword')->assertInertia(fn (Assert $p) => $p->has('games', 0));
    $this->get(route('guessword.play', $game->code))->assertOk()->assertInertia(fn (Assert $p) => $p
        ->component('Guessword/Play')->where('game.isOwner', false)->where('game.visibility', 'closed'));
});

it('validates a new game and limits how many one member has', function () {
    $user = User::factory()->create();
    $this->actingAs($user)->post('/guessword/play', ['visibility' => 'secret', 'lang' => 'xx', 'level' => 9, 'round_min' => 7])
        ->assertSessionHasErrors(['visibility', 'lang', 'level', 'round_min']);

    foreach (range(1, GuesswordGame::MAX_PER_USER) as $i) {
        makeGame(['user_id' => $user->id, 'name' => "g$i"]);
    }
    $this->actingAs($user)->post('/guessword/play', ['visibility' => 'open', 'lang' => 'ru', 'level' => 2, 'round_min' => 10])
        ->assertSessionHasErrors('name');
    expect(GuesswordGame::count())->toBe(GuesswordGame::MAX_PER_USER);
});

it('lets only the owner switch open / closed and the owner or a super admin delete', function () {
    $game = makeGame();
    $stranger = User::factory()->create();

    $this->actingAs($stranger)->patch(route('guessword.play.update', $game->code), ['visibility' => 'closed'])->assertForbidden();
    $this->actingAs($stranger)->delete(route('guessword.play.destroy', $game->code))->assertForbidden();

    $this->actingAs($game->user)->patch(route('guessword.play.update', $game->code), ['visibility' => 'closed'])->assertRedirect();
    expect($game->fresh()->visibility)->toBe('closed');

    $this->actingAs($game->user)->delete(route('guessword.play.destroy', $game->code))->assertRedirect(route('guessword.index'));
    expect(GuesswordGame::count())->toBe(0);
    $this->get(route('guessword.play', $game->code))->assertNotFound();
});

it('gives a guest a signed ticket for the game under a temporary nickname, the same one all session', function () {
    $game = makeGame(['lang' => 'fr', 'level' => 1, 'round_min' => 30, 'name' => 'Salon']);

    $first = $this->getJson(route('guessword.play.ticket', $game->code))->assertOk()->json();
    $data = openTicket($first['token']);

    expect($data['id'])->toStartWith('wg')->and($data['name'])->toStartWith('Guest ')
        ->and($data['room'])->toBe($game->code)->and($data['title'])->toBe('Salon')
        ->and($data['lang'])->toBe('fr')->and($data['level'])->toBe(1)->and($data['round_min'])->toBe(30)
        ->and($data['exp'])->toBeGreaterThan(time())
        ->and($first['member'])->toBeFalse()
        ->and($first['ws'])->toEndWith('/guessword/engine/web/ws')->and($first['ws'])->toStartWith('ws');

    $again = $this->getJson(route('guessword.play.ticket', $game->code))->json();
    expect(openTicket($again['token'])['id'])->toBe($data['id']);
});

it('gives a member a ticket with their own name and account id', function () {
    $game = makeGame();
    $user = User::factory()->create(['name' => 'Алиса']);

    $res = $this->actingAs($user)->getJson(route('guessword.play.ticket', $game->code))->assertOk()->json();
    $data = openTicket($res['token']);

    expect($data['id'])->toBe('u'.$user->id)->and($data['name'])->toBe('Алиса')->and($res['member'])->toBeTrue();
});

it('signs only with the engine secret, and refuses without one', function () {
    $game = makeGame();
    $res = $this->getJson(route('guessword.play.ticket', $game->code))->json();
    expect(openTicket($res['token'], 'other'))->toBeNull();

    config(['guessword.engine_secret' => null]);
    $this->getJson(route('guessword.play.ticket', $game->code))->assertStatus(503);
    $this->getJson(route('guessword.play.ticket', 'abcd1234'))->assertNotFound();
});

it('shows the section on the home page with its open games, and keeps the TikTok page where streamers expect it', function () {
    $g = makeGame(['name' => 'Evening']);

    $this->get('/')->assertOk()->assertInertia(fn (Assert $p) => $p
        ->where('games', fn ($games) => collect($games)->firstWhere('key', 'guessword')['items'][0]['title'] === 'Evening'));
    $this->get('/guessword/tiktok')->assertOk()->assertInertia(fn (Assert $p) => $p->component('Guessword/Index'));
});

it('deletes a game when the engine says a round passed without a word, and only the engine may say so', function () {
    config(['guessword.engine_secret' => 's3cret']);
    $game = makeGame();

    $this->post("/internal/guessword/games/{$game->code}/close")->assertForbidden();
    $this->post("/internal/guessword/games/{$game->code}/close", [], ['X-Internal-Secret' => 'wrong'])->assertForbidden();
    expect(GuesswordGame::count())->toBe(1);

    $this->post("/internal/guessword/games/{$game->code}/close", [], ['X-Internal-Secret' => 's3cret'])->assertOk();
    expect(GuesswordGame::count())->toBe(0);
    // asked again (the answer got lost): still fine
    $this->post("/internal/guessword/games/{$game->code}/close", [], ['X-Internal-Secret' => 's3cret'])->assertOk();
});
