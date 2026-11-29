<?php

declare(strict_types=1);

namespace App\Services\Coins;

use App\Models\CoinTransaction;
use App\Models\CoinWallet;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use InvalidArgumentException;

/**
 * The one place that changes coin balances (a platform service: games, gifts and subscriptions will
 * call it, none of them writes the tables). Every change is a row of coin_transactions; the wallet
 * row holds the sum and is locked while it changes.
 *
 * A $reference makes a call safe to repeat: the second one changes nothing and returns the first row.
 */
class Wallet
{
    public function balance(User $user): int
    {
        return (int) CoinWallet::where('user_id', $user->id)->value('balance');
    }

    /** adds coins: a purchase or a grant */
    public function credit(int $userId, int $coins, string $type, ?string $reference = null, array $meta = [], ?int $by = null): CoinTransaction
    {
        $this->assertPositive($coins);

        return $this->apply($userId, $coins, $type, $reference, $meta, $by, false);
    }

    /**
     * Takes coins away. Spending never goes below zero (InsufficientCoins); $allowNegative is for
     * taking back coins that were refunded after they had been spent.
     */
    public function debit(int $userId, int $coins, string $type, ?string $reference = null, array $meta = [], ?int $by = null, bool $allowNegative = false): CoinTransaction
    {
        $this->assertPositive($coins);

        return $this->apply($userId, -$coins, $type, $reference, $meta, $by, $allowNegative);
    }

    private function apply(int $userId, int $amount, string $type, ?string $reference, array $meta, ?int $by, bool $allowNegative): CoinTransaction
    {
        return DB::transaction(function () use ($userId, $amount, $type, $reference, $meta, $by, $allowNegative) {
            CoinWallet::query()->insertOrIgnore(['user_id' => $userId, 'balance' => 0, 'created_at' => now(), 'updated_at' => now()]);
            $wallet = CoinWallet::where('user_id', $userId)->lockForUpdate()->firstOrFail();

            if ($reference !== null && $done = CoinTransaction::where('reference', $reference)->lockForUpdate()->first()) {
                return $done;
            }

            $balance = $wallet->balance + $amount;
            if ($amount < 0 && $balance < 0 && ! $allowNegative) {
                throw new InsufficientCoins("Not enough coins: has {$wallet->balance}, needs ".-$amount);
            }
            $wallet->update(['balance' => $balance]);

            return CoinTransaction::create([
                'user_id' => $userId,
                'amount' => $amount,
                'balance_after' => $balance,
                'type' => $type,
                'reference' => $reference,
                'meta' => $meta ?: null,
                'created_by' => $by,
            ]);
        });
    }

    private function assertPositive(int $coins): void
    {
        if ($coins <= 0) {
            throw new InvalidArgumentException('The number of coins must be positive.');
        }
    }
}
