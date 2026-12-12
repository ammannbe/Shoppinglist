<?php

namespace App\Sync;

use App\Models\Household;
use App\Models\MealPlan;
use App\Models\MealPlanMembership;
use App\Models\User;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Collection;

/**
 * Recipe week plans, pulled through the user's sync rows like ListResource: revoked access and deleted
 * plans arrive as deleted documents. Members of a household the plan is shared with have a sync row
 * too (`direct` false), see MealPlan::syncHouseholdAccess().
 */
class MealPlanResource extends SyncResource
{
    /**
     * @var array<int, Collection<int, int>>
     */
    private array $householdIds = [];

    protected function pullQuery(User $user): Builder
    {
        return MealPlanMembership::withTrashed()
            ->where('user_id', $user->id)
            ->with(['mealPlan.owner', 'mealPlan.memberships.user', 'mealPlan.households']);
    }

    protected function checkpointIdColumn(): string
    {
        return 'meal_plan_id';
    }

    /**
     * @param  MealPlanMembership  $model
     */
    public function document(Model $model, User $user): array
    {
        $plan = $model->mealPlan;
        $isOwner = $plan->isOwnedBy($user);

        return [
            'id' => $plan->id,
            'name' => $plan->name,
            'owner_email' => $plan->owner->email,
            'is_owner' => $isOwner,
            // The order of the plans is personal.
            'position' => $model->position,
            // Shared by email, members through a household are not listed.
            'members' => $isOwner
                ? $plan->memberships->where('direct', true)->pluck('user.email')->reject(fn ($email) => $email === $user->email)->sort()->values()->all()
                : [],
            // The owner sees all households the plan is shared with, members the ones they belong to.
            'households' => $plan->households
                ->when(! $isOwner, fn ($households) => $households->whereIn('id', $this->householdIdsOf($user)))
                ->sortBy('name', SORT_NATURAL | SORT_FLAG_CASE)
                ->map(fn (Household $household) => ['id' => $household->uuid, 'name' => $household->name])
                ->values()->all(),
            // Persons default of new entries: the largest household the plan is shared with (null: none).
            'household_size' => $plan->households->isEmpty() ? null : $plan->householdSize(),
            'version' => $plan->version,
            'updated_at' => $model->syncTimestamp(),
            '_deleted' => $model->trashed() || $plan->trashed(),
        ];
    }

    protected function pushRow(User $user, ?array $assumed, array $new): ?array
    {
        /** @var MealPlan|null $plan */
        $plan = $this->findForUpdate(MealPlan::class, $new['id']);

        if ($plan === null) {
            if (! empty($new['_deleted'])) {
                return null;
            }

            $plan = new MealPlan(['name' => $new['name']]);
            $plan->id = $new['id'];
            $plan->owner()->associate($user);
            $plan->save();
            $plan->addMember($user)->update(['position' => $new['position'] ?? null]);

            return null;
        }

        $membership = MealPlanMembership::withTrashed()
            ->where('meal_plan_id', $plan->id)
            ->where('user_id', $user->id)
            ->first();

        // No access (anymore): the client removes the plan after the next pull.
        if ($membership === null || $membership->trashed()
            || ! $user->accessibleMealPlanIds()->withTrashed()->whereKey($plan->id)->exists()) {
            return null;
        }

        if ($plan->trashed() || $this->isConflict($plan, $assumed)) {
            return $this->document($membership->setRelation('mealPlan', $plan), $user);
        }

        if (! empty($new['_deleted'])) {
            if ($plan->isOwnedBy($user)) {
                $plan->version = $this->nextVersion($plan, $new);
                $plan->save();
                $plan->delete();
                $plan->touchForMembers();
                // The entries arrive as deleted documents.
                $plan->touchEntries();
            } else {
                // Members cannot delete a plan, they leave it.
                $plan->removeMember($user);

                // Access through a household stays: the plan comes back.
                if ($user->accessibleMealPlanIds()->whereKey($plan->id)->exists()) {
                    return $this->document($membership->refresh()->setRelation('mealPlan', $plan), $user);
                }
            }

            return null;
        }

        $plan->name = $new['name'];
        $plan->version = $this->nextVersion($plan, $new);
        $plan->save();
        $plan->touchForMembers();
        $membership->update(['position' => $new['position'] ?? null]);

        return null;
    }

    /**
     * @return Collection<int, int>
     */
    private function householdIdsOf(User $user): Collection
    {
        return $this->householdIds[$user->id] ??= $user->households()->pluck('households.id');
    }
}
