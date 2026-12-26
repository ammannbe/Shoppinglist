<?php

namespace Tests\Feature;

use App\Models\Household;
use App\Models\MealPlan;
use App\Models\Product;
use App\Models\ShoppingList;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request as HttpRequest;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Symfony\Component\HttpFoundation\Response;
use Tests\TestCase;

/**
 * app_user.deleted (a moderator deletes a reported local user in the AccountManager) and `shared_content` of
 * app_user.deleted and user.deleted (contract: AccountManager docs/ENTITLEMENTS-API.md 5.2).
 */
class AccountManagerAppUserDeletionTest extends TestCase
{
    use RefreshDatabase;

    private const SECRET = 'f00dbabe00000000000000000000000000000000000000000000000000000000';

    private const BASE = 'https://account-manager.test/api';

    private User $user;

    protected function setUp(): void
    {
        parent::setUp();

        // Only the user reports: the webhook is open for them alone.
        config([
            'households.account_manager' => ['url' => 'https://account-manager.test', 'key' => 'shoppinglist', 'secret' => self::SECRET, 'report_shares' => false, 'report_users' => true],
            'login.local.emergency_emails' => ['admin@example.com'],
        ]);

        Http::fake(fn (HttpRequest $request) => match ($request->method()) {
            'DELETE' => Http::response(null, 204),
            default => Http::response(['ok' => true]),
        });

        $this->user = User::factory()->create(['email' => 'reported@example.com']);
    }

    /**
     * @param  array<string, mixed>  $data
     * @param  array<string, mixed>  $options
     * @return TestResponse<Response>
     */
    private function webhook(string $type, array $data, array $options = []): TestResponse
    {
        $body = (string) json_encode([
            'event_id' => $options['event_id'] ?? (string) Str::uuid(),
            'type' => $type,
            'occurred_at' => now()->utc()->format('Y-m-d\TH:i:s.v\Z'),
            'data' => $data,
        ], JSON_UNESCAPED_SLASHES);
        $timestamp = (string) ($options['timestamp'] ?? now()->getTimestamp());
        $signature = 'sha256='.hash_hmac('sha256', $timestamp.'.'.$body, $options['secret'] ?? self::SECRET);

        return $this->call('POST', '/api/account-manager/webhook', server: [
            'CONTENT_TYPE' => 'application/json',
            'HTTP_ACCEPT' => 'application/json',
            'HTTP_X_ACCOUNT_MANAGER_EVENT' => $type,
            'HTTP_X_ACCOUNT_MANAGER_TIMESTAMP' => $timestamp,
            'HTTP_X_ACCOUNT_MANAGER_SIGNATURE' => $options['signature'] ?? $signature,
        ], content: $body);
    }

    /**
     * @param  array<string, mixed>  $options
     * @return TestResponse<Response>
     */
    private function deleteAppUser(User|string $user, ?string $email = null, ?string $sharedContent = null, array $options = []): TestResponse
    {
        $data = ['user' => ['external_id' => $user instanceof User ? (string) $user->id : $user, 'email' => $email]];

        if ($sharedContent !== null) {
            $data['shared_content'] = $sharedContent;
        }

        return $this->webhook('app_user.deleted', $data, $options);
    }

    private function createList(User $user, string $name): ShoppingList
    {
        $id = (string) Str::uuid();
        $this->actingAs($user)->postJson('/sync/lists/push', [['newDocumentState' => ['id' => $id, 'name' => $name]]])
            ->assertOk()->assertExactJson([]);

        return ShoppingList::findOrFail($id);
    }

    private function createPlan(User $user, string $name): MealPlan
    {
        $id = (string) Str::uuid();
        $this->actingAs($user)->postJson('/sync/mealplans/push', [['newDocumentState' => ['id' => $id, 'name' => $name, 'position' => 1]]])
            ->assertOk()->assertExactJson([]);

        return MealPlan::findOrFail($id);
    }

    /**
     * @return array<string, mixed>|null
     */
    private function pulled(User $user, string $collection, string $id): ?array
    {
        return collect($this->actingAs($user)->getJson("/sync/{$collection}/pull")->json('documents'))->firstWhere('id', $id);
    }

    /**
     * @return list<HttpRequest>
     */
    private function reportedDeletions(User $user): array
    {
        return Http::recorded(fn (HttpRequest $request) => $request->method() === 'DELETE' && $request->url() === self::BASE.'/service-users/'.$user->id)
            ->map(fn (array $pair) => $pair[0])->values()->all();
    }

