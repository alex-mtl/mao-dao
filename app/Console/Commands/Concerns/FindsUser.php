<?php

namespace App\Console\Commands\Concerns;

use App\Models\User;

/** An account named on the command line by e-mail or nickname (users.name, must be unique). */
trait FindsUser
{
    /** null = not found or ambiguous; the reason is already printed */
    private function findUser(string $given): ?User
    {
        $user = User::whereRaw('lower(email) = ?', [strtolower($given)])->first();
        if ($user) {
            return $user;
        }

        $byName = User::whereRaw('lower(name) = ?', [mb_strtolower($given)])->get();
        if ($byName->count() > 1) {
            $this->error("Several users are called \"{$given}\" — use the e-mail:");
            foreach ($byName as $u) {
                $this->line('  '.$u->email.'  '.$this->describe($u));
            }

            return null;
        }
        if ($byName->isEmpty()) {
            $this->error("No user with e-mail or nickname \"{$given}\".");
        }

        return $byName->first();
    }

    private function describe(User $user): string
    {
        return "(id {$user->id}, {$user->name})";
    }
}
