<?php

declare(strict_types=1);

namespace App\Games\Guessword\Services;

use App\Games\Guessword\Models\GuesswordGame;
use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Support\Str;

/**
 * The browser game's sign-in to the engine (stream-engine/app/web_app.py): a short-lived ticket
 * "<base64url(JSON)>.<HMAC-SHA256 hex>" signed with the shared engine secret. It carries who plays
 * (a member "u<id>" with name and photo, or a guest "wg<random>" kept in the session under a temporary
 * nickname) and the room: its code and settings, from which the engine makes the room on the first visit.
 */
class WebTicket
{
    public const TTL = 3600;

    public function enabled(): bool
    {
        return filled(config('guessword.engine_secret'));
    }

    /** @return array{token: string, name: string, member: bool, expires: int} */
    public function issue(Request $request, GuesswordGame $game): array
    {
        $user = $request->user();
        $exp = time() + self::TTL;

        if ($user instanceof User) {
            $id = 'u'.$user->id;
            $name = $user->name;
            $avatar = $user->profile_photo_url ? url($user->profile_photo_url) : '';
        } else {
            $session = $request->session();
            $guest = $session->get('guessword_guest');
            if (! is_array($guest)) {
                $guest = ['id' => 'wg'.Str::lower(Str::random(8)), 'n' => random_int(100, 9999)];
                $session->put('guessword_guest', $guest);
            }
            $id = $guest['id'];
            $name = __('guessword.guest_name', ['n' => $guest['n']]);
            $avatar = '';
        }

        return [
            'token' => $this->sign([
                'id' => $id, 'name' => mb_substr($name, 0, 24), 'avatar' => $avatar, 'exp' => $exp,
                'room' => $game->code, 'title' => $game->name, 'lang' => $game->lang,
                'level' => $game->level, 'round_min' => $game->round_min,
            ]),
            'name' => $name,
            'member' => $user instanceof User,
            'expires' => $exp,
        ];
    }

    public function sign(array $payload): string
    {
        $body = rtrim(strtr(base64_encode(json_encode($payload, JSON_UNESCAPED_UNICODE)), '+/', '-_'), '=');

        return $body.'.'.hash_hmac('sha256', $body, (string) config('guessword.engine_secret'));
    }
}
