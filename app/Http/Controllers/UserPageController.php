<?php

namespace App\Http\Controllers;

use App\Models\FriendRequest;
use App\Models\MafiaPlayer;
use App\Models\User;
use Illuminate\Http\Request;
use Inertia\Inertia;
use Inertia\Response;

/**
 * A member's public card (photo, name, games played, "add friend"). Nothing
 * private is on it: no email, no roles dealt, no history.
 */
class UserPageController extends Controller
{
    public function __invoke(Request $request, User $user): Response
    {
        $viewer = $request->user();

        return Inertia::render('Users/Show', [
            'profile' => [
                'id' => $user->id,
                'name' => $user->name,
                'avatarUrl' => $user->profile_photo_url,
                'mafiaGames' => MafiaPlayer::where('user_id', $user->id)
                    ->whereHas('room', fn ($query) => $query->where('status', 'game_over'))
                    ->count(),
            ],
            'relation' => $this->relation($viewer, $user),
        ]);
    }

    /** guest | self | friends | sent | incoming | none */
    private function relation(?User $viewer, User $user): string
    {
        if (! $viewer) {
            return 'guest';
        }

        if ($viewer->is($user)) {
            return 'self';
        }

        $request = FriendRequest::query()
            ->where(fn ($query) => $query->where('sender_id', $viewer->id)->where('recipient_id', $user->id))
            ->orWhere(fn ($query) => $query->where('sender_id', $user->id)->where('recipient_id', $viewer->id))
            ->first();

        return match (true) {
            ! $request => 'none',
            $request->status === 'accepted' => 'friends',
            $request->sender_id === $viewer->id => 'sent',
            default => 'incoming',
        };
    }
}
