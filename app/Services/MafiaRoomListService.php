<?php

namespace App\Services;

use App\Models\MafiaPlayer;
use App\Models\MafiaRoom;
use App\Models\User;
use Illuminate\Support\Collection;

/**
 * The rooms anybody may see and enter: lobbies that can still be joined and
 * games in progress that can be watched. Password-protected rooms are private
 * and never listed. Finished, cancelled and deserted rooms are not listed.
 * No role ever leaves this class.
 */
class MafiaRoomListService
{
    /**
     * @return Collection<int, array<string, mixed>>
     */
    public function publicRooms(?User $viewer = null, int $limit = 50): Collection
    {
        $friendIds = $viewer ? $viewer->friendIds() : collect();
        $seats = (int) config('mafia.seats');

        return MafiaRoom::query()
            ->whereNotIn('status', ['game_over', 'cancelled'])
            ->whereHas('players', fn ($query) => $query->whereNotNull('user_id')
                ->where('last_seen_at', '>=', now()->subSeconds(config('mafia.abandoned_after_seconds'))))
            ->with(['players.user.media', 'host:id,name'])
            // A stable order (lobbies first, newest first): rows must not
            // jump around while the list updates itself.
            ->orderByRaw("status = 'lobby' desc")
            ->latest('id')
            ->limit($limit * 2)
            ->get()
            ->reject(fn (MafiaRoom $room) => filled($room->settings['password_hash'] ?? null))
            ->take($limit)
            ->map(function (MafiaRoom $room) use ($friendIds, $seats) {
                $players = $room->players->filter(fn (MafiaPlayer $p) => $p->user !== null);
                $inLobby = $room->status === 'lobby';
                $bySlot = $players->keyBy('slot');

                return [
                    'id' => $room->id,
                    'name' => $room->name,
                    'host' => $room->host?->name,
                    'status' => $inLobby ? 'lobby' : 'playing',
                    'phase' => $room->status,
                    'day' => $room->current_day,
                    'playersCount' => $players->count(),
                    'seats' => $seats,
                    'slots' => collect(range(1, $seats))->map(function (int $slot) use ($bySlot, $inLobby) {
                        $player = $bySlot->get($slot);

                        return $player ? [
                            'userId' => $player->user_id,
                            'name' => $player->user->name,
                            'avatarUrl' => $player->user->profile_photo_url,
                            'status' => $this->seatStatus($player, $inLobby),
                        ] : null;
                    })->all(),
                    'hasFriends' => $players->contains(fn (MafiaPlayer $p) => $friendIds->contains($p->user_id)),
                    'canJoin' => $inLobby && $players->count() < $seats,
                    'url' => route('mafia.show', $room->room_code),
                ];
            })
            ->values();
    }

    /**
     * ready | not_ready in a lobby; alive or the way the player left the game
     * once it runs; offline for somebody still in but not heard from.
     */
    private function seatStatus(MafiaPlayer $player, bool $inLobby): string
    {
        if (! $inLobby && ! $player->isAlive()) {
            return $player->status;
        }

        if (! $player->last_seen_at || $player->last_seen_at->lt(now()->subSeconds(config('mafia.list_offline_after_seconds')))) {
            return 'offline';
        }

        if ($inLobby) {
            return $player->is_ready ? 'ready' : 'not_ready';
        }

        return 'alive';
    }
}