    public function test_a_local_user_is_deleted_with_the_private_contents_and_the_deletion_is_reported(): void
    {
        Storage::fake();
        Log::spy();
        $member = User::factory()->create();
        $private = $this->createList($this->user, 'Privat');
        $shared = $this->createList($this->user, 'Geteilt');
        $shared->addMember($member);
        $product = new Product(['name' => 'Spezialmehl']);
        $product->forceFill(['owner_id' => $this->user->id, 'image' => (string) Str::uuid()])->save();
        Storage::put('images/'.$product->image, 'jpg');
        $eventId = (string) Str::uuid();

        // The address is compared case-insensitively.
        $this->deleteAppUser($this->user, 'Reported@Example.com', options: ['event_id' => $eventId])
            ->assertOk()->assertExactJson(['result' => 'deleted']);

        $this->assertNull(User::find($this->user->id));
        $this->assertNull(ShoppingList::withTrashed()->find($private->id));
        $this->assertNull(Product::withTrashed()->find($product->id));
        Storage::assertMissing('images/'.$product->image);
        // Without shared_content: today's behaviour, shared lists go to another member.
        $this->assertSame($member->id, $shared->fresh()?->owner_id);
        $this->assertFalse($shared->fresh()?->trashed());
        // The AccountManager row goes away.
        $this->assertCount(1, $this->reportedDeletions($this->user));
        // Logged with the ids only.
        Log::shouldHaveReceived('info')->withArgs(fn (string $message, array $context) => str_contains($message, 'app_user.deleted')
            && $context['user_id'] === $this->user->id && $context['event_id'] === $eventId
            && ! str_contains((string) json_encode($context), 'reported@example.com'))->once();
    }

    public function test_unknown_users_and_replays_are_not_found(): void
    {
        $other = User::factory()->create();
        $eventId = (string) Str::uuid();

        $this->deleteAppUser('999999')->assertOk()->assertExactJson(['result' => 'not_found']);
        $this->deleteAppUser('not-a-number')->assertOk()->assertExactJson(['result' => 'not_found']);

        $this->deleteAppUser($this->user, options: ['event_id' => $eventId])->assertOk()->assertExactJson(['result' => 'deleted']);
        $this->deleteAppUser($this->user, options: ['event_id' => $eventId])->assertOk()->assertExactJson(['result' => 'not_found']);
        // A replayed event_id never deletes, whatever it names.
        $this->deleteAppUser($other, options: ['event_id' => $eventId])->assertOk()->assertExactJson(['result' => 'not_found']);
        $this->assertNotNull($other->fresh());
        // A new event for the deleted user: not found.
        $this->deleteAppUser($this->user)->assertOk()->assertExactJson(['result' => 'not_found']);
    }

    public function test_refusals_are_checked_in_order_and_delete_nothing(): void
    {
        $linked = User::factory()->linked('sub-1')->create(['email' => 'linked@example.com']);
        $emergency = User::factory()->create(['email' => 'Admin@example.com']);
        $linkedEmergency = User::factory()->linked('sub-2')->create(['email' => 'admin2@example.com']);
        config(['login.local.emergency_emails' => ['admin@example.com', 'admin2@example.com']]);

        // mismatch before linked and protected.
        $this->deleteAppUser($linked, 'someone@example.com')->assertStatus(409)->assertExactJson(['result' => 'refused', 'reason' => 'mismatch']);
        $this->deleteAppUser($emergency, 'someone@example.com')->assertStatus(409)->assertExactJson(['result' => 'refused', 'reason' => 'mismatch']);
        // linked before protected.
        $this->deleteAppUser($linked, 'linked@example.com')->assertStatus(409)->assertExactJson(['result' => 'refused', 'reason' => 'linked']);
        $this->deleteAppUser($linkedEmergency)->assertStatus(409)->assertExactJson(['result' => 'refused', 'reason' => 'linked']);
        // Emergency users (case-insensitive) are protected, also without email in the event.
        $this->deleteAppUser($emergency, 'admin@example.com')->assertStatus(409)->assertExactJson(['result' => 'refused', 'reason' => 'protected']);
        $this->deleteAppUser($emergency)->assertStatus(409)->assertExactJson(['result' => 'refused', 'reason' => 'protected']);

        $this->assertNotNull($linked->fresh());
        $this->assertNotNull($emergency->fresh());
        $this->assertNotNull($linkedEmergency->fresh());

        // A refused event is not remembered: a later delivery is decided again.
        $eventId = (string) Str::uuid();
        $this->deleteAppUser($this->user, 'wrong@example.com', options: ['event_id' => $eventId])->assertStatus(409);
        $this->deleteAppUser($this->user, 'reported@example.com', options: ['event_id' => $eventId])->assertOk()->assertExactJson(['result' => 'deleted']);
    }

