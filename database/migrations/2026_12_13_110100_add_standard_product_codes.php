<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\Artisan;

/**
 * Standard product codes from database/data/standard-product-codes.csv (derived from Open Food Facts, ODbL; see
 * SyncStandardCodes and docs/standard-product-codes-report.md). A changed CSV needs a new migration like this one.
 */
return new class extends Migration
{
    public function up(): void
    {
        Artisan::call('shoppinglist:standard-codes');
    }

    public function down(): void
    {
        // The codes stay; the table is dropped by the migration that created it.
    }
};
