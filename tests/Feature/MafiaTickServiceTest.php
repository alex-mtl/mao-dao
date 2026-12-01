<?php

use App\Events\Mafia\MafiaRoomCancelled;
use App\Models\MafiaRoom;
use App\Services\Mafia\MafiaTickService;
use Illuminate\Support\Facades\Event;

/** A room created long ago whose only player was last seen at $lastSeen. */
function roomLastSeen(\Illuminate\Support\Carbon $lastSeen, string $status = 'lobby'): MafiaRoom
{
    $room = MafiaRoom::factory()->create(['status' => $status, 'created_at' => now()->subHour()]);
    $room->players()->create([
        'user_id' => $room->host_user_id,
        'slot' => 1,
        'is_game_host' => true,
        'joined_at' => now()->subHour(),
        'last_seen_at' => $lastSeen,
    ]);

    return $room;
}

test('mafia:tick closes a deserted room, lobby or running game, and keeps the row', function (string $status) {
    Event::fake([MafiaRoomCancelled::class]);
    $room = roomLastSeen(now()->subSeconds(config('mafia.abandoned_after_seconds') + 5), $status);

    app(MafiaTickService::class)->tick();

    expect($room->fresh()->status)->toBe('cancelled')
        ->and($room->fresh()->abandoned_at)->not->toBeNull();
    Event::assertDispatched(MafiaRoomCancelled::class);

    $this->travel(config('mafia.cleanup_after_hours') + 1)->hours();
    MafiaRoom::deleteStaleFinishedRooms();

    expect($room->fresh())->not->toBeNull();
})->with(['lobby', 'night']);

test('mafia:tick leaves a room alone while a player was seen within the limit', function () {
    $room = roomLastSeen(now()->subSeconds(config('mafia.abandoned_after_seconds') - 60));

    app(MafiaTickService::class)->tick();

    expect($room->fresh()->status)->toBe('lobby');
});

test('cleanup deletes only old lobbies cancelled before the game started', function () {
    $neverStarted = MafiaRoom::factory()->create(['status' => 'cancelled']);
    $played = MafiaRoom::factory()->finished()->create();

    $this->travel(config('mafia.cleanup_after_hours') + 1)->hours();
    MafiaRoom::deleteStaleFinishedRooms();

    expect($neverStarted->fresh())->toBeNull()
        ->and($played->fresh())->not->toBeNull();
});
