<?php

namespace Tests\Feature;

use App\Http\Controllers\SyncController;
use App\Models\Household;
use App\Models\ProductCode;
use App\Models\ProductCodeShare;
use App\Models\ShoppingList;
use App\Models\User;
use App\Services\UserDeletion;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

/**
 * Product codes (barcodes): sync, validation, dedupe, household visibility with tombstones after the end of the
 * access, limits, renaming hooks and the deletion of accounts.
 */
class ProductCodeSyncTest extends TestCase
{
    use RefreshDatabase;

    private const MILK = '07610200000002';

    private function push(User $user, array $rows, string $collection = 'productcodes'): TestResponse
    {
        return $this->actingAs($user)->postJson("/sync/{$collection}/push", $rows);
    }

    private function pull(User $user, array $checkpoint = []): TestResponse
    {
        return $this->actingAs($user)->getJson('/sync/productcodes/pull?'.http_build_query($checkpoint));
    }

    private function createCode(User $user, array $attributes = []): string
    {
        $id = (string) Str::uuid();
        $this->push($user, [['newDocumentState' => [
            'id' => $id, 'kind' => 'gtin', 'code' => self::MILK, 'format' => 'ean_13', 'product_name' => 'Milch', 'store' => null, 'match' => null,
            ...$attributes,
        ]]])->assertOk()->assertExactJson([]);

        return $id;
    }

    private function doc(User $user, string $id): ?array
    {
        return collect($this->pull($user)->json('documents'))->firstWhere('id', $id);
    }

    /**
     * A deleted document without any content of the code.
     */
    private function assertTombstone(?array $doc): void
    {
        $this->assertNotNull($doc);
        $this->assertSame(['id', 'kind', 'code', 'product_name', 'version', 'updated_at', '_deleted'], array_keys($doc));
        $this->assertTrue($doc['_deleted']);
        $this->assertSame('', $doc['code']);
        $this->assertSame('', $doc['product_name']);
    }

    private function household(User $admin, string $name = 'Familie Muster'): Household
    {
        $household = new Household(['name' => $name]);
        $household->creator()->associate($admin)->save();
        $household->addMember($admin, 'admin');

        return $household;
    }

    public function test_own_codes_are_synced(): void
    {
        $user = User::factory()->create();
        $id = $this->createCode($user, ['store' => ' M ']);

        $doc = $this->doc($user, $id);
        $this->assertSame([
            'id' => $id, 'kind' => 'gtin', 'code' => self::MILK, 'format' => 'ean_13', 'product_name' => 'Milch', 'store' => 'M', 'match' => null,
            'is_own' => true, 'owner_email' => $user->email, 'version' => 1, 'updated_at' => $doc['updated_at'], '_deleted' => false,
        ], $doc);

        // Changes with the known version are applied, others return the server state.
        $this->push($user, [['assumedMasterState' => $doc, 'newDocumentState' => [...$doc, 'product_name' => 'Vollmilch', 'version' => 2]]])->assertExactJson([]);
        $this->push($user, [['assumedMasterState' => $doc, 'newDocumentState' => [...$doc, 'product_name' => 'Rahm', 'version' => 2]]])
            ->assertJsonPath('0.product_name', 'Vollmilch');

        $current = $this->doc($user, $id);
        $this->push($user, [['assumedMasterState' => $current, 'newDocumentState' => [...$current, 'version' => 3, '_deleted' => true]]])->assertExactJson([]);
        $this->assertTombstone($this->doc($user, $id));
        $this->assertSoftDeleted('product_codes', ['id' => $id]);
    }

