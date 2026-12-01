<?php

namespace App\Services\Mafia;

use App\Events\Mafia\MafiaRoomCancelled;
use App\Models\MafiaRoom;

/**
 * The authoritative timing engine for Mafia, directly analogous to
 * RaceTickService — Reverb only pushes to clients, it has no scheduling
 * capability of its own, so something has to actively decide "time's up"
 * for every phase deadline. The actual phase-by-phase rules live in
 * MafiaGameEngine; this class is just the thin "find rooms whose deadline
 * has passed" loop wrapper, called every ~500ms by `php artisan
 * mafia:tick`.
 */
class MafiaTickService
{
    public function __construct(private readonly MafiaGameEngine $engine)
    {
    }

    public function tick(): void
    {
        $this->closeAbandonedRooms();
        $this->engine->flagDisconnectedPlayers();
        $this->engine->resolveDisconnectVotes();
        $this->advanceDueRooms();
    }

    private function advanceDueRooms(): void
    {
        MafiaRoom::whereNotIn('status', ['lobby', 'game_over', 'cancelled'])
            ->whereNotNull('phase_deadline_at')
            ->where('phase_deadline_at', '<=', now())
            ->get()
            ->each(fn (MafiaRoom $room) => $this->engine->advance($room));
    }

    /**
     * A room, lobby or running game, that every seated player has left
     * (abandoned_after_seconds without a sign of life). A game with empty
     * seats would otherwise cycle forever.
     */
    private function closeAbandonedRooms(): void
    {
        $staleBefore = now()->subSeconds(config('mafia.abandoned_after_seconds'));

        MafiaRoom::whereNotIn('status', ['game_over', 'cancelled'])
            ->where('created_at', '<', $staleBefore)
            ->whereDoesntHave('players', fn ($query) => $query
                ->whereNotNull('user_id')
                ->where('last_seen_at', '>=', $staleBefore))
            ->get()
            ->each(function (MafiaRoom $room) {
                $room->update(['status' => 'cancelled', 'abandoned_at' => now(), 'phase_deadline_at' => null]);
                MafiaRoomCancelled::dispatch($room);
            });
    }
}
