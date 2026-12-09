<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /** Guess the Word games that members create on the site (docs/games/guessword.md, "Browser game"). */
    public function up(): void
    {
        Schema::create('guessword_games', function (Blueprint $table) {
            $table->id();
            $table->string('code', 8)->unique();          // the address /guessword/play/{code}; also the engine room web_{code}
            $table->foreignId('user_id')->constrained()->cascadeOnDelete();
            $table->string('name', 60);
            $table->string('visibility', 10)->default('open');   // open = in the lobby list; closed = only by the link
            $table->string('lang', 2)->default('ru');
            $table->unsignedTinyInteger('level')->default(2);     // 1 easy, 2 normal, 3 hard (ru)
            $table->unsignedTinyInteger('round_min')->default(10);
            $table->timestamp('last_active_at')->nullable();
            $table->timestamps();
            $table->index(['visibility', 'last_active_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('guessword_games');
    }
};