    public function test_pushes_are_validated(): void
    {
        $user = User::factory()->create();
        $row = fn (array $doc) => [['newDocumentState' => ['id' => (string) Str::uuid(), 'kind' => 'gtin', 'code' => self::MILK, 'product_name' => 'Milch', ...$doc]]];

        $this->push($user, $row(['code' => '7610200000002']))->assertJsonValidationErrors('0.newDocumentState.code');
        $this->push($user, $row(['code' => '07610200000003']))->assertJsonValidationErrors('0.newDocumentState.code');
        $this->push($user, $row(['kind' => 'qr']))->assertJsonValidationErrors('0.newDocumentState.kind');
        $this->push($user, $row(['product_name' => '']))->assertJsonValidationErrors('0.newDocumentState.product_name');
        $this->push($user, $row(['product_name' => str_repeat('x', 256)]))->assertJsonValidationErrors('0.newDocumentState.product_name');
        $this->push($user, $row(['match' => 'prefix5']))->assertJsonValidationErrors('0.newDocumentState.match');
        $this->push($user, $row(['format' => 'EAN 13!']))->assertJsonValidationErrors('0.newDocumentState.format');
        $this->push($user, $row(['store' => str_repeat('x', 256)]))->assertJsonValidationErrors('0.newDocumentState.store');
        $this->push($user, $row(['kind' => 'other', 'code' => str_repeat('x', 256)]))->assertJsonValidationErrors('0.newDocumentState.code');

        // Other codes are stored as typed (no check digit), a gtin only normalised; prefix7 is accepted already.
        $this->push($user, $row(['kind' => 'other', 'code' => 'ABC-123', 'format' => 'code_128']))->assertExactJson([]);
        $this->push($user, $row(['code' => '02112345012506', 'store' => 'M', 'match' => 'prefix7']))->assertExactJson([]);
        $this->assertSame(['ABC-123', '02112345012506'], ProductCode::orderBy('code', 'desc')->pluck('code')->all());
    }

    public function test_there_is_one_live_code_per_owner_kind_code_and_shop(): void
    {
        $user = User::factory()->create();
        $other = User::factory()->create();
        $first = $this->createCode($user);
        $migros = $this->createCode($user, ['store' => 'M', 'product_name' => 'Milch Migros']);
        $foreign = $this->createCode($other);
        $checkpoint = $this->pull($user)->json('checkpoint');
        $this->travel(1)->seconds();

        // The same code without shop again (another device, or assigned to another product): the older one goes.
        $second = $this->createCode($user, ['product_name' => 'Vollmilch']);
        $documents = collect($this->pull($user, $checkpoint)->json('documents'))->keyBy('id');
        $this->assertTombstone($documents[$first]);
        $this->assertFalse($documents[$second]['_deleted']);
        $this->assertFalse($this->doc($user, $migros)['_deleted']);
        $this->assertFalse($this->doc($other, $foreign)['_deleted']);
        $this->assertSame(2, ProductCode::where('owner_id', $user->id)->count());

        // Shop tags compare like names; «other» codes by their exact text.
        $this->createCode($user, ['store' => 'm', 'product_name' => 'Milch Migros']);
        $this->assertSoftDeleted('product_codes', ['id' => $migros]);
        $this->createCode($user, ['kind' => 'other', 'code' => 'abc']);
        $this->createCode($user, ['kind' => 'other', 'code' => 'ABC']);
        $this->assertSame(2, ProductCode::where('owner_id', $user->id)->where('kind', 'other')->count());

        // An offline device pushing the deleted duplicate gets the tombstone back.
        $stale = ['id' => $first, 'kind' => 'gtin', 'code' => self::MILK, 'format' => 'ean_13', 'product_name' => 'Milch', 'version' => 1];
        $this->push($user, [['assumedMasterState' => $stale, 'newDocumentState' => [...$stale, 'product_name' => 'Rahm', 'version' => 2]]])
            ->assertJsonPath('0._deleted', true);
    }

