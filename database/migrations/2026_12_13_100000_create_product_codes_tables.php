<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Barcodes of products (docs/barcode-scanning-plan.md, phase 1): a code points to a product NAME (items and
 * products match by name), optionally bound to a shop. Visible to the owner and the members of the owner's
 * households (product_code_shares: one sync row per viewer and owner, soft deleted when the access ends,
 * like meal_plan_user), read only for them.
 *
 * Re-runnable: MariaDB DDL is not transactional, so a run that failed half way (one table or index created) leaves
 * tables behind while the migration stays pending; they are dropped first (they cannot hold data yet, the app needs
 * the migration). The existing households are backfilled by the next migration (2026_12_13_100100).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::dropIfExists('product_code_shares');
        Schema::dropIfExists('product_codes');

        Schema::create('product_codes', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignId('owner_id')->constrained('users')->cascadeOnDelete();
            // gtin (normalised to 14 digits) | other (raw text, no check digit)
            $table->string('kind', 8);
            $table->string('code');
            // Detector format as read (ean_13, upc_e, qr_code …), display only.
            $table->string('format', 20)->nullable();
            $table->string('product_name');
            // Shop tag (code, or the name of a shop without code, like items.stores), null: everywhere.
            $table->string('store')->nullable();
            // Phase 6: prefix7 for weighed goods, null: the full code.
            $table->string('match', 16)->nullable();
            $table->unsignedInteger('version')->default(1);
            $table->timestamps(precision: 3);
            $table->softDeletes(precision: 3);

            $table->index(['owner_id', 'updated_at']);
            $table->index(['owner_id', 'code']);
            $table->index('updated_at');
        });

        Schema::create('product_code_shares', function (Blueprint $table) {
            $table->id();
            // Sees the codes of the owner (they share a household).
            $table->foreignId('viewer_id')->constrained('users')->cascadeOnDelete();
            $table->foreignId('owner_id')->constrained('users')->cascadeOnDelete();
            $table->timestamps(precision: 3);
            // The access ended (household left, member removed, household deleted).
            $table->softDeletes(precision: 3);

            $table->unique(['viewer_id', 'owner_id']);
            $table->index('owner_id');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('product_code_shares');
        Schema::dropIfExists('product_codes');
    }
};
