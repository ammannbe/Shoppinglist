<?php

namespace Tests\Feature;

use App\Models\Household;
use App\Models\Item;
use App\Models\MealEntry;
use App\Models\MealPlan;
use App\Models\PlannedRecipe;
use App\Models\ShoppingList;
use App\Models\User;
use App\Notifications\MealPlanShared;
use App\Services\UserDeletion;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

/**
 * Recipe week plan (meal_plans, meal_entries): sync, sharing by email and with households, deletions,
 * links of list items and the migration of the planned recipes.
 */
class MealPlanTest extends TestCase
{
    use RefreshDatabase;

    private function push(User $user, string $collection, array $rows): TestResponse
    {
        return $this->actingAs($user)->postJson("/sync/{$collection}/push", $rows);
    }

    private function pull(User $user, string $collection, array $checkpoint = []): TestResponse
    {
        return $this->actingAs($user)->getJson("/sync/{$collection}/pull?".http_build_query($checkpoint));
    }

    private function createPlan(User $user, string $name = 'Wochenplan'): MealPlan
    {
        $id = (string) Str::uuid();
        $this->push($user, 'mealplans', [['newDocumentState' => ['id' => $id, 'name' => $name, 'position' => 1]]])
            ->assertOk()->assertExactJson([]);

        return MealPlan::find($id);
    }

    private function createEntry(User $user, MealPlan $plan, array $attributes = []): string
    {
        $id = (string) Str::uuid();
        $this->push($user, 'mealentries', [['newDocumentState' => [
            'id' => $id, 'meal_plan_id' => $plan->id, 'state' => 'saved', 'kind' => 'recipe', 'title' => 'Kürbissuppe',
            'recipe' => ['source' => 'ai', 'key' => null, 'ingredients' => [['name' => 'Kürbis', 'amount' => 500, 'unit' => 'g']], 'instructions' => 'Kochen.'],
            ...$attributes,
        ]]])->assertOk()->assertExactJson([]);

        return $id;
    }

    private function planDoc(User $user, MealPlan $plan): ?array
    {
        return collect($this->pull($user, 'mealplans')->json('documents'))->firstWhere('id', $plan->id);
    }

    private function entryDoc(User $user, string $id): ?array
    {
        return collect($this->pull($user, 'mealentries')->json('documents'))->firstWhere('id', $id);
    }

    private function household(User $admin, string $name = 'Familie Muster'): Household
    {
        $household = new Household(['name' => $name]);
        $household->creator()->associate($admin)->save();
        $household->addMember($admin, 'admin');

        return $household;
    }

    /**
     * @return array{0: User, 1: User, 2: Household, 3: MealPlan, 4: string}
     */
    private function sharedPlan(): array
    {
        $owner = User::factory()->create();
        $member = User::factory()->create();
        $household = $this->household($owner);
        $household->addMember($member);
        $plan = $this->createPlan($owner);
        $entryId = $this->createEntry($owner, $plan);
        $this->actingAs($owner)->postJson("/meal-plans/{$plan->id}/households", ['household' => $household->uuid])->assertNoContent();

        return [$owner, $member, $household, $plan, $entryId];
    }

    // ---- sync

    public function test_plans_and_entries_are_synced(): void
    {
        $user = User::factory()->create();
        $plan = $this->createPlan($user);
        $entryId = $this->createEntry($user, $plan, ['state' => 'scheduled', 'date' => '2026-12-14', 'meal' => 'dinner', 'persons' => 3, 'list_added_at' => 1_700_000_000_123]);

        $doc = $this->planDoc($user, $plan);
        $this->assertSame('Wochenplan', $doc['name']);
        $this->assertTrue($doc['is_owner']);
        $this->assertSame(1, $doc['position']);
        $this->assertNull($doc['household_size']);
        $this->assertFalse($doc['_deleted']);

        $entry = $this->entryDoc($user, $entryId);
        $this->assertSame(['scheduled', '2026-12-14', 'dinner', 3, 'Kürbissuppe', $user->email, 1_700_000_000_123], [
            $entry['state'], $entry['date'], $entry['meal'], $entry['persons'], $entry['title'], $entry['creator_email'], $entry['list_added_at'],
        ]);
        $this->assertSame('Kochen.', $entry['recipe']['instructions']);
        $this->assertFalse($entry['_deleted']);
    }

