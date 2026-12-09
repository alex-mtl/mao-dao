<?php

declare(strict_types=1);

namespace App\Games\Guessword\Models;

use App\Models\User;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Support\Str;

/**
 * A Guess the Word game made on the site: a room anyone may join (open: listed in the lobby; closed: only by its
 * link). The game itself runs in the engine as the room "web_<code>" (stream-engine/app/web_app.py).
 */
class GuesswordGame extends Model
{
    public const LANGS = ['ru', 'en', 'fr', 'es'];

    public const LEVELS = [1, 2, 3];

    public const ROUND_MINUTES = [10, 20, 30];

    public const MAX_PER_USER = 5;

    /** a game nobody opened for this long is no longer in the lobby */
    public const STALE_DAYS = 7;

    protected $table = 'guessword_games';

    protected $fillable = ['user_id', 'name', 'visibility', 'lang', 'level', 'round_min'];

    protected function casts(): array
    {
        return ['last_active_at' => 'datetime'];
    }

    protected static function booted(): void
    {
        static::creating(function (GuesswordGame $game) {
            if (! $game->code) {
                do {
                    $code = Str::lower(Str::random(8));
                } while (static::where('code', $code)->exists());
                $game->code = $code;
            }
            $game->last_active_at ??= now();
        });
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    public function getRouteKeyName(): string
    {
        return 'code';
    }

    public function isOpen(): bool
    {
        return $this->visibility === 'open';
    }
}
