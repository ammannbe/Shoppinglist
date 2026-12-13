<?php

namespace App\Models;

use App\Models\Concerns\Syncable;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Recipe week plan («Rezepte-Wochenplan», Menüplan tab): works like a shopping list. The owner shares it by
 * email or with households; every member has a sync row (meal_plan_user, `direct` false for household
 * members, see syncHouseholdAccess()), so revoked access and deleted plans arrive as deleted documents.
 * Its entries (MealEntry) are pulled through the access and touched whenever the access changes, so
 * removed members get them as deleted documents too (MealEntryResource).
 */
#[Fillable(['name'])]
class MealPlan extends Model
{
    use Syncable;

    /** Name of the plan created on first use (translated on the client). */
    public const DEFAULT_NAME = 'Wochenplan';

    /**
     * Tolerance after the end of a user's access (seconds): changes of the plan's entries up to then still
     * reach the user, as deleted documents (the removal touches them right after it, MealEntryResource).
     */
    public const ACCESS_END_TOLERANCE = 5;

    public function owner(): BelongsTo
    {
        return $this->belongsTo(User::class, 'owner_id');
    }

    /**
     * Active sync rows (the owner is a member too), including the ones of household members (`direct` false).
     */
    public function memberships(): HasMany
    {
        return $this->hasMany(MealPlanMembership::class);
    }

    public function households(): BelongsToMany
    {
        return $this->belongsToMany(Household::class, 'meal_plan_household')->withTimestamps();
    }

    public function entries(): HasMany
    {
        return $this->hasMany(MealEntry::class);
    }

    public function isOwnedBy(User $user): bool
    {
        return $this->owner_id === $user->id;
    }

    /**
     * Shared with the user by email (or the owner), access through a household not counted.
     */
    public function hasMember(User $user): bool
    {
        return $this->memberships()->where('user_id', $user->id)->where('direct', true)->exists();
    }

    /**
     * Add a user, or restore a revoked membership.
     */
    public function addMember(User $user): MealPlanMembership
    {
        $membership = MealPlanMembership::withTrashed()->firstOrNew([
            'meal_plan_id' => $this->id,
            'user_id' => $user->id,
        ]);
        $membership->direct = true;

        if ($membership->trashed()) {
            $membership->restore();
        } else {
            $membership->save();
        }

        $this->touchForMembers();
        $this->touchEntries();

        return $membership;
    }

    /**
     * Remove a member shared by email. With access through a household the sync row stays.
     */
    public function removeMember(User $user): void
    {
        $membership = $this->memberships()->where('user_id', $user->id)->first();

        if ($membership !== null && $this->householdUserIds()->contains($user->id)) {
            $membership->update(['direct' => false]);
        } else {
            $membership?->delete();
        }

        $this->touchForMembers();
        // The removed member pulls the entries again, now as deleted documents.
        $this->touchEntries();
    }

    public function shareWith(Household $household): void
    {
        $this->households()->syncWithoutDetaching([$household->id]);
        $this->syncHouseholdAccess();
    }

    public function unshareWith(Household $household): void
    {
        $this->households()->detach($household->id);
        $this->syncHouseholdAccess();
    }

    /**
     * Users with access through the households the plan is shared with.
     *
     * @return Collection<int, int>
     */
    public function householdUserIds(): Collection
    {
        return DB::table('household_user')
            ->join('meal_plan_household', 'meal_plan_household.household_id', '=', 'household_user.household_id')
            ->where('meal_plan_household.meal_plan_id', $this->id)
            ->distinct()
            ->pluck('household_user.user_id')
            ->map(fn ($id) => (int) $id);
    }

    /**
     * Persons default of the plan's entries: the size of the largest household it is shared with
     * (members with a user; pending mirrored members do not count), null when not shared with one.
     */
    public function householdSize(): ?int
    {
        $size = DB::table('household_user')
            ->join('meal_plan_household', 'meal_plan_household.household_id', '=', 'household_user.household_id')
            ->where('meal_plan_household.meal_plan_id', $this->id)
            ->groupBy('household_user.household_id')
            ->selectRaw('count(*) as members')
            ->pluck('members')
            ->max();

        return $size === null ? null : (int) $size;
    }

