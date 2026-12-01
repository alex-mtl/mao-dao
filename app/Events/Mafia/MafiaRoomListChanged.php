<?php

namespace App\Events\Mafia;

use Illuminate\Broadcasting\Channel;
use Illuminate\Broadcasting\InteractsWithSockets;
use Illuminate\Contracts\Broadcasting\ShouldBroadcastNow;
use Illuminate\Foundation\Events\Dispatchable;

/**
 * "Something in the open games list changed", for everyone looking at it.
 * Deliberately empty: the page re-reads the list, so nothing about private
 * rooms or roles can travel on this public channel. Fired from the room
 * events themselves (AppServiceProvider).
 */
class MafiaRoomListChanged implements ShouldBroadcastNow
{
    use Dispatchable, InteractsWithSockets;

    public function broadcastOn(): array
    {
        return [new Channel('mafia-rooms')];
    }

    public function broadcastAs(): string
    {
        return 'rooms.changed';
    }

    public function broadcastWith(): array
    {
        return [];
    }
}
