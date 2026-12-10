<?php

declare(strict_types=1);

namespace App\Games\Guessword\Http\Controllers;

use App\Games\Guessword\Models\GuesswordGame;
use App\Games\Guessword\Services\WebLobby;
use App\Games\Guessword\Services\WebTicket;
use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use Inertia\Inertia;
use Inertia\Response;

/**
 * Guess the Word games made on the site: the lobby (the section's home), creating a game, its page and the
 * engine ticket. Anyone may open the lobby, a game and play (guests too); making a game needs an account.
 */
class PlayController extends Controller
{
    public function __construct(private WebLobby $lobby) {}

    public function lobby(Request $request): Response
    {
        $user = $request->user();
        $live = $this->lobby->live();

        return Inertia::render('Guessword/Lobby', $this->lobby->openGames() + [
            'mine' => $user ? GuesswordGame::with('user:id,name')->where('user_id', $user->id)->latest()->get()
                ->map(fn (GuesswordGame $g) => $this->lobby->row($g, $live))->all() : [],
            'canCreate' => (bool) $user && ! $user->client_only,
            'maxPerUser' => GuesswordGame::MAX_PER_USER,
            'options' => ['langs' => GuesswordGame::LANGS, 'levels' => GuesswordGame::LEVELS, 'roundMinutes' => GuesswordGame::ROUND_MINUTES],
            'canStart' => (bool) $user && app(\App\Services\Capabilities::class)->allows($user, \App\Services\Capabilities::GUESSWORD_TIKTOK),
        ]);
    }

    /** the lobby's list again (the page asks every few seconds) */
    public function games(): JsonResponse
    {
        return response()->json($this->lobby->openGames())->header('Cache-Control', 'no-store');
    }

    public function store(Request $request): RedirectResponse
    {
        $user = $request->user();
        abort_if($user->client_only, 403);

        $data = $request->validate([
            'name' => ['nullable', 'string', 'max:60'],
            'visibility' => ['required', Rule::in(['open', 'closed'])],
            'lang' => ['required', Rule::in(GuesswordGame::LANGS)],
            'level' => ['required', Rule::in(GuesswordGame::LEVELS)],
            'round_min' => ['required', Rule::in(GuesswordGame::ROUND_MINUTES)],
        ]);
        if ((int) $data['level'] === 3 && $data['lang'] !== 'ru') {
            $data['level'] = 2;                      // the hard dictionary exists in Russian only
        }

        if (GuesswordGame::where('user_id', $user->id)->count() >= GuesswordGame::MAX_PER_USER) {
            return back()->withErrors(['name' => __('guessword.lobby_limit', ['n' => GuesswordGame::MAX_PER_USER])]);
        }

        $game = GuesswordGame::create([
            'user_id' => $user->id,
            'name' => trim((string) ($data['name'] ?? '')) ?: __('guessword.default_game_name', ['name' => $user->name]),
            'visibility' => $data['visibility'],
            'lang' => $data['lang'],
            'level' => (int) $data['level'],
            'round_min' => (int) $data['round_min'],
        ]);

        return redirect()->route('guessword.play', $game->code);
    }

    public function show(Request $request, string $code): Response
    {
        $game = GuesswordGame::with('user:id,name')->where('code', $code)->firstOrFail();
        $user = $request->user();

        return Inertia::render('Guessword/Play', [
            'game' => $this->lobby->row($game, null) + [
                'isOwner' => $user && $user->id === $game->user_id,
                'canDelete' => $user && ($user->id === $game->user_id || $user->isSuperAdmin()),
            ],
        ]);
    }

    public function update(Request $request, string $code): RedirectResponse
    {
        $game = GuesswordGame::where('code', $code)->firstOrFail();
        abort_unless($request->user()->id === $game->user_id, 403);
        $data = $request->validate(['visibility' => ['required', Rule::in(['open', 'closed'])]]);
        $game->update($data);

        return back();
    }

    public function destroy(Request $request, string $code): RedirectResponse
    {
        $game = GuesswordGame::where('code', $code)->firstOrFail();
        $user = $request->user();
        abort_unless($user->id === $game->user_id || $user->isSuperAdmin(), 403);
        $game->delete();

        return redirect()->route('guessword.index');
    }

    /** the engine: a round of this game ended without a single word, the game is deleted */
    public function engineClose(Request $request, string $code): JsonResponse
    {
        $secret = (string) config('guessword.engine_secret');
        abort_unless($secret !== '' && hash_equals($secret, (string) $request->header('X-Internal-Secret')), 403);
        GuesswordGame::where('code', $code)->delete();

        return response()->json(['ok' => true]);
    }

    /** who plays (member or guest) and the engine websocket's address, for one game */
    public function ticket(Request $request, WebTicket $tickets, string $code): JsonResponse
    {
        $game = GuesswordGame::where('code', $code)->firstOrFail();
        if (! $tickets->enabled()) {
            return response()->json(['error' => 'unavailable'], 503);
        }
        if (! $game->last_active_at || $game->last_active_at->lt(now()->subMinutes(10))) {
            $game->forceFill(['last_active_at' => now()])->saveQuietly();
        }

        return response()->json($tickets->issue($request, $game) + ['ws' => $this->wsUrl($request)])
            ->header('Cache-Control', 'no-store');
    }

    /** wss://<this host><engine public path>/web/ws — the host is the request's own, never a literal */
    private function wsUrl(Request $request): string
    {
        $scheme = $request->isSecure() ? 'wss' : 'ws';

        return $scheme.'://'.$request->getHttpHost().rtrim((string) config('guessword.public_path'), '/').'/web/ws';
    }
}
