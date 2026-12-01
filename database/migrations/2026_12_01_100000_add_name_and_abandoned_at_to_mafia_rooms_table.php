<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('mafia_rooms', function (Blueprint $table) {
            // What the creator called the game; null = the "Game by <host>" template.
            $table->string('name', 60)->nullable()->after('room_code');
            // Closed because nobody was online: kept for statistics.
            $table->timestamp('abandoned_at')->nullable()->after('finished_at');
        });
    }

    public function down(): void
    {
        Schema::table('mafia_rooms', function (Blueprint $table) {
            $table->dropColumn(['name', 'abandoned_at']);
        });
    }
};