    public function test_the_newest_assignment_wins_also_when_an_older_offline_one_is_pushed_later(): void
    {
        $user = User::factory()->create();
        $start = now();
        // Device A assigns the code offline at the start (its id is a UUID v7 of that time) …
        $offline = (string) Str::uuid7($start);
        // … device B assigns it to another product ten minutes later and is online.
        $this->travel(10)->minutes();
        $newer = $this->createCode($user, ['product_name' => 'Vollmilch']);
        // A comes online and pushes its older assignment: B's stays, A's comes back as a tombstone.
        $this->travel(10)->minutes();
        $response = $this->push($user, [['newDocumentState' => [
            'id' => $offline, 'kind' => 'gtin', 'code' => self::MILK, 'format' => 'ean_13', 'product_name' => 'Milch', 'store' => null, 'version' => 1,
        ]]])->assertOk();
        $this->assertSame($offline, $response->json('0.id'));
        $this->assertTrue($response->json('0._deleted'));
        $this->assertFalse(ProductCode::withTrashed()->whereKey($offline)->exists());
        $this->assertNotSoftDeleted('product_codes', ['id' => $newer]);
        $this->assertSame('Vollmilch', ProductCode::where('owner_id', $user->id)->sole()->product_name);

        // An assignment made after B's (offline too) wins and B's goes; other shops are not touched.
        $migros = $this->createCode($user, ['store' => 'M', 'product_name' => 'Milch Migros']);
        $later = (string) Str::uuid7(now()->subMinutes(2));
        $this->travel(1)->minutes();
        $this->push($user, [['newDocumentState' => [
            'id' => $later, 'kind' => 'gtin', 'code' => self::MILK, 'format' => 'ean_13', 'product_name' => 'Bio Milch', 'store' => null, 'version' => 1,
        ]]])->assertOk()->assertExactJson([]);
        $this->assertSoftDeleted('product_codes', ['id' => $newer]);
        $this->assertNotSoftDeleted('product_codes', ['id' => $later]);
        $this->assertNotSoftDeleted('product_codes', ['id' => $migros]);

        // A device clock ahead counts as now; a changed row counts as changed now.
        $future = (string) Str::uuid7(now()->addDay());
        $this->travel(1)->seconds();
        $this->push($user, [['newDocumentState' => [
            'id' => $future, 'kind' => 'gtin', 'code' => self::MILK, 'format' => 'ean_13', 'product_name' => 'Zukunftsmilch', 'store' => null, 'version' => 1,
        ]]])->assertOk()->assertExactJson([]);
        $this->assertSoftDeleted('product_codes', ['id' => $later]);
    }

    public function test_household_members_see_each_others_codes_read_only(): void
    {
        $owner = User::factory()->create();
        $member = User::factory()->create();
        $stranger = User::factory()->create();
        $household = $this->household($owner);
        $household->addMember($member);
        $id = $this->createCode($owner);
        $ownId = $this->createCode($member, ['code' => '04006381333931', 'product_name' => 'Spätzli']);

        $doc = $this->doc($member, $id);
        $this->assertFalse($doc['is_own']);
        $this->assertSame($owner->email, $doc['owner_email']);
        $this->assertTrue($this->doc($owner, $ownId) !== null && ! $this->doc($owner, $ownId)['is_own']);
        $this->assertNull($this->doc($stranger, $id));
        $this->assertSame([$member->email], $this->actingAs($owner)->getJson('/me')->json('code_owners'));
        $this->assertSame([], $this->actingAs($stranger)->getJson('/me')->json('code_owners'));

        // Changing or deleting a member's code returns the server state; strangers are ignored.
        $this->push($member, [['assumedMasterState' => $doc, 'newDocumentState' => [...$doc, 'product_name' => 'Hack', 'version' => 2]]])
            ->assertJsonPath('0.product_name', 'Milch')->assertJsonPath('0._deleted', false);
        $this->push($member, [['assumedMasterState' => $doc, 'newDocumentState' => [...$doc, 'version' => 2, '_deleted' => true]]])
            ->assertJsonPath('0._deleted', false);
        $this->push($stranger, [['assumedMasterState' => $doc, 'newDocumentState' => [...$doc, 'version' => 2, '_deleted' => true]]])->assertExactJson([]);
        $this->assertSame('Milch', ProductCode::find($id)->product_name);

        // Members of lists shared by email do not see the codes.
        $this->assertSame([], collect($this->pull($stranger)->json('documents'))->pluck('id')->all());
    }

