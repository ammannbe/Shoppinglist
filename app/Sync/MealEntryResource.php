<?php

namespace App\Sync;

use App\Models\MealEntry;
use App\Models\MealPlan;
use App\Models\MealPlanMembership;
use App\Models\PlannedRecipe;
use App\Models\User;
use Carbon\Carbon;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Collection;

/**
 * Entries of the recipe week plans. Pulled for every plan the user can access, and for a plan the user's
 * access to ended (revoked sync row, deleted plan) only the changes up to that end (plus
 * MealPlan::ACCESS_END_TOLERANCE): those arrive as tombstones without content (id, plan, version), so a
 * former member gets the deletions but never the content or entries created later. Every change of the
 * access touches the plan's entries (MealPlan::touchEntries), so removed members get the deletions with
 * the next pull and new members the entries.
 */
class MealEntryResource extends SyncResource
{
    /**
     * @var array<int, Collection<int, string>>
     */
    private array $accessible = [];

    protected function pullQuery(User $user): Builder
    {
        // Plans the access to ended: the deleted sync rows and the rows of deleted plans, with the end.
        $ended = MealPlanMembership::withTrashed()
            ->where('user_id', $user->id)
            ->whereNotIn('meal_plan_id', $user->accessibleMealPlanIds())
            ->with(['mealPlan' => fn ($query) => $query->withTrashed()])
            ->get()
            ->map(fn (MealPlanMembership $membership) => [
                'plan' => $membership->meal_plan_id,
                'until' => $membership->deleted_at ?? $membership->mealPlan?->deleted_at,
            ])
            ->filter(fn (array $end) => $end['until'] !== null);

        return MealEntry::withTrashed()
            ->where(function (Builder $query) use ($user, $ended) {
                $query->whereIn('meal_plan_id', $user->accessibleMealPlanIds());
                foreach ($ended as $end) {
                    $query->orWhere(fn (Builder $query) => $query->where('meal_plan_id', $end['plan'])
                        ->where('updated_at', '<=', $end['until']->copy()->addSeconds(MealPlan::ACCESS_END_TOLERANCE)->format(MealEntry::SYNC_DATE_FORMAT)));
                }
            })
            ->with('creator');
    }

    /**
     * @param  MealEntry  $model
     */
    public function document(Model $model, User $user): array
    {
        // Deleted or no access (anymore): a tombstone, nothing of the content.
        if ($model->trashed() || ! $this->accessibleIds($user)->contains($model->meal_plan_id)) {
            return [
                'id' => $model->id,
                'meal_plan_id' => $model->meal_plan_id,
                'title' => '',
                'version' => $model->version,
                'updated_at' => $model->syncTimestamp(),
                '_deleted' => true,
            ];
        }

        return [
            'id' => $model->id,
            'meal_plan_id' => $model->meal_plan_id,
            'state' => $model->state,
            'date' => $model->date,
            'meal' => $model->meal,
            'persons' => $model->persons,
            'kind' => $model->kind,
            'title' => $model->title,
            'recipe' => $model->recipe,
            'list_added_at' => $model->list_added_at?->getTimestampMs(),
            'creator_email' => $model->creator?->email,
            'position' => $model->position,
            'version' => $model->version,
            'updated_at' => $model->syncTimestamp(),
            '_deleted' => false,
        ];
    }

    protected function pushRow(User $user, ?array $assumed, array $new): ?array
    {
        /** @var MealEntry|null $entry */
        $entry = $this->findForUpdate(MealEntry::class, $new['id']);
        $planId = $entry->meal_plan_id ?? $new['meal_plan_id'] ?? null;

        if ($planId === null) {
            return null;
        }
        if (! MealPlan::withTrashed()->whereKey($planId)->exists()) {
            // Deleted entry of a plan the server never got (created and deleted offline): nothing to do.
            if (! empty($new['_deleted'])) {
                return null;
            }

            // Plan created offline, not pushed yet.
            throw new RetryLaterException("Unknown meal plan {$planId}.");
        }
        if (! $this->accessibleIds($user)->contains($planId)) {
            return null;
        }

        if ($entry === null) {
            if (! empty($new['_deleted'])) {
                return null;
            }

            $entry = new MealEntry($this->attributes($new, $user));
            $entry->id = $new['id'];
            $entry->meal_plan_id = $planId;
            $entry->creator()->associate($user);
            $entry->save();

            return null;
        }

        if ($entry->trashed() || $this->isConflict($entry, $assumed)) {
            return $this->document($entry, $user);
        }

        $entry->version = $this->nextVersion($entry, $new);

        if (! empty($new['_deleted'])) {
            $entry->save();
            $entry->delete();

            return null;
        }

        $entry->fill($this->attributes($new, $user, $entry))->save();

        return null;
    }

    /**
     * Saved entries have no day; a scheduled one without day and meal is saved; done ones keep theirs.
     *
     * @param  array<string, mixed>  $doc
     * @return array<string, mixed>
     */
    private function attributes(array $doc, User $user, ?MealEntry $entry = null): array
    {
        $state = $doc['state'] ?? 'saved';
        $date = $doc['date'] ?? null;
        $meal = $doc['meal'] ?? null;
        if ($state === 'scheduled' && ($date === null || $meal === null)) {
            $state = 'saved';
        }
        if ($state === 'saved') {
            [$date, $meal] = [null, null];
        }
        $kind = $doc['kind'] ?? 'recipe';

        return [
            'state' => $state,
            'date' => $date,
            'meal' => $meal,
            'persons' => isset($doc['persons']) ? (int) $doc['persons'] : null,
            'kind' => $kind,
            'title' => mb_substr($doc['title'], 0, 255),
            'recipe' => $kind === 'recipe' ? $this->recipe($doc['recipe'] ?? null, $user, $entry) : null,
            'list_added_at' => isset($doc['list_added_at']) ? Carbon::createFromTimestampMs(min((int) $doc['list_added_at'], now()->getTimestampMs())) : null,
            'position' => $doc['position'] ?? null,
        ];
    }

    /**
     * The snapshot; its `key` (a saved recipe, planned_recipes id) only when the user may link it: the one
     * the entry has, an own saved recipe, or one the user can read already (linked in the user's lists or
     * in an entry of the user's plans), like ItemResource::recipes(). Otherwise null, so nobody gets read
     * access to a foreign saved recipe (GET /planned-recipes/{id}) by pushing its id.
     *
     * @param  array<string, mixed>|null  $recipe
     * @return array<string, mixed>|null
     */
    private function recipe(?array $recipe, User $user, ?MealEntry $entry): ?array
    {
        $snapshot = MealEntry::snapshot($recipe);
        $key = $snapshot['key'] ?? null;
        if ($snapshot === null || $key === null || $key === '' || $key === $entry?->recipe_key) {
            return $snapshot;
        }

        $allowed = is_string($key) && (PlannedRecipe::whereKey($key)->where('user_id', $user->id)->exists()
            || PlannedRecipe::linkedInListsOf($user, [$key]) !== []
            || MealEntry::keysIn($user, [$key]) !== []);
        if (! $allowed) {
            $snapshot['key'] = null;
        }

        return $snapshot;
    }

    /**
     * @return Collection<int, string>
     */
    private function accessibleIds(User $user): Collection
    {
        return $this->accessible[$user->id] ??= $user->accessibleMealPlanIds()->pluck('id');
    }
}
