<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/*
 * Game coins: balances, their history, and purchases through PayPal. The history and the orders are
 * money records: they stay (with user_id null) if an account is deleted.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('coin_wallets', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->unique()->constrained()->cascadeOnDelete();
            $table->bigInteger('balance')->default(0);    // negative only after a refund of spent coins
            $table->timestamps();
        });

        Schema::create('coin_transactions', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->nullable()->constrained()->nullOnDelete();
            $table->bigInteger('amount');
            $table->bigInteger('balance_after');
            $table->string('type', 20);                   // purchase | grant | spend | refund
            $table->string('reference', 100)->nullable()->unique();
            $table->json('meta')->nullable();
            $table->foreignId('created_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('created_at')->nullable();
            $table->index(['user_id', 'id']);
        });

        Schema::create('coin_orders', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->nullable()->constrained()->nullOnDelete();
            $table->string('pack', 20);
            $table->unsignedInteger('coins');
            $table->unsignedInteger('amount_cents');
            $table->char('currency', 3);
            $table->string('status', 20);
            $table->boolean('live');                      // false = PayPal sandbox
            $table->string('paypal_order_id', 64)->nullable()->unique();
            $table->string('paypal_capture_id', 64)->nullable()->unique();
            $table->unsignedInteger('refunded_cents')->default(0);
            $table->json('refund_ids')->nullable();
            $table->timestamp('credited_at')->nullable();
            $table->timestamps();
            $table->index(['user_id', 'status']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('coin_orders');
        Schema::dropIfExists('coin_transactions');
        Schema::dropIfExists('coin_wallets');
    }
};
