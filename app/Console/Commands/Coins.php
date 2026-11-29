<?php

namespace App\Console\Commands;

use App\Console\Commands\Concerns\FindsUser;
use App\Models\CoinTransaction;
use App\Services\Coins\InsufficientCoins;
use App\Services\Coins\Wallet;
use Illuminate\Console\Command;

/**
 * Coins by hand (the rules live in App\Services\Coins\Wallet):
 *
 *   php artisan coins grant user@example.com 500 --note="tournament prize"
 *   php artisan coins take SomeNick 500
 *   php artisan coins balance user@example.com
 */
class Coins extends Command
{
    use FindsUser;

    protected $signature = 'coins
        {action : grant | take | balance}
        {user : the user\'s e-mail or nickname}
        {amount? : number of coins}
        {--note= : shown in the user\'s history}';

    protected $description = 'Give or take game coins, or show a user\'s balance';

    public function handle(Wallet $wallet): int
    {
        $action = $this->argument('action');
        $amount = (string) $this->argument('amount');

        if (! in_array($action, ['grant', 'take', 'balance'], true)
            || ($action !== 'balance' && (! ctype_digit($amount) || (int) $amount === 0))) {
            $this->error('Usage: coins grant|take <email|nickname> <amount> [--note=]  or  coins balance <email|nickname>');

            return self::FAILURE;
        }

        if (! $user = $this->findUser(trim((string) $this->argument('user')))) {
            return self::FAILURE;
        }

        $meta = $this->option('note') ? ['note' => (string) $this->option('note')] : [];
        try {
            if ($action === 'grant') {
                $wallet->credit($user->id, (int) $amount, CoinTransaction::GRANT, meta: $meta);
            } elseif ($action === 'take') {
                $wallet->debit($user->id, (int) $amount, CoinTransaction::GRANT, meta: $meta);
            }
        } catch (InsufficientCoins $e) {
            $this->error($e->getMessage());

            return self::FAILURE;
        }

        $this->info($user->email.'  '.$this->describe($user).'  balance: '.$wallet->balance($user));

        return self::SUCCESS;
    }
}
