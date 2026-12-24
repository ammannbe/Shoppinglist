<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * One row per AI request (App\Ai\AiMeter): what it used and cost, never its content.
     */
    public function up(): void
    {
        Schema::create('ai_usages', function (Blueprint $table) {
            $table->uuid('id')->primary();
            // Null: system requests (offers import) and deleted users (the costs stay in the totals).
            $table->foreignId('user_id')->nullable()->constrained()->nullOnDelete();
            $table->string('feature', 60);
            $table->string('capability', 20);
            $table->string('provider', 20);
            $table->string('model', 100);
            $table->string('key_source', 20);
            $table->string('status', 20);
            $table->unsignedInteger('input_tokens')->default(0);
            $table->unsignedInteger('cached_input_tokens')->default(0);
            $table->unsignedInteger('output_tokens')->default(0);
            $table->unsignedInteger('reasoning_tokens')->default(0);
            $table->unsignedInteger('audio_ms')->nullable();
            $table->unsignedSmallInteger('images')->default(0);
            $table->unsignedBigInteger('cost_micros')->nullable();
            $table->string('price_version', 20)->nullable();
            $table->string('provider_request_id', 100)->nullable();
            $table->unsignedInteger('duration_ms')->default(0);
            $table->timestamp('created_at')->useCurrent()->index();
            $table->index(['user_id', 'created_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('ai_usages');
    }
};
