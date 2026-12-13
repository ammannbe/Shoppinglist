<?php

namespace Tests\Feature;

use App\Models\Household;
use App\Models\ProductCodeShare;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

/**
 * The product code migrations run again after a run that failed half way (MariaDB DDL is not transactional: tables
 * stay behind while the migration stays pending). Only the guard logic is checked here, on SQLite.
 */
class ProductCodeMigrationTest extends TestCase
{
    use RefreshDatabase;

    private function migration(string $name): object
    {
        return require database_path("migrations/{$name}.php");
    }

    public function test_the_tables_are_created_again_after_a_half_failed_run_and_the_backfill_is_idempotent(): void
    {
        $tables = $this->migration('2026_12_13_100000_create_product_codes_tables');
        $backfill = $this->migration('2026_12_13_100100_backfill_product_code_shares');

        // Half failed: product_codes was created, product_code_shares not.
        Schema::dropIfExists('product_code_shares');
        $tables->up();
        $this->assertTrue(Schema::hasTable('product_codes'));
        $this->assertTrue(Schema::hasTable('product_code_shares'));
        // Both there (the backfill failed after the tables): again without «table exists».
        $tables->up();

        $admin = User::factory()->create();
        $member = User::factory()->create();
        $household = new Household(['name' => 'WG']);
        $household->creator()->associate($admin)->save();
        DB::table('household_user')->insert([
            ['household_id' => $household->id, 'user_id' => $admin->id, 'role' => 'admin', 'joined_at' => now()],
            ['household_id' => $household->id, 'user_id' => $member->id, 'role' => 'member', 'joined_at' => now()],
        ]);

        $backfill->up();
        $backfill->up();

        $this->assertSame(2, ProductCodeShare::count());
        $this->assertTrue(ProductCodeShare::where('viewer_id', $member->id)->where('owner_id', $admin->id)->exists());
        $this->assertTrue(ProductCodeShare::where('viewer_id', $admin->id)->where('owner_id', $member->id)->exists());
    }

    public function test_the_phase_6_tables_are_created_again_after_a_half_failed_run(): void
    {
        $migration = $this->migration('2026_12_13_110000_create_code_lookups_and_standard_product_codes_tables');
        Schema::dropIfExists('standard_product_codes');

        $migration->up();
        $migration->up();

        $this->assertTrue(Schema::hasTable('code_lookups'));
        $this->assertTrue(Schema::hasTable('standard_product_codes'));
    }
}
