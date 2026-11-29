<?php

declare(strict_types=1);

namespace App\Services\Coins;

/** The packs of config/coins.php, with what the top-up page shows next to each. */
class CoinPacks
{
    /** @return array{coins: int, cents: int}|null */
    public static function find(string $key): ?array
    {
        return config('coins.packs')[$key] ?? null;
    }

    /**
     * @return list<array{key: string, coins: int, cents: int, centsPer100: float, bonusPercent: float}>
     *         bonusPercent = how many more coins a dollar buys than in the first (base) pack
     */
    public static function all(): array
    {
        $packs = config('coins.packs');
        $base = reset($packs);
        $list = [];
        foreach ($packs as $key => $pack) {
            $list[] = [
                'key' => $key,
                'coins' => $pack['coins'],
                'cents' => $pack['cents'],
                'centsPer100' => round($pack['cents'] * 100 / $pack['coins'], 2),
                'bonusPercent' => round((($pack['coins'] / $pack['cents']) / ($base['coins'] / $base['cents']) - 1) * 100, 1),
            ];
        }

        return $list;
    }
}
