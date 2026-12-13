<?php

namespace Tests\Feature;

use App\Console\Commands\SyncStandardCodes;
use App\Models\ProductCode;
use App\Models\StandardProductCode;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Str;
use RuntimeException;
use Tests\TestCase;

/**
 * Standard product codes (barcode scanning phase 6): public, read only GTINs of the standard products derived from
 * Open Food Facts, imported by shoppinglist:standard-codes and pulled by every device as `standardcodes`.
 */
class StandardCodesTest extends TestCase
{
    use RefreshDatabase;

    private const MILK = '07610200000002';

    private string $file;

    protected function setUp(): void
    {
        parent::setUp();
        $this->file = tempnam(sys_get_temp_dir(), 'codes');
    }

    protected function tearDown(): void
    {
        @unlink($this->file);
        parent::tearDown();
    }

    /**
     * @param  list<string>  $rows  CSV lines without the header
     */
    private function csv(array $rows): string
    {
        file_put_contents($this->file, "code,standard_product_name,brand,source\n".implode("\n", $rows)."\n");

        return $this->file;
    }

    public function test_the_migration_imports_the_reviewed_csv(): void
    {
        ['codes' => $codes, 'skipped' => $skipped] = SyncStandardCodes::codes();

        $this->assertGreaterThan(1000, count($codes));
        $this->assertSame(0, $skipped, 'Every row of database/data/standard-product-codes.csv is valid');
        $this->assertSame(count($codes), StandardProductCode::count());
        foreach (array_slice($codes, 0, 20, true) as $code => $row) {
            $this->assertTrue(StandardProductCode::where('code', $code)->where('product_name', $row['product_name'])->exists());
            $this->assertStringStartsWith('openfoodfacts', $row['source']);
        }
    }

    public function test_the_import_is_idempotent_skips_invalid_rows_and_keeps_devices_in_line(): void
    {
        StandardProductCode::query()->forceDelete();
        $file = $this->csv([
            '7610200000002,Milch,Valflora,openfoodfacts:category',
            '4006381333931,butter,Floralp,openfoodfacts:name',
            // Wrong check digit, in-store code, no standard product, a duplicate code.
            '7610200000003,Milch,X,openfoodfacts:category',
            '2112345012506,Käse,,openfoodfacts:category',
            '4006381333948,Gibt es nicht,,openfoodfacts:category',
            '07610200000002,Rahm,,openfoodfacts:category',
            // GS1 prefix 05: coupons, never a product (OFF data errors).
            '0540100002059,Bananen,Coop,openfoodfacts:category',
        ]);

        $this->artisan('shoppinglist:standard-codes', ['--file' => $file, '--dry-run' => true])->assertSuccessful();
        $this->assertSame(0, StandardProductCode::count());

        $this->artisan('shoppinglist:standard-codes', ['--file' => $file])->assertSuccessful();
        $this->assertSame(2, StandardProductCode::count());
        $milk = StandardProductCode::where('code', self::MILK)->firstOrFail();
        $this->assertSame(['Milch', 'Valflora', 'openfoodfacts:category', 1], [$milk->product_name, $milk->brand, $milk->source, $milk->version]);
        // The name of the standard product as listed (case of the CSV ignored).
        $this->assertSame('Butter', StandardProductCode::where('code', '04006381333931')->value('product_name'));

        // Again: nothing changes.
        $updatedAt = $milk->updated_at;
        $this->artisan('shoppinglist:standard-codes', ['--file' => $file])->assertSuccessful();
        $this->assertSame(2, StandardProductCode::count());
        $this->assertEquals($updatedAt, $milk->fresh()->updated_at);
        $this->assertSame(1, $milk->fresh()->version);

        // A changed row gets a new version, a dropped one is soft deleted (devices get the deletion), a re-added one comes back.
        $this->csv(['7610200000002,Vollmilch,Emmi,openfoodfacts:category']);
        $this->artisan('shoppinglist:standard-codes', ['--file' => $file])->assertSuccessful();
        $this->assertSame(['Vollmilch', 'Emmi', 2], [$milk->fresh()->product_name, $milk->fresh()->brand, $milk->fresh()->version]);
        $butter = StandardProductCode::withTrashed()->where('code', '04006381333931')->firstOrFail();
        $this->assertSoftDeleted($butter);
        $this->assertSame(2, $butter->version);

        $this->csv(['7610200000002,Vollmilch,Emmi,openfoodfacts:category', '4006381333931,Butter,Floralp,openfoodfacts:name']);
        $this->artisan('shoppinglist:standard-codes', ['--file' => $file])->assertSuccessful();
        $this->assertNotSoftDeleted($butter->fresh());
        $this->assertSame(3, $butter->fresh()->version);
    }