    public function test_entry_conflicts_return_the_server_state(): void
    {
        $user = User::factory()->create();
        $plan = $this->createPlan($user);
        $entryId = $this->createEntry($user, $plan);
        $doc = $this->entryDoc($user, $entryId);

        $this->push($user, 'mealentries', [['assumedMasterState' => $doc, 'newDocumentState' => [...$doc, 'state' => 'done', 'version' => 2]]])
            ->assertExactJson([]);
        // A device that did not know version 2 yet.
        $this->push($user, 'mealentries', [['assumedMasterState' => $doc, 'newDocumentState' => [...$doc, 'title' => 'Alt', 'version' => 2]]])
            ->assertOk()->assertJsonPath('0.state', 'done')->assertJsonPath('0.version', 2);
        $this->assertSame('Kürbissuppe', MealEntry::find($entryId)->title);

        // Deleted.
        $current = $this->entryDoc($user, $entryId);
        $this->push($user, 'mealentries', [['assumedMasterState' => $current, 'newDocumentState' => [...$current, '_deleted' => true, 'version' => 3]]])
            ->assertExactJson([]);
        $this->assertTrue($this->entryDoc($user, $entryId)['_deleted']);
    }

    public function test_entries_are_normalised_and_validated(): void
    {
        $user = User::factory()->create();
        $plan = $this->createPlan($user);

        // Scheduled without a day is saved; saved entries have no day; texts have no recipe.
        $scheduled = $this->createEntry($user, $plan, ['state' => 'scheduled', 'date' => null, 'meal' => 'lunch']);
        $this->assertSame(['saved', null, null], [MealEntry::find($scheduled)->state, MealEntry::find($scheduled)->date, MealEntry::find($scheduled)->meal]);
        $text = $this->createEntry($user, $plan, ['kind' => 'text', 'title' => 'Müesli', 'state' => 'scheduled', 'date' => '2026-12-12', 'meal' => 'breakfast']);
        $this->assertNull(MealEntry::find($text)->recipe);

        // Unknown snapshot fields are dropped, a too large snapshot loses the preparation first.
        $large = $this->createEntry($user, $plan, ['recipe' => ['source' => 'ai', 'secret' => 'x', 'instructions' => str_repeat('a', 19_000), 'reason' => str_repeat('b', 1000),
            'ingredients' => array_fill(0, 100, ['name' => str_repeat('c', 200)])]]);
        $recipe = MealEntry::find($large)->recipe;
        $this->assertArrayNotHasKey('secret', $recipe);
        $this->assertArrayNotHasKey('instructions', $recipe);
        $this->assertLessThanOrEqual(MealEntry::RECIPE_MAX_BYTES, strlen(json_encode($recipe)));

        foreach ([['state' => 'eaten'], ['meal' => 'snack'], ['date' => '12.12.2026'], ['persons' => 0], ['kind' => 'out'], ['title' => '']] as $invalid) {
            $this->push($user, 'mealentries', [['newDocumentState' => ['id' => (string) Str::uuid(), 'meal_plan_id' => $plan->id, 'title' => 'X', ...$invalid]]])
                ->assertUnprocessable();
        }

        // Entries of a plan created offline and not pushed yet are retried.
        $this->push($user, 'mealentries', [['newDocumentState' => ['id' => (string) Str::uuid(), 'meal_plan_id' => (string) Str::uuid(), 'title' => 'X']]])
            ->assertStatus(409);
    }

