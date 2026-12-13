<?php

namespace Tests\Feature;

use App\Models\ProductCode;
use App\Models\User;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\DatabaseMigrations;
use Illuminate\Support\Str;
use PDOException;
use Tests\TestCase;

/**
 * A deadlock while pushing product codes (InnoDB: concurrent pushes of the same code lock the duplicates, then
 * insert) is retried instead of answering 500. Without RefreshDatabase: Laravel retries only the outermost
 * transaction, the test transaction would hide it. SQLite cannot deadlock, so the deadlock is simulated (MariaDB
 * behaviour itself is not tested here).
 */
class ProductCodePushRetryTest extends TestCase
{
    use DatabaseMigrations;

    public function test_a_deadlock_is_retried(): void
    {
        $user = User::factory()->create();
        $failures = 1;
        ProductCode::saving(function () use (&$failures) {
            if ($failures-- > 0) {
                throw new QueryException('sqlite', 'insert into "product_codes"', [], new PDOException('SQLSTATE[40001]: Serialization failure: 1213 Deadlock found when trying to get lock; try restarting transaction'));
            }
        });
        $id = (string) Str::uuid7();

        $this->actingAs($user)->postJson('/sync/productcodes/push', [['newDocumentState' => [
            'id' => $id, 'kind' => 'gtin', 'code' => '07610200000002', 'format' => 'ean_13', 'product_name' => 'Milch', 'store' => null,
        ]]])->assertOk()->assertExactJson([]);

        $this->assertSame('Milch', ProductCode::findOrFail($id)->product_name);
        $this->assertSame(-1, $failures);
    }
}
