<?php

namespace App\Services;

use App\Http\Controllers\ImageController;
use App\Models\Household;
use App\Models\Item;
use App\Models\MealPlan;
use App\Models\MealPlanMembership;
use App\Models\Membership;
use App\Models\Product;
use App\Models\ShoppingList;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;

/**
 * Deletes a user for good ("Delete account" in the settings, webhooks user.deleted and app_user.deleted of
 * the AccountManager, docs/ENTITLEMENTS-API.md 5.2):
 *
 * - own lists without other members are deleted; shared ones follow the mode of this deletion (mode():
 *   `shared_content` of the webhooks, otherwise DEFAULT_MODE): "transfer" hands them over to another member
 *   (shared by email first, then through a household, the longest first), so the others keep them;
 *   "delete" deletes them too (the deleted list stays as tombstone owned by a remaining member, so the members'
 *   devices drop it);
 * - recipe week plans are handed over or deleted the same way;
 * - memberships in other users' lists end like leaving, households are left like removing a member
 *   (local households: an admin-less one goes to its longest member, an empty one is deleted;
 *   mirrored ones: the AccountManager decides);
 * - products, shops, offers, planned recipes, planner state, passkeys and sessions go with the user
 *   (FK cascades), push subscriptions, photos of own products unless items of other lists still show them;
 * - product codes and their shares go with the user (FK cascades); leaving the households first ends the
 *   household members' access (ProductCodeShare), their devices drop the codes (`/me` `code_owners`).
 *
 * Idempotent: an already deleted user is not found again.
 */
class UserDeletion
{
    public const TRANSFER = 'transfer';

    public const DELETE = 'delete';

    /**
     * Without a choice (settings, user.deleted without `shared_content`): shared lists and plans are handed over.
     */
    public const DEFAULT_MODE = self::TRANSFER;

    /**
     * The mode for shared lists and week plans: a valid choice wins, anything else (null, unknown values of
     * later extensions) is the default.
     */
    public static function mode(?string $choice = null): string
    {
        return in_array($choice, [self::TRANSFER, self::DELETE], true) ? $choice : self::DEFAULT_MODE;
    }

    /**
     * @param  string|null  $sharedContent  "transfer" | "delete" chosen for this deletion; null = DEFAULT_MODE
     */
    public function delete(User $user, ?string $sharedContent = null): void
    {
        $transfer = self::mode($sharedContent) === self::TRANSFER;
        $images = Product::withTrashed()->where('owner_id', $user->id)->whereNotNull('image')->pluck('image')->all();

        DB::transaction(function () use ($user, $transfer): void {
            ShoppingList::where('owner_id', $user->id)->get()->each(fn (ShoppingList $list) => $this->handOverOrDelete($list, $user, $transfer));

            $user->memberships()->with('shoppingList')->get()
                ->each(fn (Membership $membership) => $membership->shoppingList?->removeMember($user));

            // Recipe week plans like lists.
            MealPlan::where('owner_id', $user->id)->get()->each(fn (MealPlan $plan) => $this->handOverOrDeletePlan($plan, $user, $transfer));
            $user->mealPlanMemberships()->with('mealPlan')->get()
                ->each(fn (MealPlanMembership $membership) => $membership->mealPlan?->removeMember($user));

            $user->households()->get()->each(fn (Household $household) => $this->leave($household, $user));

            if (config('session.driver') === 'database') {
                DB::connection(config('session.connection'))
                    ->table(config('session.table', 'sessions'))
                    ->where('user_id', $user->id)
                    ->delete();
            }

            // Morph relation without foreign key (announcement reads and deliveries cascade).
            $user->pushSubscriptions()->delete();

            $user->delete();
        });

        foreach ($images as $image) {
            if (! Product::withTrashed()->where('image', $image)->exists() && ! Item::withTrashed()->where('image', $image)->exists()) {
                Storage::delete([ImageController::DIRECTORY.'/'.$image, ImageController::DIRECTORY.'/'.$image.'-thumb']);
            }
        }
    }

    private function handOverOrDelete(ShoppingList $list, User $user, bool $transfer): void
    {
        $next = Membership::where('shopping_list_id', $list->id)
            ->where('user_id', '!=', $user->id)
            ->orderByDesc('direct')
            ->orderBy('created_at')
            ->first();

        if ($next === null) {
            $list->delete();
            $list->touchForMembers();

            return;
        }

        if (! $transfer) {
            // Deleted for everybody. The deleted list moves to a remaining member, so it outlives the user's row
            // (owner_id cascades) and the members' devices get it as deleted document; trashed lists are never restored.
            $list->owner_id = $next->user_id;
            $list->version++;
            $list->save();
            $list->memberships()->where('user_id', $user->id)->delete();
            $list->delete();
            $list->touchForMembers();

            return;
        }

        $list->owner_id = $next->user_id;
        $list->version++;
        $list->save();

        // The new owner keeps the list even if a household share ends later.
        $next->direct = true;
        $next->save();

        $list->memberships()->where('user_id', $user->id)->delete();
        $list->touchForMembers();
    }

    private function handOverOrDeletePlan(MealPlan $plan, User $user, bool $transfer): void
    {
        $next = MealPlanMembership::where('meal_plan_id', $plan->id)
            ->where('user_id', '!=', $user->id)
            ->orderByDesc('direct')
            ->orderBy('created_at')
            ->first();

        if ($next === null) {
            $plan->delete();
            $plan->touchForMembers();
            $plan->touchEntries();

            return;
        }

        if (! $transfer) {
            // Like a deleted list: the deleted plan moves to a remaining member, so the tombstones reach the members.
            $plan->owner_id = $next->user_id;
            $plan->version++;
            $plan->save();
            $plan->memberships()->where('user_id', $user->id)->delete();
            $plan->delete();
            $plan->touchForMembers();
            $plan->touchEntries();

            return;
        }

        $plan->owner_id = $next->user_id;
        $plan->version++;
        $plan->save();

        // The new owner keeps the plan even if a household share ends later.
        $next->direct = true;
        $next->save();

        $plan->memberships()->where('user_id', $user->id)->delete();
        $plan->touchForMembers();
    }

    private function leave(Household $household, User $user): void
    {
        $lastAdmin = $household->isLastAdmin($user);
        $household->removeMember($user);

        if ($household->isMirrored()) {
            return;
        }

        if (! $household->members()->exists()) {
            $household->deleteWithShares();
        } elseif ($lastAdmin) {
            $next = $household->members()->orderByPivot('joined_at')->first();
            $household->changeRole($next, 'admin');
        }
    }
}