    public function test_plan_conflicts_and_renames(): void
    {
        $user = User::factory()->create();
        $plan = $this->createPlan($user);
        $doc = $this->planDoc($user, $plan);
        $this->push($user, 'mealplans', [['assumedMasterState' => $doc, 'newDocumentState' => [...$doc, 'name' => 'Ferien', 'position' => 3, 'version' => 2]]])
            ->assertExactJson([]);
        $this->push($user, 'mealplans', [['assumedMasterState' => $doc, 'newDocumentState' => [...$doc, 'name' => 'Alt', 'version' => 2]]])
            ->assertJsonPath('0.name', 'Ferien');
        $this->assertSame(3, $this->planDoc($user, $plan)['position']);

        // The same id pushed as a new document (first plan created offline and on the server): the server's wins.
        $this->push($user, 'mealplans', [['newDocumentState' => ['id' => $plan->id, 'name' => 'Wochenplan']]])->assertJsonPath('0.name', 'Ferien');
    }

    // ---- sharing by email

    public function test_owners_share_plans_by_email_and_members_leave(): void
    {
        Notification::fake();
        $owner = User::factory()->create();
        $member = User::factory()->create();
        $plan = $this->createPlan($owner);
        $entryId = $this->createEntry($owner, $plan);

        $this->actingAs($member)->postJson("/meal-plans/{$plan->id}/members", ['email' => $owner->email])->assertForbidden();
        $this->actingAs($owner)->postJson("/meal-plans/{$plan->id}/members", ['email' => strtoupper($member->email)])->assertNoContent();
        Notification::assertSentTo($member, MealPlanShared::class);

        $doc = $this->planDoc($member, $plan);
        $this->assertFalse($doc['is_owner']);
        $this->assertSame($owner->email, $doc['owner_email']);
        $this->assertSame([$member->email], $this->planDoc($owner, $plan)['members']);
        $entry = $this->entryDoc($member, $entryId);
        $this->assertFalse($entry['_deleted']);

        // Members edit entries and add new ones.
        $this->push($member, 'mealentries', [['assumedMasterState' => $entry, 'newDocumentState' => [...$entry, 'state' => 'done', 'version' => 2]]])
            ->assertExactJson([]);
        $this->createEntry($member, $plan, ['kind' => 'text', 'title' => 'Müesli']);
        $this->assertSame(2, $plan->entries()->count());

        // Unknown addresses get an account and an invitation.
        $this->actingAs($owner)->postJson("/meal-plans/{$plan->id}/members", ['email' => 'neu@example.com'])->assertNoContent();
        $this->assertNotNull(User::firstWhere('email', 'neu@example.com'));

        // Leaving: plan and entries arrive as deleted documents, offline pushes are ignored.
        $checkpoint = $this->pull($member, 'mealentries')->json('checkpoint');
        $this->travel(1)->seconds();
        $this->actingAs($member)->deleteJson("/meal-plans/{$plan->id}/members/{$member->email}")->assertNoContent();
        $this->assertTrue($this->planDoc($member, $plan)['_deleted']);
        $deleted = $this->pull($member, 'mealentries', $checkpoint)->json('documents');
        $this->assertCount(2, $deleted);
        $this->assertTrue(collect($deleted)->every(fn ($doc) => $doc['_deleted']));
        $this->push($member, 'mealentries', [['newDocumentState' => ['id' => (string) Str::uuid(), 'meal_plan_id' => $plan->id, 'title' => 'Hack']]])->assertOk();
        $this->assertSame(2, $plan->entries()->count());
        $this->assertFalse($this->entryDoc($owner, $entryId)['_deleted']);
    }

    public function test_a_member_deleting_the_plan_leaves_it_and_the_owner_deletes_it_for_all(): void
    {
        $owner = User::factory()->create();
        $member = User::factory()->create();
        $plan = $this->createPlan($owner);
        $entryId = $this->createEntry($owner, $plan);
        $plan->addMember($member);

        $doc = $this->planDoc($member, $plan);
        $this->push($member, 'mealplans', [['assumedMasterState' => $doc, 'newDocumentState' => [...$doc, '_deleted' => true, 'version' => 2]]])->assertExactJson([]);
        $this->assertNull(MealPlan::find($plan->id)->deleted_at);
        $this->assertTrue($this->planDoc($member, $plan)['_deleted']);

        $plan->addMember($member);
        $ownerDoc = $this->planDoc($owner, $plan);
        $this->push($owner, 'mealplans', [['assumedMasterState' => $ownerDoc, 'newDocumentState' => [...$ownerDoc, '_deleted' => true, 'version' => 2]]])->assertExactJson([]);
        $this->assertTrue($this->planDoc($member, $plan)['_deleted']);
        $this->assertTrue($this->entryDoc($member, $entryId)['_deleted']);
        $this->assertTrue($this->entryDoc($owner, $entryId)['_deleted']);
    }

