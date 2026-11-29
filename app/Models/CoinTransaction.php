<?php

declare(strict_types=1);

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** One change of a coin balance; rows are never edited. */
class CoinTransaction extends Model
{
    public const PURCHASE = 'purchase';

    public const GRANT = 'grant';

    public const SPEND = 'spend';

    public const REFUND = 'refund';

    public const UPDATED_AT = null;

    protected $fillable = ['user_id', 'amount', 'balance_after', 'type', 'reference', 'meta', 'created_by'];

    protected function casts(): array
    {
        return ['amount' => 'integer', 'balance_after' => 'integer', 'meta' => 'array', 'created_at' => 'datetime'];
    }
}
