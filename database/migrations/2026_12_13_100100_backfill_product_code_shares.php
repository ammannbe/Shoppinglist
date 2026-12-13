<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Members of the same households see each other's codes from the start (barcode scanning phase 1; no codes exist
 * yet): a product_code_shares row per viewer and owner (ProductCodeShare::syncFor keeps them in line afterwards).
 * Its own migration and idempotent (insertOrIgnore on the unique viewer/owner pair), so a failed run can simply run
 * again after the tables of 2026_12_13_100000 exist.
 */
return new class extends Migration
{
    public function up(): void
    {
        $now = now()->format('Y-m-d H:i:s.v');
        $pairs = DB::table('household_user as viewer')
            ->join('household_user as owner', 'owner.household_id', '=', 'viewer.household_id')
            ->whereColumn('owner.user_id', '!=', 'viewer.user_id')
            ->distinct()
            ->get(['viewer.user_id as viewer_id', 'owner.user_id as owner_id']);
        foreach ($pairs->chunk(500) as $chunk) {
            DB::table('product_code_shares')->insertOrIgnore($chunk->map(fn ($pair) => [
                'viewer_id' => $pair->viewer_id,
                'owner_id' => $pair->owner_id,
                'created_at' => $now,
                'updated_at' => $now,
            ])->values()->all());
        }
    }

    public function down(): void
    {
        // The rows go with the table (2026_12_13_100000).
    }
};