    // ---- households

    public function test_household_members_get_the_plan_and_the_household_size(): void
    {
        [$owner, $member, $household, $plan, $entryId] = $this->sharedPlan();

        $doc = $this->planDoc($member, $plan);
        $this->assertFalse($doc['_deleted']);
        $this->assertSame([['id' => $household->uuid, 'name' => 'Familie Muster']], $doc['households']);
        $this->assertSame(2, $doc['household_size']);
        $this->assertFalse($this->entryDoc($member, $entryId)['_deleted']);

        // Several households: the largest counts; /me lists the member counts.
        $big = $this->household($owner, 'Grossfamilie');
        $big->addMember(User::factory()->create());
        $big->addMember(User::factory()->create());
        $this->actingAs($owner)->postJson("/meal-plans/{$plan->id}/households", ['household' => $big->uuid])->assertNoContent();
        $this->assertSame(3, $this->planDoc($owner, $plan)['household_size']);
        $this->assertSame(3, collect($this->actingAs($owner)->getJson('/me')->json('households'))->firstWhere('name', 'Grossfamilie')['members']);

        // Members cannot share; non members do not get it.
        $this->actingAs($member)->postJson("/meal-plans/{$plan->id}/households", ['household' => $household->uuid])->assertForbidden();
        $stranger = User::factory()->create();
        $this->assertNull($this->planDoc($stranger, $plan));
        $this->assertNull($this->entryDoc($stranger, $entryId));
    }

    public function test_members_joining_later_get_the_entries_and_removed_members_get_deletions(): void
    {
        [$owner, $member, $household, $plan, $entryId] = $this->sharedPlan();
        $later = User::factory()->create();
        $checkpoint = $this->pull($later, 'mealentries')->json('checkpoint');
        $this->travel(1)->seconds();

        $household->addMember($later);
        $this->assertFalse($this->planDoc($later, $plan)['_deleted']);
        $this->pull($later, 'mealentries', $checkpoint)->assertJsonCount(1, 'documents')->assertJsonPath('documents.0._deleted', false);

        $entry = $this->entryDoc($member, $entryId);
        $planCheckpoint = $this->pull($member, 'mealplans')->json('checkpoint');
        $entryCheckpoint = $this->pull($member, 'mealentries')->json('checkpoint');
        $this->travel(1)->seconds();
        $this->actingAs($owner)->delete(route('households.members.destroy', [$household, $member]))->assertRedirect();

        $this->pull($member, 'mealplans', $planCheckpoint)->assertJsonCount(1, 'documents')->assertJsonPath('documents.0._deleted', true);
        $this->pull($member, 'mealentries', $entryCheckpoint)->assertJsonCount(1, 'documents')
            ->assertJsonPath('documents.0.id', $entryId)->assertJsonPath('documents.0._deleted', true);
        // Offline pushes of the removed member are ignored.
        $this->push($member, 'mealentries', [['assumedMasterState' => $entry, 'newDocumentState' => [...$entry, 'title' => 'Hack', 'version' => 2]]])->assertOk();
        $this->assertSame('Kürbissuppe', MealEntry::find($entryId)->title);
        $this->assertFalse($this->entryDoc($owner, $entryId)['_deleted']);
        $this->assertSame(2, $this->planDoc($owner, $plan)['household_size']);
    }

