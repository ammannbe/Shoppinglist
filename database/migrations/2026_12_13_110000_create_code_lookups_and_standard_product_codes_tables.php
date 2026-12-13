<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Barcode scanning phase 6 (docs/barcode-scanning-plan.md):
 * - code_lookups: server cache of the Open Food Facts answers for unknown GTINs (CodeLookupController; found 30
 *   days, not found 7 days, unavailable 5 minutes, pruned by model:prune);
 * - standard_product_codes: public, read-only GTINs of the standard products, derived from Open Food Facts (ODbL),
 *   filled by shoppinglist:standard-codes from database/data/standard-product-codes.csv, synced to every device as
 *   the collection `standardcodes`.
 */
return new class extends Migration
{
    public function up(): void
    {
        // Re-runnable after a run that failed half way (MariaDB DDL is not transactional); no data yet.
        Schema::dropIfExists('standard_product_codes');
        Schema::dropIfExists('code_lookups');

        Schema::create('code_lookups', function (Blueprint $table) {
            $table->id();
            // Normalised GTIN (14 digits, App\Support\Gtin).
            $table->string('gtin', 14)->unique();
            // found | not_found | unavailable (429, 5xx, timeout)
            $table->string('status', 16);
            // The OFF product fields asked for (found only).
            $table->json('data')->nullable();
            $table->timestamp('fetched_at');
            $table->timestamp('expires_at')->index();
        });

        Schema::create('standard_product_codes', function (Blueprint $table) {
            $table->uuid('id')->primary();
            // Normalised GTIN (14 digits), one row per code.
            $table->string('code', 14)->unique();
            $table->string('product_name');
            $table->string('brand')->nullable();
            // Where the mapping comes from, e.g. openfoodfacts:category (ODbL, keep it with the data).
            $table->string('source', 64);
            $table->unsignedInteger('version')->default(1);
            $table->timestamps(precision: 3);
            $table->softDeletes(precision: 3);

            $table->index('updated_at');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('standard_product_codes');
        Schema::dropIfExists('code_lookups');
    }
};