    public function test_members_joining_later_get_the_codes_and_removed_members_get_tombstones(): void
    {
        $owner = User::factory()->create();
        $member = User::factory()->create();
        $household = $this->household($owner);
        $id = $this->createCode($owner);
        $memberCode = $this->createCode($member, ['code' => '04006381333931', 'product_name' => 'Spätzli']);
        $checkpoint = $this->pull($member)->json('checkpoint');
        $this->travel(1)->seconds();

        $household->addMember($member);
        // The owner's older code arrives after the checkpoint (touched), next to the member's own one.
        $joined = collect($this->pull($member, $checkpoint)->json('documents'))->keyBy('id');
        $this->assertFalse($joined[$id]['_deleted']);
        $this->assertSame('Milch', $joined[$id]['product_name']);
        $this->assertFalse($this->doc($owner, $memberCode)['_deleted']);

        $checkpoint = $this->pull($member)->json('checkpoint');
        $ownerCheckpoint = $this->pull($owner)->json('checkpoint');
        $this->travel(1)->seconds();
        $this->actingAs($owner)->delete(route('households.members.destroy', [$household, $member]))->assertRedirect();

        // The member's own codes are touched too (the owner no longer sees them), they stay.
        $removed = $this->pull($member, $checkpoint)->assertJsonCount(2, 'documents');
        $documents = collect($removed->json('documents'))->keyBy('id');
        $this->assertTombstone($documents[$id]);
        $this->assertFalse($documents[$memberCode]['_deleted']);
        $this->assertTombstone(collect($this->pull($owner, $ownerCheckpoint)->json('documents'))->firstWhere('id', $memberCode));
        $this->assertTrue(ProductCodeShare::onlyTrashed()->where('viewer_id', $member->id)->where('owner_id', $owner->id)->exists());

        // Codes created or changed after the removal never reach the former member.
        $this->travel(1)->minutes();
        $this->createCode($owner, ['code' => '09506000134352', 'product_name' => 'Geheimtipp']);
        $code = ProductCode::find($id);
        $code->product_name = 'Hafermilch';
        $code->save();
        $this->pull($member, $removed->json('checkpoint'))->assertJsonCount(0, 'documents');
        $this->assertStringNotContainsString('Geheimtipp', $this->pull($member)->getContent());
        $this->assertStringNotContainsString('Hafermilch', $this->pull($member)->getContent());

        // Offline pushes of the former member are ignored.
        $doc = ['id' => $id, 'kind' => 'gtin', 'code' => self::MILK, 'product_name' => 'Milch', 'version' => 1];
        $this->push($member, [['assumedMasterState' => $doc, 'newDocumentState' => [...$doc, 'version' => 2, '_deleted' => true]]])->assertExactJson([]);
        $this->assertNull(ProductCode::find($id)->deleted_at);
    }

    public function test_a_parallel_household_change_inserting_the_same_share_does_not_abort_the_membership_change(): void
    {
        $owner = User::factory()->create();
        $member = User::factory()->create();
        $household = $this->household($owner);
        $listId = (string) Str::uuid();
        $this->push($owner, [['newDocumentState' => ['id' => $listId, 'name' => 'Wocheneinkauf']]], 'lists')->assertOk()->assertExactJson([]);
        $list = ShoppingList::findOrFail($listId);
        $list->shareWith($household);

        // Another request (webhook, invitation, households:sync) inserts the pair right after syncFor read the rows.
        $inserted = false;
        DB::listen(function ($query) use (&$inserted, $owner, $member) {
            if (! $inserted && str_starts_with($query->sql, 'select') && str_contains($query->sql, 'product_code_shares')) {
                $inserted = true;
                $now = now()->format('Y-m-d H:i:s.v');
                DB::table('product_code_shares')->insert(['viewer_id' => $member->id, 'owner_id' => $owner->id, 'created_at' => $now, 'updated_at' => $now]);
            }
        });
        $household->addMember($member);

        $this->assertTrue($inserted);
        $this->assertSame(1, ProductCodeShare::where('viewer_id', $member->id)->where('owner_id', $owner->id)->count());
        $this->assertTrue(ProductCodeShare::where('viewer_id', $owner->id)->where('owner_id', $member->id)->exists());
        // The list sync after it ran: the member got the list.
        $this->assertTrue(DB::table('shopping_list_user')->where('shopping_list_id', $list->id)->where('user_id', $member->id)->whereNull('deleted_at')->exists());
    }

    public function test_ensuring_a_share_restores_a_soft_deleted_one_and_never_duplicates(): void
    {
        $viewer = User::factory()->create();
        $owner = User::factory()->create();

        $row = ProductCodeShare::ensure($viewer->id, $owner->id);
        $this->assertSame($row->id, ProductCodeShare::ensure($viewer->id, $owner->id)->id);
        $row->delete();
        $this->assertSame($row->id, ProductCodeShare::ensure($viewer->id, $owner->id)->id);
        $this->assertNotSoftDeleted($row->fresh());
        $this->assertSame(1, ProductCodeShare::withTrashed()->count());
    }

    public function test_deleting_the_household_or_leaving_ends_the_access_unless_another_household_remains(): void
    {
        $owner = User::factory()->create();
        $member = User::factory()->create();
        $household = $this->household($owner);
        $household->addMember($member);
        $id = $this->createCode($owner);

        $household->deleteWithShares();
        $this->assertTombstone($this->doc($member, $id));

        $first = $this->household($owner, 'Familie');
        $first->addMember($member);
        $second = $this->household($member, 'WG');
        $second->addMember($owner);
        $this->assertFalse($this->doc($member, $id)['_deleted']);

        // Still in another household together: the codes stay.
        $second->removeMember($owner);
        $this->assertFalse($this->doc($member, $id)['_deleted']);
        $first->removeMember($member);
        $this->assertTombstone($this->doc($member, $id));
    }

