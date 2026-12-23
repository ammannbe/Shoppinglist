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
use Ramsey\Uuid\Uuid;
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

    /**
     * A deleted document without any content of the entry.
     *
     * @param  array<string, mixed>  $doc
     */
    private function assertTombstone(array $doc): void
    {
        $this->assertTrue($doc['_deleted']);
        $this->assertSame(['id', 'meal_plan_id', 'title', 'version', 'updated_at', '_deleted'], array_keys($doc));
        $this->assertSame('', $doc['title']);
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

    public function test_the_ingredients_of_a_snapshot_keep_their_amounts_and_units(): void
    {
        $user = User::factory()->create();
        $member = User::factory()->create();
        $plan = $this->createPlan($user);
        $plan->addMember($member);
        $ingredients = [
            ['name' => 'Kürbis', 'amount' => 500, 'unit' => 'g'],
            ['name' => 'Rahm', 'amount' => 1.5, 'unit' => 'dl'],
            ['name' => 'Salz', 'amount' => null, 'unit' => null],
        ];
        $entryId = $this->createEntry($user, $plan, ['recipe' => ['source' => 'ai', 'key' => null, 'servings' => 4, 'ingredients' => $ingredients]]);

        // The amounts and units of the plan sheet (AI ideas, typed dishes) reach the server and every member's device.
        $this->assertSame($ingredients, MealEntry::find($entryId)->recipe['ingredients']);
        $this->assertSame($ingredients, $this->entryDoc($user, $entryId)['recipe']['ingredients']);
        $this->assertSame($ingredients, $this->entryDoc($member, $entryId)['recipe']['ingredients']);

        // A later change of the entry (persons) keeps them too.
        $doc = $this->entryDoc($user, $entryId);
        $this->push($user, 'mealentries', [['assumedMasterState' => $doc, 'newDocumentState' => [...$doc, 'persons' => 2, 'version' => 2]]])
            ->assertExactJson([]);
        $this->assertSame($ingredients, $this->entryDoc($member, $entryId)['recipe']['ingredients']);

        // Invalid amounts and units are refused like the other fields.
        foreach ([['amount' => -1], ['amount' => 'viel'], ['unit' => str_repeat('g', 256)], ['unit' => ['g']]] as $invalid) {
            $this->push($user, 'mealentries', [['newDocumentState' => ['id' => (string) Str::uuid(), 'meal_plan_id' => $plan->id, 'title' => 'X',
                'recipe' => ['source' => 'ai', 'ingredients' => [['name' => 'Rüebli', ...$invalid]]]]]])
                ->assertUnprocessable();
        }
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

    public function test_deleted_entries_of_a_plan_the_server_never_got_do_not_block_the_sync(): void
    {
        $user = User::factory()->create();
        $plan = $this->createPlan($user);
        $orphan = (string) Str::uuid();
        $entryId = (string) Str::uuid();

        // Plan created and deleted offline (never pushed): its deleted entries are dropped, the batch goes through.
        $this->push($user, 'mealentries', [
            ['newDocumentState' => ['id' => (string) Str::uuid(), 'meal_plan_id' => $orphan, 'title' => 'X', '_deleted' => true]],
            ['newDocumentState' => ['id' => $entryId, 'meal_plan_id' => $plan->id, 'title' => 'Müesli', 'kind' => 'text']],
        ])->assertOk()->assertExactJson([]);
        $this->assertSame('Müesli', MealEntry::find($entryId)->title);
        $this->assertSame(1, MealEntry::withTrashed()->count());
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

        // Leaving: plan and entries arrive as deleted documents without content, offline pushes are ignored.
        $planCheckpoint = $this->pull($member, 'mealplans')->json('checkpoint');
        $checkpoint = $this->pull($member, 'mealentries')->json('checkpoint');
        $this->travel(1)->seconds();
        $this->actingAs($member)->deleteJson("/meal-plans/{$plan->id}/members/{$member->email}")->assertNoContent();
        $planDocs = $this->pull($member, 'mealplans', $planCheckpoint)->json('documents');
        $this->assertCount(1, $planDocs);
        $this->assertSame(['id', 'name', 'version', 'updated_at', '_deleted'], array_keys($planDocs[0]));
        $this->assertSame([$plan->id, '', true], [$planDocs[0]['id'], $planDocs[0]['name'], $planDocs[0]['_deleted']]);
        $deleted = $this->pull($member, 'mealentries', $checkpoint);
        $this->assertCount(2, $deleted->json('documents'));
        collect($deleted->json('documents'))->each(fn (array $doc) => $this->assertTombstone($doc));
        $this->assertStringNotContainsString('Kürbis', $deleted->getContent());
        $this->assertStringNotContainsString($owner->email, $deleted->getContent());
        $this->push($member, 'mealentries', [['newDocumentState' => ['id' => (string) Str::uuid(), 'meal_plan_id' => $plan->id, 'title' => 'Hack']]])->assertOk();
        $this->assertSame(2, $plan->entries()->count());
        $this->assertFalse($this->entryDoc($owner, $entryId)['_deleted']);

        // Later changes of the plan and its entries never reach the former member, not even as deletions.
        $planCheckpoint = $this->pull($member, 'mealplans', $planCheckpoint)->json('checkpoint');
        $checkpoint = $deleted->json('checkpoint');
        $this->travel(1)->minutes();
        $ownerDoc = $this->planDoc($owner, $plan);
        $this->push($owner, 'mealplans', [['assumedMasterState' => $ownerDoc, 'newDocumentState' => [...$ownerDoc, 'name' => 'Geheim', 'version' => 2]]])->assertExactJson([]);
        $later = $this->createEntry($owner, $plan, ['title' => 'Geheimrezept']);
        $ownerEntry = $this->entryDoc($owner, $entryId);
        $this->push($owner, 'mealentries', [['assumedMasterState' => $ownerEntry, 'newDocumentState' => [...$ownerEntry, 'title' => 'Neu', 'version' => 3]]])->assertExactJson([]);
        $this->pull($member, 'mealplans', $planCheckpoint)->assertJsonCount(0, 'documents');
        $this->pull($member, 'mealentries', $checkpoint)->assertJsonCount(0, 'documents');
        $this->assertNull($this->entryDoc($member, $later));
        $this->assertStringNotContainsString('Geheim', $this->pull($member, 'mealentries')->getContent());
        $this->assertStringNotContainsString('Geheim', $this->pull($member, 'mealplans')->getContent());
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

        $removedPlan = $this->pull($member, 'mealplans', $planCheckpoint)->assertJsonCount(1, 'documents')->assertJsonPath('documents.0._deleted', true)
            ->assertJsonPath('documents.0.name', '')->assertJsonMissingPath('documents.0.households');
        $removed = $this->pull($member, 'mealentries', $entryCheckpoint)->assertJsonCount(1, 'documents')->assertJsonPath('documents.0.id', $entryId);
        $this->assertTombstone($removed->json('documents.0'));
        // Offline pushes of the removed member are ignored.
        $this->push($member, 'mealentries', [['assumedMasterState' => $entry, 'newDocumentState' => [...$entry, 'title' => 'Hack', 'version' => 2]]])->assertOk();
        $this->assertSame('Kürbissuppe', MealEntry::find($entryId)->title);
        $this->assertFalse($this->entryDoc($owner, $entryId)['_deleted']);
        $this->assertSame(2, $this->planDoc($owner, $plan)['household_size']);

        // Entries created or changed after the removal do not reach the former member.
        $this->travel(1)->minutes();
        $this->createEntry($owner, $plan, ['title' => 'Geheimrezept']);
        $this->actingAs($owner)->postJson("/meal-plans/{$plan->id}/members", ['email' => 'gast@example.com'])->assertNoContent();
        $this->pull($member, 'mealentries', $removed->json('checkpoint'))->assertJsonCount(0, 'documents');
        $this->pull($member, 'mealplans', $removedPlan->json('checkpoint'))->assertJsonCount(0, 'documents');
        $this->assertStringNotContainsString('Geheimrezept', $this->pull($member, 'mealentries')->getContent());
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
        // A real saved recipe of someone the member shares nothing with.
        $stranger = User::factory()->create();
        $foreign = PlannedRecipe::forceCreate(['user_id' => $stranger->id, 'key' => 'idea-geheim', 'source' => 'ai', 'name' => 'Geheim', 'data' => ['ingredients' => [], 'instructions' => 'geheim']]);
        $this->push($member, 'items', [['newDocumentState' => ['id' => $itemId, 'shopping_list_id' => $list->id, 'name' => 'Kürbis',
            'recipes' => [['name' => 'Suppe', 'key' => $recipe->id], ['name' => 'Müesli', 'key' => $entryId], ['name' => 'Fremd', 'key' => $foreign->id]]]]])->assertExactJson([]);
        $this->assertSame([$recipe->id, $entryId, null], array_column(Item::find($itemId)->recipes, 'key'));
        $this->actingAs($member)->getJson("/planned-recipes/{$foreign->id}")->assertNotFound();
    }

    public function test_entries_cannot_link_foreign_saved_recipes(): void
    {
        $user = User::factory()->create();
        $stranger = User::factory()->create();
        $plan = $this->createPlan($user);
        $foreign = PlannedRecipe::forceCreate(['user_id' => $stranger->id, 'key' => 'idea-geheim', 'source' => 'ai', 'name' => 'Geheim', 'data' => ['ingredients' => [], 'instructions' => 'geheim']]);
        $own = PlannedRecipe::forceCreate(['user_id' => $user->id, 'key' => 'idea-suppe', 'source' => 'ai', 'name' => 'Suppe', 'data' => ['ingredients' => [], 'instructions' => 'x']]);

        // A new entry with someone else's saved recipe: the key is dropped, the recipe stays unreadable.
        $entryId = $this->createEntry($user, $plan, ['title' => 'Geheim', 'recipe' => ['source' => 'ai', 'key' => $foreign->id, 'suggestion_key' => 'idea-geheim']]);
        $this->assertNull(MealEntry::find($entryId)->recipe['key']);
        $this->assertNull(MealEntry::find($entryId)->recipe_key);
        $this->actingAs($user)->getJson("/planned-recipes/{$foreign->id}")->assertNotFound();

        // Nor by changing an entry, and list items do not get it through the entry.
        $ownEntry = $this->createEntry($user, $plan, ['title' => 'Suppe', 'recipe' => ['source' => 'ai', 'key' => $own->id]]);
        $this->assertSame($own->id, MealEntry::find($ownEntry)->recipe_key);
        $doc = $this->entryDoc($user, $ownEntry);
        $this->push($user, 'mealentries', [['assumedMasterState' => $doc, 'newDocumentState' => [...$doc, 'recipe' => [...$doc['recipe'], 'key' => $foreign->id], 'version' => 2]]])
            ->assertExactJson([]);
        $this->assertNull(MealEntry::find($ownEntry)->recipe_key);
        $this->actingAs($user)->getJson("/planned-recipes/{$foreign->id}")->assertNotFound();
        $list = new ShoppingList(['name' => 'Einkauf']);
        $list->owner()->associate($user)->save();
        $list->addMember($user);
        $itemId = (string) Str::uuid();
        $this->push($user, 'items', [['newDocumentState' => ['id' => $itemId, 'shopping_list_id' => $list->id, 'name' => 'X', 'recipes' => [['name' => 'Geheim', 'key' => $foreign->id]]]]])
            ->assertExactJson([]);
        $this->assertNull(Item::find($itemId)->recipes[0]['key']);

        // The key an entry has stays, also another member's saved recipe the user can read already.
        $kept = $this->createEntry($user, $plan, ['title' => 'Suppe', 'recipe' => ['source' => 'ai', 'key' => $own->id]]);
        $keptDoc = $this->entryDoc($user, $kept);
        $this->push($user, 'mealentries', [['assumedMasterState' => $keptDoc, 'newDocumentState' => [...$keptDoc, 'persons' => 4, 'version' => 2]]])->assertExactJson([]);
        $this->assertSame($own->id, MealEntry::find($kept)->recipe_key);
        $plan->addMember($stranger);
        $shared = $this->createEntry($stranger, $plan, ['title' => 'Suppe', 'recipe' => ['source' => 'ai', 'key' => $own->id]]);
        $this->assertSame($own->id, MealEntry::find($shared)->recipe_key);
    }

    // ---- first plan and migration of the planned recipes

    public function test_the_first_plan_has_the_same_id_on_device_and_server(): void
    {
        $user = User::factory()->create();
        $firstId = $this->actingAs($user)->getJson('/me')->json('meal_plans.first_id');
        $this->assertTrue(Str::isUuid($firstId));

        $this->push($user, 'mealplans', [['newDocumentState' => ['id' => $firstId, 'name' => 'Wochenplan']]])->assertExactJson([]);
        $this->assertSame($firstId, MealPlan::ownFirstFor($user)->id);

        // Not guessable: an HMAC of the user id with APP_KEY (UUID v8), not derivable without the key.
        $this->assertSame('8', $firstId[14]);
        $this->assertNotSame(Uuid::uuid5('6f1d3c52-8a4e-4b7e-9a51-2f0c7d9e4b13', 'meal-plan:'.$user->id)->toString(), $firstId);
        $other = User::factory()->create();
        $this->assertNotSame($firstId, MealPlan::derivedFirstId($other));
        $key = config('app.key');
        config(['app.key' => 'base64:'.base64_encode(str_repeat('k', 32))]);
        $this->assertNotSame($firstId, MealPlan::derivedFirstId($user));
        config(['app.key' => $key]);

        // Deleted: the device uses a new id.
        $doc = $this->planDoc($user, MealPlan::find($firstId));
        $this->push($user, 'mealplans', [['assumedMasterState' => $doc, 'newDocumentState' => [...$doc, '_deleted' => true, 'version' => 2]]])->assertExactJson([]);
        $this->actingAs($user)->getJson('/me')->assertJsonPath('meal_plans.first_id', null);
    }

    public function test_nobody_creates_a_plan_with_another_users_first_plan_id(): void
    {
        $victim = User::factory()->create();
        $attacker = User::factory()->create();
        $victimId = MealPlan::derivedFirstId($victim);

        $this->push($attacker, 'mealplans', [['newDocumentState' => ['id' => $victimId, 'name' => 'Falle', 'version' => 1]]])
            ->assertOk()->assertJsonPath('0.id', $victimId)->assertJsonPath('0._deleted', true);
        $this->assertNull(MealPlan::withTrashed()->find($victimId));

        // The victim's own device still creates its first plan with it.
        $this->push($victim, 'mealplans', [['newDocumentState' => ['id' => $victimId, 'name' => 'Wochenplan']]])->assertExactJson([]);
        $this->assertSame($victim->id, MealPlan::find($victimId)->owner_id);
        $this->assertNull($this->planDoc($attacker, MealPlan::find($victimId)));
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
        $this->assertSame([$user->id, MealPlan::DEFAULT_NAME, MealPlan::firstIdFor($user)], [$plan->owner_id, $plan->name, $plan->id]);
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

        // An entry the user removed does not come back.
        $doc = $this->entryDoc($user, $saved->id);
        $this->push($user, 'mealentries', [['assumedMasterState' => $doc, 'newDocumentState' => [...$doc, '_deleted' => true, 'version' => 2]]])->assertExactJson([]);
        $this->artisan('meal-plans:migrate-planned')->expectsOutputToContain('2 skipped')->assertSuccessful();
        $this->assertSame(1, MealEntry::count());
    }

    public function test_the_migration_only_uses_a_plan_the_user_owns(): void
    {
        $user = User::factory()->create();
        PlannedRecipe::forceCreate(['user_id' => $user->id, 'key' => 'idea-privat', 'source' => 'ai', 'name' => 'Privat', 'planned' => true, 'data' => ['instructions' => 'geheim']]);
        $this->artisan('meal-plans:migrate-planned')->assertSuccessful();
        $first = MealPlan::sole();
        $this->assertSame(1, $first->entries()->count());

        // The user deletes the first plan and uses a household's plan: a second run puts nothing anywhere.
        $doc = $this->planDoc($user, $first);
        $this->push($user, 'mealplans', [['assumedMasterState' => $doc, 'newDocumentState' => [...$doc, '_deleted' => true, 'version' => 2]]])->assertExactJson([]);
        $owner = User::factory()->create();
        $household = $this->household($owner);
        $household->addMember($user);
        $shared = $this->createPlan($owner, 'Familie');
        $shared->shareWith($household);
        PlannedRecipe::forceCreate(['user_id' => $user->id, 'key' => 'idea-neu', 'source' => 'ai', 'name' => 'Neu', 'planned' => true, 'data' => []]);

        $this->artisan('meal-plans:migrate-planned')->expectsOutputToContain('1 users skipped')->assertSuccessful();
        $this->assertSame(0, $shared->entries()->count());
        $this->assertSame(1, MealPlan::withTrashed()->where('owner_id', $user->id)->count());
        $this->assertSame(1, MealEntry::withTrashed()->count());
        $this->assertSame(0, MealEntry::where('title', 'Neu')->count());

        // A user who only has shared plans and never had an own one gets an own plan.
        $member = User::factory()->create();
        $household->addMember($member);
        PlannedRecipe::forceCreate(['user_id' => $member->id, 'key' => 'idea-m', 'source' => 'ai', 'name' => 'Mitglied', 'planned' => true, 'data' => []]);
        $this->artisan('meal-plans:migrate-planned', ['--user' => [$member->email]])->assertSuccessful();
        $this->assertSame(0, $shared->entries()->count());
        $this->assertSame(1, MealPlan::where('owner_id', $member->id)->sole()->entries()->count());
    }

    // ---- clients from before the week plan

    public function test_recipes_planned_by_old_clients_reach_the_week_plan(): void
    {
        $user = User::factory()->create();
        $recipe = ['source' => 'ai', 'key' => 'idea-0190a0b0-0000-7000-8000-000000000001', 'name' => 'Curry', 'servings' => 3, 'instructions' => '1. Kochen.',
            'ingredients' => [['name' => 'Reis', 'amount' => 200, 'unit' => 'g']]];

        $saved = $this->actingAs($user)->postJson('/planned-recipes', $recipe)->assertCreated()->json('recipe');
        $plan = MealPlan::where('owner_id', $user->id)->sole();
        $this->assertSame(MealPlan::firstIdFor($user), $plan->id);
        $entry = MealEntry::where('recipe_key', $saved['id'])->sole();
        $this->assertSame(['saved', 3, 'Curry', 'idea-0190a0b0-0000-7000-8000-000000000001', '1. Kochen.'], [
            $entry->state, $entry->persons, $entry->title, $entry->recipe['suggestion_key'], $entry->recipe['instructions'],
        ]);
        $this->assertSame($user->id, $entry->creator_id);
        // The devices get plan and entry with the normal pull.
        $this->assertFalse($this->planDoc($user, $plan)['_deleted']);
        $this->assertSame('Curry', $this->entryDoc($user, $entry->id)['title']);

        // Planned again while it is open: no second entry.
        $this->actingAs($user)->postJson('/planned-recipes', $recipe)->assertOk();
        $this->actingAs($user)->postJson("/planned-recipes/{$saved['id']}/plan", [])->assertOk();
        $this->assertSame(1, MealEntry::where('recipe_key', $saved['id'])->count());

        // Done: «Plan again» of an old client bookmarks a new entry, the new Menüplan tab bookmarks it itself.
        $entry->update(['state' => 'done', 'date' => '2026-12-01']);
        $this->actingAs($user)->postJson("/planned-recipes/{$saved['id']}/plan", ['meal_entry' => false])->assertOk();
        $this->assertSame(1, MealEntry::where('recipe_key', $saved['id'])->count());
        $this->actingAs($user)->postJson("/planned-recipes/{$saved['id']}/plan", [])->assertOk();
        $this->assertSame(1, MealEntry::where('recipe_key', $saved['id'])->where('state', 'saved')->count());
        $this->assertSame(2, MealEntry::where('recipe_key', $saved['id'])->count());
    }

    // ---- snapshot size

    public function test_the_snapshot_size_is_measured_like_on_the_device(): void
    {
        $user = User::factory()->create();
        $plan = $this->createPlan($user);

        // 12 000 umlauts are 24 000 bytes (escaped as \u00fc they would be 72 000): kept.
        $kept = $this->createEntry($user, $plan, ['recipe' => ['source' => 'ai', 'url' => 'https://rezepte.test/a/b', 'instructions' => str_repeat('ü', 12_000)]]);
        $this->assertSame(str_repeat('ü', 12_000), MealEntry::find($kept)->recipe['instructions']);
        $this->assertSame(24_000 + strlen('{"source":"ai","url":"https://rezepte.test/a/b","instructions":""}'), MealEntry::bytes(MealEntry::find($kept)->recipe));

        // 17 000 umlauts are 34 000 bytes: over the limit, the preparation goes.
        $capped = $this->createEntry($user, $plan, ['recipe' => ['source' => 'ai', 'instructions' => str_repeat('ü', 17_000), 'ingredients' => [['name' => 'Rüebli']]]]);
        $this->assertArrayNotHasKey('instructions', MealEntry::find($capped)->recipe);
        $this->assertSame([['name' => 'Rüebli']], MealEntry::find($capped)->recipe['ingredients']);
    }

    // ---- rate limits

    public function test_sharing_is_rate_limited(): void
    {
        Notification::fake();
        $owner = User::factory()->create();
        $plan = $this->createPlan($owner);
        $list = new ShoppingList(['name' => 'Einkauf']);
        $list->owner()->associate($owner)->save();
        $list->addMember($owner);

        foreach (range(1, 15) as $index) {
            $this->actingAs($owner)->postJson("/meal-plans/{$plan->id}/members", ['email' => "gast{$index}@example.com"])->assertNoContent();
            $this->actingAs($owner)->postJson("/lists/{$list->id}/members", ['email' => "gast{$index}@example.com"])->assertNoContent();
        }
        $this->actingAs($owner)->postJson("/meal-plans/{$plan->id}/members", ['email' => 'zuviel@example.com'])->assertTooManyRequests();
        $this->actingAs($owner)->postJson("/lists/{$list->id}/members", ['email' => 'zuviel@example.com'])->assertTooManyRequests();
        $this->actingAs($owner)->deleteJson("/meal-plans/{$plan->id}/households/".Str::uuid())->assertTooManyRequests();
        $this->assertNull(User::firstWhere('email', 'zuviel@example.com'));

        // Other requests are not affected.
        $this->pull($owner, 'mealplans')->assertOk();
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