    public function test_a_missing_empty_or_invalid_csv_fails_and_removes_nothing(): void
    {
        $count = StandardProductCode::count();
        $this->assertGreaterThan(1000, $count);

        // Missing (renamed) file.
        $this->artisan('shoppinglist:standard-codes', ['--file' => $this->file.'-gone'])->assertFailed();
        // Empty file, header only, no valid row.
        file_put_contents($this->file, '');
        $this->artisan('shoppinglist:standard-codes', ['--file' => $this->file])->assertFailed();
        $this->artisan('shoppinglist:standard-codes', ['--file' => $this->csv([])])->assertFailed();
        $this->artisan('shoppinglist:standard-codes', ['--file' => $this->csv(['7610200000003,Milch,X,openfoodfacts:category'])])->assertFailed();

        $this->assertSame($count, StandardProductCode::count());
        $this->assertSame(0, StandardProductCode::onlyTrashed()->count());
    }

    public function test_the_migration_fails_when_the_import_fails(): void
    {
        $migration = require database_path('migrations/2026_12_13_110100_add_standard_product_codes.php');
        Artisan::shouldReceive('call')->once()->with('shoppinglist:standard-codes')->andReturn(1);
        Artisan::shouldReceive('output')->andReturn('Standard codes CSV not found or not readable');

        $this->expectException(RuntimeException::class);
        $this->expectExceptionMessage('Standard codes CSV not found');
        $migration->up();
    }

    public function test_every_user_pulls_the_standard_codes_deleted_ones_as_tombstones(): void
    {
        $user = User::factory()->create();
        $code = StandardProductCode::firstOrFail();
        $gone = StandardProductCode::skip(1)->firstOrFail();
        $gone->version++;
        $gone->save();
        $gone->delete();

        $documents = collect($this->pullAll($user, 'standardcodes'))->keyBy('id');

        $this->assertSame(StandardProductCode::withTrashed()->count(), $documents->count());
        $this->assertSame([
            'id' => $code->id, 'code' => $code->code, 'product_name' => $code->product_name, 'brand' => $code->brand,
            'source' => $code->source, 'version' => 1, 'updated_at' => $code->syncTimestamp(), '_deleted' => false,
        ], $documents[$code->id]);
        $this->assertSame(['id' => $gone->id, 'code' => '', 'product_name' => '', 'version' => 2, 'updated_at' => $gone->fresh()->syncTimestamp(), '_deleted' => true], $documents[$gone->id]);

        // Like every sync route: verified users only.
        $this->actingAs(User::factory()->unverified()->create())->getJson('/sync/standardcodes/pull')->assertForbidden();
    }

    public function test_pushes_change_nothing_and_get_the_server_documents_back(): void
    {
        $user = User::factory()->create();
        $code = StandardProductCode::firstOrFail();
        $unknown = (string) Str::uuid();

        $response = $this->actingAs($user)->postJson('/sync/standardcodes/push', [
            ['assumedMasterState' => ['id' => $code->id, 'version' => 1], 'newDocumentState' => ['id' => $code->id, 'code' => $code->code, 'product_name' => 'Gestohlen', 'version' => 2]],
            ['assumedMasterState' => ['id' => $code->id, 'version' => 1], 'newDocumentState' => ['id' => $code->id, 'version' => 3, '_deleted' => true]],
            ['newDocumentState' => ['id' => $unknown, 'code' => self::MILK, 'product_name' => 'Milch']],
        ])->assertOk();

        $this->assertSame($code->product_name, $code->fresh()->product_name);
        $this->assertNotSoftDeleted($code->fresh());
        $this->assertFalse(StandardProductCode::whereKey($unknown)->exists());
        $conflicts = collect($response->json())->keyBy('id');
        $this->assertSame($code->product_name, $conflicts[$code->id]['product_name']);
        $this->assertTrue($conflicts[$unknown]['_deleted']);

        $this->actingAs($user)->postJson('/sync/standardcodes/push', [['newDocumentState' => ['id' => 'no-uuid']]])->assertUnprocessable();
    }

    public function test_older_clients_keep_working(): void
    {
        $user = User::factory()->create();

        // The product codes of a client from before phase 6 do not contain the public codes.
        $this->actingAs($user)->getJson('/sync/productcodes/pull')->assertOk()->assertJsonCount(0, 'documents');
        $this->assertSame(0, ProductCode::count());
        // Settings from before the Open Food Facts lookup are still accepted, the lookup stays off.
        $this->actingAs($user)->putJson('/preferences', ['scan_sound' => false])->assertNoContent();
        $this->actingAs($user)->getJson('/me')->assertOk()->assertJsonPath('preferences.code_lookup', false);
        $this->actingAs($user)->putJson('/preferences', ['code_lookup' => true])->assertNoContent();
        $this->actingAs($user)->getJson('/me')->assertJsonPath('preferences.code_lookup', true);
        $this->actingAs($user)->putJson('/preferences', ['code_lookup' => 'yes please'])->assertUnprocessable();
    }
}
