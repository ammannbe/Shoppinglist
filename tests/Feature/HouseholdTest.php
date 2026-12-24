<?php

namespace Tests\Feature;

use App\Households\AccountManagerLabel;
use App\Models\Household;
use App\Models\HouseholdInvitation;
use App\Models\PlannedRecipe;
use App\Models\ShoppingList;
use App\Models\User;
use App\Notifications\HouseholdInvited;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

class HouseholdTest extends TestCase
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

    private function createList(User $user, string $name = 'Wocheneinkauf'): ShoppingList
    {
        $id = (string) Str::uuid();
        $this->push($user, 'lists', [['newDocumentState' => ['id' => $id, 'name' => $name]]])
            ->assertOk()->assertExactJson([]);

        return ShoppingList::find($id);
    }

    private function createItem(User $user, ShoppingList $list, string $name = 'Milch'): string
    {
        $id = (string) Str::uuid();
        $this->push($user, 'items', [['newDocumentState' => ['id' => $id, 'shopping_list_id' => $list->id, 'name' => $name]]])
            ->assertOk()->assertExactJson([]);

        return $id;
    }

    private function household(User $admin, string $name = 'Familie Muster'): Household
    {
        $household = new Household(['name' => $name]);
        $household->creator()->associate($admin)->save();
        $household->addMember($admin, 'admin');

        return $household;
    }

    /**
     * Owner with a list shared with a household that has one more member.
     *
     * @return array{0: User, 1: User, 2: Household, 3: ShoppingList}
     */
    private function sharedList(): array
    {
        $owner = User::factory()->create();
        $member = User::factory()->create();
        $household = $this->household($owner);
        $household->addMember($member);
        $list = $this->createList($owner);
        $this->actingAs($owner)->postJson("/lists/{$list->id}/households", ['household' => $household->uuid])->assertNoContent();

        return [$owner, $member, $household, $list];
    }

    private function listDocument(User $user, ShoppingList $list): ?array
    {
        return collect($this->pull($user, 'lists')->json('documents'))->firstWhere('id', $list->id);
    }

    // ---- access through the household

    public function test_household_members_get_shared_lists_with_existing_items(): void
    {
        $owner = User::factory()->create();
        $member = User::factory()->create();
        $household = $this->household($owner);
        $household->addMember($member);
        $list = $this->createList($owner);
        $this->createItem($owner, $list);

        // The member already synced before the list was shared.
        $checkpoint = $this->pull($member, 'items')->json('checkpoint');
        $this->travel(1)->seconds();
        $this->actingAs($owner)->postJson("/lists/{$list->id}/households", ['household' => $household->uuid])->assertNoContent();

        $doc = $this->listDocument($member, $list);
        $this->assertFalse($doc['_deleted']);
        $this->assertFalse($doc['is_owner']);
        $this->assertSame([['id' => $household->uuid, 'name' => 'Familie Muster']], $doc['households']);
        $this->pull($member, 'items', $checkpoint)->assertJsonCount(1, 'documents');

        // Members edit the list like members shared by email.
        $this->createItem($member, $list, 'Brot');
        $this->assertSame(2, $list->items()->count());

        $ownerDoc = $this->listDocument($owner, $list);
        $this->assertSame([], $ownerDoc['members']);
        $this->assertSame('Familie Muster', $ownerDoc['households'][0]['name']);
    }

    public function test_items_moved_into_the_pantry_by_a_member_leave_the_list_on_every_device(): void
    {
        [$owner, $member, , $list] = $this->sharedList();
        $milk = $this->createItem($owner, $list);
        $bread = $this->createItem($owner, $list, 'Brot');
        $docs = collect($this->pull($member, 'items')->json('documents'))->keyBy('id');
        $checkpoint = $this->pull($owner, 'items')->json('checkpoint');
        $this->travel(1)->seconds();

        // The owner changes the bread meanwhile, the member's device does not know yet.
        $ownerBread = collect($this->pull($owner, 'items')->json('documents'))->firstWhere('id', $bread);
        $this->push($owner, 'items', [[
            'assumedMasterState' => $ownerBread,
            'newDocumentState' => [...$ownerBread, 'amount' => 2, 'version' => $ownerBread['version'] + 1],
        ]])->assertOk()->assertExactJson([]);

        // «In den Vorrat» on the member's device removes both ticked items from the list (checkoff-move.js).
        $removed = fn (array $doc) => [
            'assumedMasterState' => $doc,
            'newDocumentState' => [...$doc, 'done' => true, '_deleted' => true, 'version' => $doc['version'] + 1],
        ];
        $this->push($member, 'items', [$removed($docs[$milk]), $removed($docs[$bread])])
            ->assertOk()
            ->assertJsonCount(1)
            // The stale removal is a conflict: the server's bread comes back, nothing is lost.
            ->assertJsonPath('0.id', $bread)
            ->assertJsonPath('0.amount', 2)
            ->assertJsonPath('0._deleted', false);

        $this->assertSoftDeleted('items', ['id' => $milk]);
        $this->assertNotSoftDeleted('items', ['id' => $bread]);
        // The owner's device gets the deletion with the next pull, like any deletion.
        $pulled = collect($this->pull($owner, 'items', $checkpoint)->json('documents'))->keyBy('id');
        $this->assertTrue($pulled[$milk]['_deleted']);
        $this->assertFalse($pulled[$bread]['_deleted']);
    }

    public function test_non_members_do_not_get_household_lists(): void
    {
        [, , , $list] = $this->sharedList();
        $stranger = User::factory()->create();
        $this->household($stranger, 'Andere');

        $this->assertNull($this->listDocument($stranger, $list));
        $this->pull($stranger, 'items')->assertJsonCount(0, 'documents');
        $this->push($stranger, 'items', [['newDocumentState' => ['id' => (string) Str::uuid(), 'shopping_list_id' => $list->id, 'name' => 'Hack']]])
            ->assertOk();
        $this->assertSame(0, $list->items()->count());
    }

    public function test_members_joining_later_get_the_shared_lists(): void
    {
        [$owner, , $household, $list] = $this->sharedList();
        $this->createItem($owner, $list);
        $later = User::factory()->create();
        $checkpoint = $this->pull($later, 'items')->json('checkpoint');
        $this->travel(1)->seconds();

        $household->addMember($later);

        $this->assertFalse($this->listDocument($later, $list)['_deleted']);
        $this->pull($later, 'items', $checkpoint)->assertJsonCount(1, 'documents');
    }

    public function test_removed_members_lose_the_lists_on_the_next_sync_and_cannot_push(): void
    {
        [$owner, $member, $household, $list] = $this->sharedList();
        $itemId = $this->createItem($owner, $list);
        $listDoc = $this->listDocument($member, $list);
        $itemDoc = $this->pull($member, 'items')->json('documents.0');
        $listCheckpoint = $this->pull($member, 'lists')->json('checkpoint');
        $this->travel(1)->seconds();

        $this->actingAs($owner)->delete(route('households.members.destroy', [$household, $member]))->assertRedirect();

        // The list arrives as deleted document, its items are not pulled anymore.
        $this->pull($member, 'lists', $listCheckpoint)
            ->assertJsonCount(1, 'documents')
            ->assertJsonPath('documents.0.id', $list->id)
            ->assertJsonPath('documents.0._deleted', true);
        $this->pull($member, 'items')->assertJsonCount(0, 'documents');

        // Pushes of the removed member (made offline) are ignored.
        $this->push($member, 'items', [['assumedMasterState' => $itemDoc, 'newDocumentState' => [...$itemDoc, 'name' => 'Hack', 'version' => 2]]])->assertOk();
        $this->push($member, 'items', [['newDocumentState' => ['id' => (string) Str::uuid(), 'shopping_list_id' => $list->id, 'name' => 'Neu']]])->assertOk();
        $this->push($member, 'lists', [['assumedMasterState' => $listDoc, 'newDocumentState' => [...$listDoc, 'name' => 'Meins', 'version' => 2]]])->assertOk();

        $this->assertSame('Milch', $list->items()->find($itemId)->name);
        $this->assertSame(1, $list->items()->count());
        $this->assertSame('Wocheneinkauf', $list->fresh()->name);
        // The owner keeps the list.
        $this->assertFalse($this->listDocument($owner, $list)['_deleted']);
    }

    public function test_members_leaving_lose_the_lists(): void
    {
        [, $member, $household, $list] = $this->sharedList();

        $this->actingAs($member)->delete(route('households.members.destroy', [$household, $member]))
            ->assertRedirect(route('households.index'));

        $this->assertFalse($household->hasMember($member));
        $this->assertTrue($this->listDocument($member, $list)['_deleted']);
    }

    public function test_removed_members_lose_access_only_through_the_household(): void
    {
        [$owner, $member, $household, $list] = $this->sharedList();
        // Also shared by email.
        $list->addMember($member);

        $household->removeMember($member);
        $this->assertFalse($this->listDocument($member, $list)['_deleted']);
        $this->assertTrue($member->accessibleListIds()->whereKey($list->id)->exists());

        // The other way round: removed by email, access through the household stays.
        $household->addMember($member);
        $this->actingAs($owner)->deleteJson("/lists/{$list->id}/members/{$member->email}")->assertNoContent();
        $this->assertFalse($list->hasMember($member));
        $this->assertFalse($this->listDocument($member, $list)['_deleted']);
        $this->assertSame([], $this->listDocument($owner, $list)['members']);
    }

    public function test_household_members_cannot_leave_a_list_but_keep_it(): void
    {
        [, $member, , $list] = $this->sharedList();
        $doc = $this->listDocument($member, $list);

        $this->push($member, 'lists', [['assumedMasterState' => $doc, 'newDocumentState' => [...$doc, '_deleted' => true, 'version' => 2]]])
            ->assertOk()
            ->assertJsonPath('0.id', $list->id)
            ->assertJsonPath('0._deleted', false);

        $this->assertFalse($this->listDocument($member, $list)['_deleted']);
    }

    public function test_unsharing_removes_the_access(): void
    {
        [$owner, $member, $household, $list] = $this->sharedList();

        $this->actingAs($member)->deleteJson("/lists/{$list->id}/households/{$household->uuid}")->assertForbidden();
        $this->actingAs($owner)->deleteJson("/lists/{$list->id}/households/{$household->uuid}")->assertNoContent();

        $this->assertTrue($this->listDocument($member, $list)['_deleted']);
        $this->assertSame([], $this->listDocument($owner, $list)['households']);
    }

    public function test_deleting_the_household_removes_only_the_access(): void
    {
        [$owner, $member, $household, $list] = $this->sharedList();
        $this->createItem($member, $list);

        $this->actingAs($member)->delete(route('households.destroy', $household))->assertForbidden();
        $this->actingAs($owner)->delete(route('households.destroy', $household))->assertRedirect(route('households.index'));

        $this->assertModelMissing($household);
        $this->assertTrue($this->listDocument($member, $list)['_deleted']);
        $this->pull($member, 'items')->assertJsonCount(0, 'documents');
        $this->assertFalse($this->listDocument($owner, $list)['_deleted']);
        $this->pull($owner, 'items')->assertJsonCount(1, 'documents');
    }

    public function test_removing_the_owner_ends_the_sharing_of_their_lists(): void
    {
        [$owner, $member, $household, $list] = $this->sharedList();
        // The member is the second admin, so the owner may leave.
        $household->changeRole($member, 'admin');

        $this->actingAs($owner)->delete(route('households.members.destroy', [$household, $owner]))->assertRedirect();

        $this->assertSame(0, $household->shoppingLists()->count());
        $this->assertTrue($this->listDocument($member, $list)['_deleted']);
        $this->assertFalse($this->listDocument($owner, $list)['_deleted']);
    }

    public function test_only_owners_share_lists_with_their_households(): void
    {
        [$owner, $member, $household, $list] = $this->sharedList();
        $other = User::factory()->create();
        $foreign = $this->household($other, 'Fremd');

        $this->actingAs($member)->postJson("/lists/{$list->id}/households", ['household' => $household->uuid])->assertForbidden();
        // Only households the owner belongs to.
        $this->actingAs($owner)->postJson("/lists/{$list->id}/households", ['household' => $foreign->uuid])->assertForbidden();
        $this->assertNull($this->listDocument($other, $list));
    }

    public function test_me_lists_the_households(): void
    {
        [, $member, $household] = $this->sharedList();

        $this->actingAs($member)->getJson('/me')->assertJsonPath('households', [['id' => $household->uuid, 'name' => 'Familie Muster', 'members' => 2]]);
    }

    public function test_household_members_see_recipes_linked_in_household_lists(): void
    {
        [$owner, $member, $household, $list] = $this->sharedList();
        $lasagne = PlannedRecipe::forceCreate(['user_id' => $owner->id, 'key' => 'idea-'.Str::uuid(), 'source' => 'ai', 'name' => 'Lasagne', 'data' => ['ingredients' => []]]);
        $link = ['recipes' => [['name' => 'Lasagne', 'url' => null, 'key' => $lasagne->id]]];
        $this->push($owner, 'items', [['newDocumentState' => ['id' => (string) Str::uuid(), 'shopping_list_id' => $list->id, 'name' => 'Hackfleisch', ...$link]]])
            ->assertExactJson([]);

        $this->actingAs($member)->getJson("/planned-recipes/{$lasagne->id}")->assertOk()->assertJsonPath('recipe.shared', true);
        // Members may copy the link into an own list (moving an item).
        $ownList = $this->createList($member, 'Eigene');
        $this->push($member, 'items', [['newDocumentState' => ['id' => (string) Str::uuid(), 'shopping_list_id' => $ownList->id, 'name' => 'Hackfleisch', ...$link]]])
            ->assertExactJson([]);
        $this->assertSame($lasagne->id, $ownList->items()->first()->recipes[0]['key']);

        // Removed from the household: no access through the household list anymore, a link pushed afterwards is dropped.
        $this->actingAs($owner)->delete(route('households.members.destroy', [$household, $member]))->assertRedirect();
        $ownList->items()->forceDelete();
        $this->actingAs($member)->getJson("/planned-recipes/{$lasagne->id}")->assertNotFound();
        $this->push($member, 'items', [['newDocumentState' => ['id' => (string) Str::uuid(), 'shopping_list_id' => $ownList->id, 'name' => 'Hackfleisch', ...$link]]])
            ->assertExactJson([]);
        $this->assertNull($ownList->items()->first()->recipes[0]['key']);
    }

    // ---- management

    public function test_users_create_households_and_become_admin(): void
    {
        $user = User::factory()->create();

        $response = $this->actingAs($user)->post(route('households.store'), ['name' => 'WG Bern']);

        $household = Household::firstWhere('name', 'WG Bern');
        $response->assertRedirect(route('households.index').'#household-'.$household->uuid);
        $this->assertTrue($household->isAdmin($user));
        $this->assertTrue($household->creator->is($user));
        // All households with their details on one page, the new one opened.
        $this->actingAs($user)->get(route('households.index'))->assertOk()->assertSee('WG Bern')->assertSee($user->email)
            ->assertSee('id="household-'.$household->uuid.'"', false)
            ->assertSee(route('households.invitations.store', $household));
    }

    public function test_the_former_detail_page_opens_the_household_on_the_households_page(): void
    {
        [$owner, , $household, $list] = $this->sharedList();
        $other = $this->household($owner, 'Zweiter Haushalt');
        $opened = fn (Household $household) => '/<details id="household-'.$household->uuid.'"[^>]*\sopen(="open")?>/';

        $this->actingAs($owner)->get(route('households.show', $household))
            ->assertRedirect(route('households.index').'#household-'.$household->uuid)
            ->assertSessionHas('household', $household->uuid);
        $page = $this->get(route('households.index'))->assertOk()->assertSee($list->name)->getContent();
        $this->assertMatchesRegularExpression($opened($household), $page);
        $this->assertDoesNotMatchRegularExpression($opened($other), $page);

        // Actions and failed forms come back to the household.
        $this->patch(route('households.update', $household), ['name' => 'Neu'])
            ->assertRedirect(route('households.index').'#household-'.$household->uuid);
        $this->from(route('households.index'))->post(route('households.invitations.store', $other), ['_household' => $other->uuid, 'email' => 'no-email', 'role' => 'member'])
            ->assertRedirect(route('households.index'))->assertSessionHasErrors('email');
        $this->assertMatchesRegularExpression($opened($other), $this->get(route('households.index'))->getContent());
    }

    public function test_only_members_see_a_household(): void
    {
        [, , $household] = $this->sharedList();

        $this->actingAs(User::factory()->create())->get(route('households.show', $household))->assertForbidden();
        $this->actingAs(User::factory()->create())->get(route('households.index'))->assertOk()->assertDontSee($household->name);
    }

    public function test_members_cannot_manage_the_household(): void
    {
        [$owner, $member, $household] = $this->sharedList();
        $this->actingAs($member);

        $this->patch(route('households.update', $household), ['name' => 'Neu'])->assertForbidden();
        $this->post(route('households.invitations.store', $household), ['email' => 'x@example.com', 'role' => 'member'])->assertForbidden();
        $this->patch(route('households.members.update', [$household, $owner]), ['role' => 'member'])->assertForbidden();
        $this->delete(route('households.members.destroy', [$household, $owner]))->assertForbidden();
        $this->get(route('households.index'))->assertOk()->assertSee($household->name)->assertDontSee(__('Delete household'));
    }

    public function test_admins_rename_and_change_roles(): void
    {
        [$owner, $member, $household, $list] = $this->sharedList();
        $checkpoint = $this->pull($member, 'lists')->json('checkpoint');
        $this->travel(1)->seconds();

        $this->actingAs($owner)->patch(route('households.update', $household), ['name' => 'Familie Beispiel'])->assertRedirect();
        $this->actingAs($owner)->patch(route('households.members.update', [$household, $member]), ['role' => 'admin'])->assertRedirect();

        $this->assertSame('Familie Beispiel', $household->fresh()->name);
        $this->assertTrue($household->isAdmin($member));
        // The new name reaches the clients.
        $this->pull($member, 'lists', $checkpoint)->assertJsonPath('documents.0.households.0.name', 'Familie Beispiel');
    }

    public function test_the_last_admin_cannot_be_removed_demoted_or_leave(): void
    {
        [$owner, $member, $household] = $this->sharedList();
        $this->actingAs($owner);

        $this->patch(route('households.members.update', [$household, $owner]), ['role' => 'member'])->assertSessionHasErrors('role');
        $this->delete(route('households.members.destroy', [$household, $owner]))->assertSessionHasErrors('member');
        $this->assertTrue($household->isAdmin($owner));

        // With a second admin it works.
        $this->patch(route('households.members.update', [$household, $member]), ['role' => 'admin']);
        $this->patch(route('households.members.update', [$household, $owner]), ['role' => 'member'])->assertSessionHasNoErrors();
        $this->assertFalse($household->isAdmin($owner));

        // The other admin cannot remove the last admin either.
        $this->actingAs($member)->delete(route('households.members.destroy', [$household, $member]))->assertSessionHasErrors('member');
        $this->assertTrue($household->hasMember($member));
    }

    // ---- invitations

    public function test_admins_invite_by_email_and_the_invitee_accepts(): void
    {
        Notification::fake();
        [$owner, , $household, $list] = $this->sharedList();
        $invitee = User::factory()->unverified()->create(['email' => 'anna@example.com']);

        $this->actingAs($owner)->post(route('households.invitations.store', $household), ['email' => 'Anna@Example.com', 'role' => 'admin'])
            ->assertRedirect()->assertSessionHasNoErrors();

        $token = null;
        Notification::assertSentTo($invitee, HouseholdInvited::class, function (HouseholdInvited $notification) use ($invitee, &$token) {
            $token = Str::afterLast($notification->toMail($invitee)->actionUrl, '/');

            return true;
        });
        // Only the hash is stored.
        $this->assertDatabaseMissing('household_invitations', ['token_hash' => $token]);
        $this->assertDatabaseHas('household_invitations', ['email' => 'anna@example.com', 'token_hash' => hash('sha256', $token)]);

        $this->actingAs($invitee)->get(route('households.invitations.show', $token))->assertOk()->assertSee(__('Join household'));
        $this->actingAs($invitee)->post(route('households.invitations.accept', $token))->assertRedirect(route('households.index').'#household-'.$household->uuid);

        $this->assertTrue($household->isAdmin($invitee));
        // The link came by mail to the address.
        $this->assertTrue($invitee->fresh()->hasVerifiedEmail());
        $this->assertFalse($this->listDocument($invitee, $list)['_deleted']);
        // Used once.
        $this->actingAs($invitee)->post(route('households.invitations.accept', $token))->assertForbidden();
    }

    public function test_unknown_addresses_are_invited_by_mail(): void
    {
        Notification::fake();
        [$owner, , $household] = $this->sharedList();

        $this->actingAs($owner)->post(route('households.invitations.store', $household), ['email' => 'neu@example.com', 'role' => 'member'])
            ->assertSessionHasNoErrors();

        $this->assertNull(User::firstWhere('email', 'neu@example.com'));
        Notification::assertSentOnDemand(HouseholdInvited::class, fn ($notification, $channels, $notifiable) => $notifiable->routes['mail'] === 'neu@example.com');
    }

    public function test_members_are_not_invited_again(): void
    {
        [$owner, $member, $household] = $this->sharedList();

        $this->actingAs($owner)->post(route('households.invitations.store', $household), ['email' => $member->email, 'role' => 'member'])
            ->assertSessionHasErrors('email');
    }

    public function test_guests_log_in_first_and_come_back(): void
    {
        [$owner, , $household] = $this->sharedList();
        [, $token] = HouseholdInvitation::issue($household, $owner, 'gast@example.com', 'member');
        $this->actingAsGuest();

        $this->get(route('households.invitations.show', $token))->assertOk()
            ->assertSee('gast@example.com')
            ->assertSessionHas('url.intended', route('households.invitations.show', $token));
        $this->post(route('households.invitations.accept', $token))->assertRedirect(route('login'));
    }

    public function test_invitations_only_work_for_the_invited_address(): void
    {
        [$owner, , $household] = $this->sharedList();
        [, $token] = HouseholdInvitation::issue($household, $owner, 'anna@example.com', 'member');
        $other = User::factory()->create();

        $this->actingAs($other)->get(route('households.invitations.show', $token))->assertOk()->assertDontSee(__('Join household'));
        $this->actingAs($other)->post(route('households.invitations.accept', $token))->assertForbidden();
        $this->assertFalse($household->hasMember($other));
    }

    public function test_expired_withdrawn_and_unknown_invitations_cannot_be_accepted(): void
    {
        [$owner, , $household] = $this->sharedList();
        $anna = User::factory()->create(['email' => 'anna@example.com']);
        [, $token] = HouseholdInvitation::issue($household, $owner, 'anna@example.com', 'member');

        $this->travel(config('households.invitation_days') + 1)->days();
        $this->actingAs($anna)->get(route('households.invitations.show', $token))->assertOk()->assertSee(__('This invitation has expired. Ask for a new one.'));
        $this->actingAs($anna)->post(route('households.invitations.accept', $token))->assertForbidden();

        [$invitation, $token] = HouseholdInvitation::issue($household, $owner, 'anna@example.com', 'member');
        $this->actingAs($owner)->delete(route('households.invitations.destroy', [$household, $invitation]))->assertRedirect();
        $this->actingAs($anna)->post(route('households.invitations.accept', $token))->assertForbidden();
        $this->actingAs($anna)->post(route('households.invitations.accept', 'unknown'))->assertForbidden();

        $this->assertFalse($household->hasMember($anna));
    }

    public function test_a_new_invitation_replaces_the_open_one(): void
    {
        [$owner, , $household] = $this->sharedList();
        [, $first] = HouseholdInvitation::issue($household, $owner, 'anna@example.com', 'member');
        HouseholdInvitation::issue($household, $owner, 'anna@example.com', 'admin');

        $this->assertNull(HouseholdInvitation::findByToken($first));
        $this->assertSame(1, $household->invitations()->count());
    }

    public function test_open_invitations_are_accepted_or_declined_on_the_households_page(): void
    {
        [$owner, , $household, $list] = $this->sharedList();
        $anna = User::factory()->create(['email' => 'anna@example.com']);
        [$invitation] = HouseholdInvitation::issue($household, $owner, 'anna@example.com', 'admin');

        $this->actingAs($anna)->getJson('/me')->assertJsonPath('household_invitations', 1);
        $this->get(route('households.index'))->assertOk()->assertSee(__('Invitations for you'))->assertSee($household->name)
            ->assertSee(route('households.invitations.accept-open', $invitation));

        // Somebody else cannot accept or decline it.
        $other = User::factory()->create();
        $this->actingAs($other)->getJson('/me')->assertJsonPath('household_invitations', 0);
        $this->post(route('households.invitations.accept-open', $invitation))->assertSessionHasErrors('household');
        $this->delete(route('households.invitations.decline', $invitation))->assertNotFound();
        $this->assertFalse($household->hasMember($other));

        $this->actingAs($anna)->post(route('households.invitations.accept-open', $invitation))
            ->assertRedirect(route('households.index').'#household-'.$household->uuid);
        $this->assertTrue($household->isAdmin($anna));
        $this->assertFalse($this->listDocument($anna, $list)['_deleted']);
        $this->getJson('/me')->assertJsonPath('household_invitations', 0);
        // Used up.
        $this->post(route('households.invitations.accept-open', $invitation))->assertSessionHasErrors('household');

        $ben = User::factory()->create(['email' => 'ben@example.com']);
        [$declined] = HouseholdInvitation::issue($household, $owner, 'ben@example.com', 'member');
        $this->actingAs($ben)->delete(route('households.invitations.decline', $declined))->assertRedirect(route('households.index'));
        $this->assertNull(HouseholdInvitation::find($declined->id));
        $this->assertFalse($household->hasMember($ben));
    }

    public function test_open_invitations_need_a_verified_address_and_expire(): void
    {
        [$owner, , $household] = $this->sharedList();
        $unverified = User::factory()->unverified()->create(['email' => 'anna@example.com']);
        [$invitation] = HouseholdInvitation::issue($household, $owner, 'anna@example.com', 'member');

        $this->actingAs($unverified)->getJson('/me')->assertJsonPath('household_invitations', 0);
        $this->post(route('households.invitations.accept-open', $invitation))->assertRedirect(route('verification.notice'));
        $this->assertFalse($household->hasMember($unverified));

        $ben = User::factory()->create(['email' => 'ben@example.com']);
        [$expired] = HouseholdInvitation::issue($household, $owner, 'ben@example.com', 'member');
        $this->travel(config('households.invitation_days') + 1)->days();
        $this->actingAs($ben)->getJson('/me')->assertJsonPath('household_invitations', 0);
        $this->get(route('households.index'))->assertOk()->assertDontSee(__('Invitations for you'));
        $this->post(route('households.invitations.accept-open', $expired))->assertSessionHasErrors('household');
        $this->assertFalse($household->hasMember($ben));
    }

    // ---- HOUSEHOLDS_DRIVER=account-manager

    public function test_the_account_manager_driver_makes_the_local_management_read_only(): void
    {
        [$owner, $member, $household, $list] = $this->sharedList();
        [, $token] = HouseholdInvitation::issue($household, $owner, 'anna@example.com', 'member');
        $anna = User::factory()->create(['email' => 'anna@example.com']);
        config(['households.driver' => 'account-manager']);

        $this->actingAs($owner);
        $this->post(route('households.store'), ['name' => 'Neu'])->assertForbidden();
        $this->patch(route('households.update', $household), ['name' => 'Neu'])->assertForbidden();
        $this->delete(route('households.destroy', $household))->assertForbidden();
        $this->post(route('households.invitations.store', $household), ['email' => 'x@example.com', 'role' => 'member'])->assertForbidden();
        $this->patch(route('households.members.update', [$household, $member]), ['role' => 'admin'])->assertForbidden();
        $this->delete(route('households.members.destroy', [$household, $member]))->assertForbidden();
        $this->actingAs($member)->delete(route('households.members.destroy', [$household, $member]))->assertForbidden();
        $this->actingAs($anna)->post(route('households.invitations.accept', $token))->assertForbidden();
        $this->actingAs($anna)->getJson('/me')->assertJsonPath('household_invitations', 0);
        $this->get(route('households.index'))->assertOk()->assertDontSee(__('Invitations for you'));
        $openInvitation = HouseholdInvitation::firstWhere('email', 'anna@example.com');
        $this->post(route('households.invitations.accept-open', $openInvitation))->assertForbidden();
        $this->delete(route('households.invitations.decline', $openInvitation))->assertForbidden();

        // Viewing and sharing lists keep working.
        $this->actingAs($owner)->get(route('households.index'))->assertOk()
            ->assertSee(__('Households are managed in “:name”. Here they can only be viewed.', ['name' => AccountManagerLabel::get()]));
        $this->actingAs($owner)->deleteJson("/lists/{$list->id}/households/{$household->uuid}")->assertNoContent();
        $this->actingAs($owner)->postJson("/lists/{$list->id}/households", ['household' => $household->uuid])->assertNoContent();
        $this->assertSame(2, $household->members()->count());
        $this->assertFalse($this->listDocument($member, $list)['_deleted']);
    }
}
