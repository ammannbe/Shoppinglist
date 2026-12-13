<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\SoftDeletes;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * Sync row of the product codes: the viewer sees the owner's codes because they share a household (both
 * directions have a row). Like meal_plan_user, a row is soft deleted when the access ends, so the
 * ProductCodeResource can send the former viewer the owner's codes as tombstones (changes up to the end only)
 * and nothing later. Kept in line with the households by syncFor(), called by every household hook
 * (Household::syncListAccess, detachMembers, deletion).
 */
#[Fillable(['viewer_id', 'owner_id'])]
class ProductCodeShare extends Model
{
    use SoftDeletes;

    protected $dateFormat = 'Y-m-d H:i:s.v';

    public function owner(): BelongsTo
    {
        return $this->belongsTo(User::class, 'owner_id');
    }

    /**
     * Users sharing at least one household with the user (members with a user; pending mirrored ones have none).
     *
     * @return Collection<int, int>
     */
    public static function coMemberIds(int $userId): Collection
    {
        return DB::table('household_user as own')
            ->join('household_user as other', 'other.household_id', '=', 'own.household_id')
            ->where('own.user_id', $userId)
            ->where('other.user_id', '!=', $userId)
            ->distinct()
            ->pluck('other.user_id')
            ->map(fn ($id) => (int) $id);
    }

    /**
     * Brings the rows of the given users (as viewer and as owner) in line with their households: new pairs get a
     * row (restored if it existed), ended ones are soft deleted. The owner's codes are touched on every change,
     * so a new viewer pulls them and a former one gets them as tombstones.
     *
     * @param  iterable<int|string>  $userIds
     */
    public static function syncFor(iterable $userIds): void
    {
        $touch = [];
        foreach (collect($userIds)->map(fn ($id) => (int) $id)->unique() as $userId) {
            $others = self::coMemberIds($userId);
            $rows = self::withTrashed()->where(fn (Builder $query) => $query->where('viewer_id', $userId)->orWhere('owner_id', $userId))->get();

            foreach ($others as $other) {
                foreach ([[$userId, $other], [$other, $userId]] as [$viewer, $owner]) {
                    $row = $rows->first(fn (self $row) => $row->viewer_id === $viewer && $row->owner_id === $owner);
                    if ($row === null) {
                        self::ensure($viewer, $owner);
                        $touch[$owner] = true;
                    } elseif ($row->trashed()) {
                        $row->restore();
                        $touch[$owner] = true;
                    }
                }
            }

            foreach ($rows as $row) {
                $other = $row->viewer_id === $userId ? $row->owner_id : $row->viewer_id;
                if (! $row->trashed() && ! $others->contains($other)) {
                    $row->delete();
                    $touch[$row->owner_id] = true;
                }
            }
        }

        foreach (array_keys($touch) as $owner) {
            ProductCode::withTrashed()->where('owner_id', $owner)->touch();
        }
    }

    /**
     * The live row of the pair: created, or (a parallel household change, e.g. a webhook and an invitation or
     * households:sync, inserted it meanwhile: unique viewer/owner) the existing one, restored when soft deleted. Never
     * throws on the duplicate (`createOrFirst` uses a savepoint inside a transaction), so the membership change and
     * the list sync after it go on.
     */
    public static function ensure(int $viewerId, int $ownerId): self
    {
        $row = self::withTrashed()->createOrFirst(['viewer_id' => $viewerId, 'owner_id' => $ownerId]);
        if ($row->trashed()) {
            $row->restore();
        }

        return $row;
    }
}
