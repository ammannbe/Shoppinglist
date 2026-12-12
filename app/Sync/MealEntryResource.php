<?php

namespace App\Sync;

use App\Models\MealEntry;
use App\Models\MealPlan;
use App\Models\User;
use Carbon\Carbon;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Collection;

/**
 * Entries of the recipe week plans. Pulled for every plan the user has a sync row for (also a deleted
 * one): an entry of a plan the user cannot access (anymore) or of a deleted plan is a deleted document.
 * Every change of the access touches the plan's entries (MealPlan::touchEntries), so removed members get
 * the deletions with the next pull and new members the entries.
 */
class MealEntryResource extends SyncResource
{
    /**
     * @var array<int, Collection<int, string>>
     */
    private array $accessible = [];

    protected function pullQuery(User $user): Builder
    {
        return MealEntry::withTrashed()
            ->whereIn('meal_plan_id', $user->mealPlanMemberships()->withTrashed()->select('meal_plan_id'))
            ->with('creator');
    }

    /**
     * @param  MealEntry  $model
     */
    public function document(Model $model, User $user): array
    {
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
            '_deleted' => $model->trashed() || ! $this->accessibleIds($user)->contains($model->meal_plan_id),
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

            $entry = new MealEntry($this->attributes($new));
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

        $entry->fill($this->attributes($new))->save();

        return null;
    }

    /**
     * Saved entries have no day; a scheduled one without day and meal is saved; done ones keep theirs.
     *
     * @param  array<string, mixed>  $doc
     * @return array<string, mixed>
     */
    private function attributes(array $doc): array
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
            'recipe' => $kind === 'recipe' ? MealEntry::snapshot($doc['recipe'] ?? null) : null,
            'list_added_at' => isset($doc['list_added_at']) ? Carbon::createFromTimestampMs(min((int) $doc['list_added_at'], now()->getTimestampMs())) : null,
            'position' => $doc['position'] ?? null,
        ];
    }

    /**
     * @return Collection<int, string>
     */
    private function accessibleIds(User $user): Collection
    {
        return $this->accessible[$user->id] ??= $user->accessibleMealPlanIds()->pluck('id');
    }
}