    public function test_unsharing_deleting_the_household_and_removing_the_owner_end_the_access(): void
    {
        [$owner, $member, $household, $plan, $entryId] = $this->sharedPlan();
        $this->actingAs($owner)->deleteJson("/meal-plans/{$plan->id}/households/{$household->uuid}")->assertNoContent();
        $this->assertTrue($this->planDoc($member, $plan)['_deleted']);
        $this->assertTrue($this->entryDoc($member, $entryId)['_deleted']);

        $plan->shareWith($household);
        $this->assertFalse($this->entryDoc($member, $entryId)['_deleted']);
        $household->deleteWithShares();
        $this->assertTrue($this->planDoc($member, $plan)['_deleted']);
        $this->assertFalse($this->planDoc($owner, $plan)['_deleted']);
        $this->assertSame([], $this->planDoc($owner, $plan)['households']);

        // The owner leaving a household ends the sharing of their plans with it.
        $other = $this->household($member, 'WG');
        $other->addMember($owner);
        $plan->shareWith($other);
        $this->assertFalse($this->planDoc($member, $plan)['_deleted']);
        $other->removeMember($owner);
        $this->assertTrue($this->planDoc($member, $plan)['_deleted']);
        $this->assertSame(0, $plan->households()->count());
    }

    public function test_household_members_cannot_leave_but_keep_the_plan(): void
    {
        [, $member, , $plan] = $this->sharedPlan();
        $doc = $this->planDoc($member, $plan);
        $this->push($member, 'mealplans', [['assumedMasterState' => $doc, 'newDocumentState' => [...$doc, '_deleted' => true, 'version' => 2]]])
            ->assertJsonPath('0._deleted', false);
    }

    public function test_deleted_users_hand_their_plans_over(): void
    {
        [$owner, $member, , $plan, $entryId] = $this->sharedPlan();
        $alone = $this->createPlan($owner, 'Allein');

        app(UserDeletion::class)->delete($owner);

        $this->assertSame($member->id, $plan->fresh()->owner_id);
        $this->assertTrue($this->planDoc($member, $plan)['is_owner']);
        $this->assertFalse($this->entryDoc($member, $entryId)['_deleted']);
        // Plans nobody else has go with the user.
        $this->assertNull(MealPlan::withTrashed()->find($alone->id));
    }

    // ---- recipe links

    public function test_items_may_link_recipes_of_the_week_plan_and_members_read_them(): void
    {
        [$owner, $member, , $plan] = $this->sharedPlan();
        $recipe = PlannedRecipe::forceCreate(['user_id' => $owner->id, 'key' => 'idea-suppe', 'source' => 'ai', 'name' => 'Suppe', 'data' => ['ingredients' => [], 'instructions' => 'x']]);
        $this->actingAs($member)->getJson("/planned-recipes/{$recipe->id}")->assertNotFound();

        $entryId = $this->createEntry($owner, $plan, ['title' => 'Suppe', 'recipe' => ['source' => 'ai', 'key' => $recipe->id, 'suggestion_key' => 'idea-suppe']]);
        $this->actingAs($member)->getJson("/planned-recipes/{$recipe->id}")->assertOk()->assertJsonPath('recipe.shared', true);

        $list = new ShoppingList(['name' => 'Wocheneinkauf']);
        $list->owner()->associate($member)->save();
        $list->addMember($member);
        $itemId = (string) Str::uuid();
        $foreign = (string) Str::uuid();
        $this->push($member, 'items', [['newDocumentState' => ['id' => $itemId, 'shopping_list_id' => $list->id, 'name' => 'Kürbis',
            'recipes' => [['name' => 'Suppe', 'key' => $recipe->id], ['name' => 'Müesli', 'key' => $entryId], ['name' => 'Fremd', 'key' => $foreign]]]]])->assertExactJson([]);
        $this->assertSame([$recipe->id, $entryId, null], array_column(Item::find($itemId)->recipes, 'key'));
    }

    // ---- first plan and migration of the planned recipes