    public function test_invalid_signatures_and_a_closed_webhook_are_rejected(): void
    {
        $this->deleteAppUser($this->user, options: ['secret' => 'wrong'])->assertUnauthorized();
        $this->deleteAppUser($this->user, options: ['timestamp' => now()->subMinutes(10)->getTimestamp()])->assertUnauthorized();
        $this->webhook('app_user.deleted', ['user' => []])->assertUnprocessable();
        $this->assertNotNull($this->user->fresh());

        config(['households.account_manager.report_users' => false]);
        $this->deleteAppUser($this->user)->assertNotFound();
        $this->assertNotNull($this->user->fresh());
    }

    public function test_shared_content_delete_deletes_shared_lists_and_plans_for_the_members(): void
    {
        $member = User::factory()->create();
        $housemate = User::factory()->create();
        $list = $this->createList($this->user, 'Geteilt');
        $list->addMember($member);
        $household = new Household(['name' => 'WG']);
        $household->creator()->associate($this->user)->save();
        $household->addMember($this->user, 'admin');
        $household->addMember($housemate);
        $viaHousehold = $this->createList($this->user, 'WG-Liste');
        $viaHousehold->shareWith($household);
        $plan = $this->createPlan($this->user, 'Wochenplan');
        $plan->addMember($member);
        $this->assertFalse($this->pulled($member, 'lists', $list->id)['_deleted']);
        $this->assertFalse($this->pulled($housemate, 'lists', $viaHousehold->id)['_deleted']);
        $this->assertFalse($this->pulled($member, 'mealplans', $plan->id)['_deleted']);

        $this->deleteAppUser($this->user, sharedContent: 'delete')->assertOk()->assertExactJson(['result' => 'deleted']);

        $this->assertNull(User::find($this->user->id));
        // Deleted for everybody; the members' devices get the deletions.
        $this->assertTrue($list->fresh()?->trashed());
        $this->assertTrue($viaHousehold->fresh()?->trashed());
        $this->assertTrue($plan->fresh()?->trashed());
        $this->assertTrue($this->pulled($member, 'lists', $list->id)['_deleted']);
        $this->assertTrue($this->pulled($housemate, 'lists', $viaHousehold->id)['_deleted']);
        $this->assertTrue($this->pulled($member, 'mealplans', $plan->id)['_deleted']);
        // The household is left as before (it is no content of the user).
        $this->assertSame('admin', $household->fresh()?->roleOf($housemate));
    }

    public function test_shared_content_transfer_and_unknown_values_hand_shared_lists_over(): void
    {
        $member = User::factory()->create();
        $list = $this->createList($this->user, 'Geteilt');
        $list->addMember($member);
        $plan = $this->createPlan($this->user, 'Wochenplan');
        $plan->addMember($member);

        $this->deleteAppUser($this->user, sharedContent: 'transfer')->assertOk()->assertExactJson(['result' => 'deleted']);

        $this->assertSame($member->id, $list->fresh()?->owner_id);
        $this->assertTrue($this->pulled($member, 'lists', $list->id)['is_owner']);
        $this->assertSame($member->id, $plan->fresh()?->owner_id);

        // Unknown values (later extensions) are the default (transfer).
        $other = User::factory()->create();
        $second = $this->createList($other, 'Zweite');
        $second->addMember($member);
        $this->deleteAppUser($other, sharedContent: 'archive')->assertOk()->assertExactJson(['result' => 'deleted']);
        $this->assertSame($member->id, $second->fresh()?->owner_id);
    }

    public function test_user_deleted_honours_shared_content(): void
    {
        $linked = User::factory()->linked('sub-9')->create();
        $member = User::factory()->create();
        $list = $this->createList($linked, 'Geteilt');
        $list->addMember($member);
        $kept = User::factory()->linked('sub-10')->create();
        $handedOver = $this->createList($kept, 'Übergeben');
        $handedOver->addMember($member);

        $this->webhook('user.deleted', ['user' => ['sub' => 'sub-9'], 'shared_content' => 'delete'])->assertNoContent();
        $this->webhook('user.deleted', ['user' => ['sub' => 'sub-10']])->assertNoContent();

        $this->assertNull(User::find($linked->id));
        $this->assertTrue($list->fresh()?->trashed());
        $this->assertTrue($this->pulled($member, 'lists', $list->id)['_deleted']);
        $this->assertNull(User::find($kept->id));
        $this->assertSame($member->id, $handedOver->fresh()?->owner_id);
        $this->assertCount(1, $this->reportedDeletions($linked));
    }
}
