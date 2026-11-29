<?php

declare(strict_types=1);

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** One attempt to buy a coin pack (App\Services\Coins\CoinPurchases). */
class CoinOrder extends Model
{
    public const CREATED = 'created';      // sent to PayPal, not paid

    public const PENDING = 'pending';      // PayPal is holding the payment

    public const COMPLETED = 'completed';  // paid, coins credited

    public const FAILED = 'failed';

    public const REFUNDED = 'refunded';

    protected $fillable = [
        'user_id', 'pack', 'coins', 'amount_cents', 'currency', 'status', 'live',
        'paypal_order_id', 'paypal_capture_id', 'refunded_cents', 'refund_ids', 'credited_at',
    ];

    protected $attributes = ['refunded_cents' => 0];

    protected function casts(): array
    {
        return [
            'coins' => 'integer',
            'amount_cents' => 'integer',
            'refunded_cents' => 'integer',
            'refund_ids' => 'array',
            'live' => 'boolean',
            'credited_at' => 'datetime',
        ];
    }

    /** the price as PayPal writes it: "0.50" */
    public function amountValue(): string
    {
        return number_format($this->amount_cents / 100, 2, '.', '');
    }
}
