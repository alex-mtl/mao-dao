<?php

declare(strict_types=1);

namespace App\Games\Guessword\Services;

use App\Games\Guessword\Models\GuesswordGame;
use Illuminate\Support\Facades\Http;
use Throwable;

/** What the lobby of site games shows: the games and, from the engine, who is playing in them now. */
class WebLobby
{
    /** code => {online, phase, round, running}; null when the engine does not answer */
    public function live(): ?array
    {
        $secret = (string) config('guessword.engine_secret');
        if ($secret === '') {
            return null;
        }
        try {
            return Http::baseUrl(rtrim((string) config('guessword.engine_url'), '/'))
                ->withHeaders(['X-Internal-Secret' => $secret])
                ->connectTimeout(2)->timeout(5)->acceptJson()
                ->get('/internal/web-rooms')->throw()->json('rooms', []);
        } catch (Throwable) {
            return null;
        }
    }

    public function row(GuesswordGame $game, ?array $live): array
    {
        $now = $live[$game->code] ?? [];

        return [
            'code' => $game->code,
            'name' => $game->name,
            'owner' => $game->user?->name,
            'visibility' => $game->visibility,
            'lang' => $game->lang,
            'level' => $game->level,
            'roundMin' => $game->round_min,
            'online' => (int) ($now['online'] ?? 0),
            'url' => route('guessword.play', $game->code),
        ];
    }

    /** the open games a visitor sees: busiest first, then the freshest */
    public function openGames(): array
    {
        $live = $this->live();
        $rows = GuesswordGame::with('user:id,name')
            ->where('visibility', 'open')
            ->where('last_active_at', '>=', now()->subDays(GuesswordGame::STALE_DAYS))
            ->orderByDesc('last_active_at')->limit(60)->get()
            ->map(fn (GuesswordGame $g) => $this->row($g, $live))
            ->sortByDesc('online')->values()->all();

        return ['games' => $rows, 'engineOnline' => $live !== null];
    }
}