    /**
     * Same as ShoppingList::syncHouseholdAccess(): creates or restores the sync rows of household members
     * with access and deletes the ones whose access is gone (the client then removes the plan). Rows of
     * members shared by email and the owner stay. Call it after every change of the shares or of the
     * members of a shared household. The entries are touched, so added members get them and removed
     * members get them as deleted documents.
     */
    public function syncHouseholdAccess(): void
    {
        $userIds = $this->householdUserIds();
        $memberships = MealPlanMembership::withTrashed()->where('meal_plan_id', $this->id)->get()->keyBy('user_id');
        $changed = false;

        foreach ($userIds as $userId) {
            $membership = $memberships->get($userId);

            if ($membership === null) {
                $membership = new MealPlanMembership(['meal_plan_id' => $this->id, 'user_id' => $userId]);
                $membership->direct = false;
                $membership->save();
                $changed = true;
            } elseif ($membership->trashed()) {
                $membership->direct = false;
                $membership->restore();
                $changed = true;
            }
        }

        foreach ($memberships as $membership) {
            if (! $membership->trashed() && ! $membership->direct && $membership->user_id !== $this->owner_id
                && ! $userIds->contains($membership->user_id)) {
                $membership->delete();
                $changed = true;
            }
        }

        $this->touchForMembers();
        if ($changed) {
            $this->touchEntries();
        }
    }

    /**
     * Plan documents are pulled per sync row, so every change of the plan (name, members, households,
     * deletion) has to touch them. Only the active ones: a revoked row got its deletion when it was
     * deleted (soft deletes update it), later changes (name, members) must not reach a former member.
     */
    public function touchForMembers(): void
    {
        MealPlanMembership::where('meal_plan_id', $this->id)->touch();
    }

    /**
     * Entries are pulled through the access (MealEntryResource): after a change of the access every
     * member pulls them again (new members get them, removed ones get them as deleted).
     */
    public function touchEntries(): void
    {
        MealEntry::withTrashed()->where('meal_plan_id', $this->id)->touch();
    }

    /**
     * Id of the user's first plan: the same on the server (ownFirstFor) and on the device (/me
     * `meal_plans.first_id`), so a plan created offline on first use and one created by the migration
     * are the same document instead of two «Wochenplan». Null once that plan was deleted (the device
     * then uses a new id, otherwise the deleted plan would come back as conflict again and again).
     */
    public static function firstIdFor(User $user): ?string
    {
        $id = self::derivedFirstId($user);
        $existing = self::withTrashed()->find($id);

        return $existing?->trashed() ? null : $id;
    }

    /**
     * The first plan's id of a user, not guessable by others: HMAC-SHA256 of the user id with APP_KEY as
     * UUID version 8 (devices create plans with UUID v7 ids, so a v8 id is always someone's first plan id).
     */
    public static function derivedFirstId(User $user): string
    {
        $bytes = substr(hash_hmac('sha256', 'meal-plan:'.$user->id, (string) config('app.key'), true), 0, 16);
        $bytes[6] = chr((ord($bytes[6]) & 0x0F) | 0x80);
        $bytes[8] = chr((ord($bytes[8]) & 0x3F) | 0x80);
        $hex = bin2hex($bytes);

        return implode('-', [substr($hex, 0, 8), substr($hex, 8, 4), substr($hex, 12, 4), substr($hex, 16, 4), substr($hex, 20)]);
    }

    /**
     * A first plan id (UUID v8, derivedFirstId) of another user: nobody may create a plan with it.
     */
    public static function isFirstIdOfOther(string $id, User $user): bool
    {
        return strtolower($id[14] ?? '') === '8' && strtolower($id) !== self::derivedFirstId($user);
    }

    /**
     * The oldest plan the user owns, created («Wochenplan», with the first plan's id) only when the user
     * never owned one: a user who deleted their plans or only uses shared ones gets none (null), so saved
     * recipes never go into a plan of others or bring a deleted plan back.
     */
    public static function ownFirstFor(User $user): ?self
    {
        $plan = self::where('owner_id', $user->id)->orderBy('created_at')->orderBy('id')->first();
        if ($plan !== null || self::withTrashed()->where('owner_id', $user->id)->exists()) {
            return $plan;
        }

        $plan = new self(['name' => self::DEFAULT_NAME]);
        $plan->id = self::firstIdFor($user) ?? (string) Str::uuid7();
        $plan->owner()->associate($user);
        $plan->save();
        $plan->addMember($user);

        return $plan;
    }
}
