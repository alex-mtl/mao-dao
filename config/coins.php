<?php

/*
 * Game coins (the platform's internal currency): the packs on sale. Prices are in US cents and are
 * only ever read from here - the browser sends a pack's key, never an amount.
 * "Price per 100" and the bonus shown on the top-up page are computed from these numbers
 * (App\Services\Coins\CoinPacks).
 */
return [
    'currency' => 'USD',

    'packs' => [
        'p1' => ['coins' => 1000, 'cents' => 50],
        'p2' => ['coins' => 2500, 'cents' => 110],
        'p3' => ['coins' => 5000, 'cents' => 210],
        'p4' => ['coins' => 10000, 'cents' => 400],
        'p5' => ['coins' => 25000, 'cents' => 950],
        'p6' => ['coins' => 75000, 'cents' => 2700],
        'p7' => ['coins' => 150000, 'cents' => 5000],
    ],
];