    public function test_the_first_plan_has_the_same_id_on_device_and_server(): void
    {
        $user = User::factory()->create();
        $firstId = $this->actingAs($user)->getJson('/me')->json('meal_plans.first_id');
        $this->assertTrue(Str::isUuid($firstId));

        $this->push($user, 'mealplans', [['newDocumentState' => ['id' => $firstId, 'name' => 'Wochenplan']]])->assertExactJson([]);
        $this->assertSame($firstId, MealPlan::firstFor($user)->id);

        // Deleted: the device uses a new id.
        $doc = $this->planDoc($user, MealPlan::find($firstId));
        $this->push($user, 'mealplans', [['assumedMasterState' => $doc, 'newDocumentState' => [...$doc, '_deleted' => true, 'version' => 2]]])->assertExactJson([]);
        $this->actingAs($user)->getJson('/me')->assertJsonPath('meal_plans.first_id', null);
    }

    public function test_planned_recipes_are_migrated_into_the_first_plan(): void
    {
        $user = User::factory()->create();
        $other = User::factory()->create();
        $planned = PlannedRecipe::forceCreate(['user_id' => $user->id, 'key' => 'recipe-12', 'source' => 'recipes', 'recipe_id' => 12, 'name' => 'Rösti', 'url' => 'https://rezepte.test/12',
            'servings' => 4, 'planned' => true, 'planned_at' => now(), 'data' => ['base_servings' => 4, 'ingredients' => [['name' => 'Kartoffeln', 'amount' => 1, 'unit' => 'kg']]]]);
        $used = PlannedRecipe::forceCreate(['user_id' => $user->id, 'key' => 'idea-x', 'source' => 'ai', 'name' => 'Curry', 'servings' => 2, 'planned' => false,
            'used_at' => '2026-12-01 20:00:00', 'data' => ['ingredients' => [], 'instructions' => 'Kochen.', 'reason' => 'Aktion']]);

        $this->artisan('meal-plans:migrate-planned', ['--dry-run' => true])->expectsOutputToContain('1 plans created, 1 saved, 1 done')->assertSuccessful();
        $this->assertSame(0, MealPlan::count());

        $this->artisan('meal-plans:migrate-planned')->assertSuccessful();
        $plan = MealPlan::sole();
        $this->assertSame([$user->id, 'Wochenplan', MealPlan::firstIdFor($user)], [$plan->owner_id, $plan->name, $plan->id]);
        $saved = MealEntry::where('recipe_key', $planned->id)->sole();
        $this->assertSame(['saved', null, 4, 'Rösti', 'recipe-12', 12, 4], [$saved->state, $saved->date, $saved->persons, $saved->title, $saved->recipe['suggestion_key'], $saved->recipe['recipe_id'], $saved->recipe['base_servings']]);
        $done = MealEntry::where('recipe_key', $used->id)->sole();
        $this->assertSame(['done', '2026-12-01', 'Kochen.', 'Aktion'], [$done->state, $done->date, $done->recipe['instructions'], $done->recipe['reason']]);
        $this->assertNotNull($done->list_added_at);
        $this->assertFalse($this->planDoc($user, $plan)['_deleted']);
        $this->assertCount(2, $this->pull($user, 'mealentries')->json('documents'));
        $this->assertNull($this->planDoc($other, $plan));

        // Idempotent; planned_recipes stays.
        $this->artisan('meal-plans:migrate-planned')->expectsOutputToContain('2 skipped')->assertSuccessful();
        $this->assertSame(2, MealEntry::count());
        $this->assertSame(2, PlannedRecipe::count());
    }

    public function test_the_migration_takes_the_newest_recipes_up_to_the_limit(): void
    {
        $user = User::factory()->create();
        foreach (range(1, PlannedRecipe::LIMIT + 3) as $index) {
            PlannedRecipe::forceCreate(['user_id' => $user->id, 'key' => "idea-$index", 'source' => 'ai', 'name' => "Idee $index", 'planned' => false, 'data' => [],
                'created_at' => now()->subMinutes(500 - $index), 'updated_at' => now()->subMinutes(500 - $index)]);
        }

        $this->artisan('meal-plans:migrate-planned', ['--user' => [$user->email]])->assertSuccessful();

        $this->assertSame(PlannedRecipe::LIMIT, MealEntry::count());
        $this->assertSame(0, MealEntry::where('title', 'Idee 1')->count());
        $this->assertSame(1, MealEntry::where('title', 'Idee '.(PlannedRecipe::LIMIT + 3))->count());
    }
}