    public function test_codes_follow_renamed_products_and_shops_also_of_older_clients(): void
    {
        $user = User::factory()->create();
        $member = User::factory()->create();
        $this->household($user)->addMember($member);
        $productId = (string) Str::uuid();
        $this->push($user, [['newDocumentState' => ['id' => $productId, 'name' => 'Milch']]], 'products')->assertExactJson([]);
        $storeId = (string) Str::uuid();
        $this->push($user, [['newDocumentState' => ['id' => $storeId, 'name' => 'Hofladen', 'code' => null]]], 'stores')->assertExactJson([]);
        $code = $this->createCode($user, ['product_name' => 'milch ', 'store' => 'Hofladen']);
        $memberCode = $this->createCode($member);

        // A product rename without the codes (an older client): the server renames them.
        $this->push($user, [['assumedMasterState' => ['version' => 1], 'newDocumentState' => ['id' => $productId, 'name' => 'Vollmilch', 'version' => 2]]], 'products')
            ->assertExactJson([]);
        $this->assertSame('Vollmilch', ProductCode::find($code)->product_name);
        $this->assertSame(2, ProductCode::find($code)->version);
        $this->assertSame('Milch', ProductCode::find($memberCode)->product_name);

        $this->push($user, [['assumedMasterState' => ['version' => 1], 'newDocumentState' => ['id' => $storeId, 'name' => 'Hofladen', 'code' => 'HL', 'version' => 2]]], 'stores')
            ->assertExactJson([]);
        $this->assertSame('HL', ProductCode::find($code)->store);
    }

    public function test_limits(): void
    {
        $user = User::factory()->create();
        $now = now()->format('Y-m-d H:i:s.v');
        foreach (array_chunk(range(1, ProductCode::LIMIT), 1000) as $chunk) {
            DB::table('product_codes')->insert(array_map(fn (int $n) => [
                'id' => (string) Str::uuid(), 'owner_id' => $user->id, 'kind' => 'other', 'code' => "C{$n}", 'product_name' => 'Milch',
                'version' => 1, 'created_at' => $now, 'updated_at' => $now,
            ], $chunk));
        }

        $id = (string) Str::uuid();
        $this->push($user, [['newDocumentState' => ['id' => $id, 'kind' => 'gtin', 'code' => self::MILK, 'product_name' => 'Milch']]])
            ->assertJsonPath('0.id', $id)->assertJsonPath('0._deleted', true);
        $this->assertDatabaseMissing('product_codes', ['id' => $id]);

        // Rows per push and pushes per minute.
        $rows = array_fill(0, SyncController::CODE_PUSH_ROWS + 1, ['newDocumentState' => ['id' => (string) Str::uuid(), 'kind' => 'other', 'code' => 'x', 'product_name' => 'x']]);
        $this->push($user, $rows)->assertStatus(413);
        for ($i = 0; $i < SyncController::CODE_PUSHES_PER_MINUTE; $i++) {
            RateLimiter::hit('sync-codes:'.$user->id, 60);
        }
        $this->push($user, [])->assertStatus(429);
        $this->push($user, [], 'products')->assertOk();
    }

    public function test_deleted_accounts_take_their_codes_along(): void
    {
        $owner = User::factory()->create();
        $member = User::factory()->create();
        $this->household($owner)->addMember($member);
        $this->createCode($owner);
        $this->createCode($member, ['code' => '04006381333931']);

        app(UserDeletion::class)->delete($owner);

        $this->assertSame(0, ProductCode::withTrashed()->where('owner_id', $owner->id)->count());
        $this->assertSame(0, ProductCodeShare::withTrashed()->where('viewer_id', $owner->id)->orWhere('owner_id', $owner->id)->count());
        $this->assertSame(1, ProductCode::where('owner_id', $member->id)->count());
        $this->assertSame([], $this->actingAs($member)->getJson('/me')->json('code_owners'));
        $this->assertSame([], collect($this->pull($member)->json('documents'))->where('is_own', false)->all());
    }
}
