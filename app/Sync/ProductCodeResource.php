<?php

namespace App\Sync;

use App\Models\ProductCode;
use App\Models\ProductCodeShare;
use App\Models\User;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Collection;

/**
 * Product codes (barcodes, docs/barcode-scanning-plan.md section 3): the user's own plus the ones of the members
 * of the user's households, which are read only (a push of one returns the server document). For an owner the
 * user no longer shares a household with (soft deleted ProductCodeShare) only the changes up to the end of the
 * access (plus ProductCode::ACCESS_END_TOLERANCE) are pulled, as tombstones without content, like the entries
 * of a week plan (MealEntryResource): the former viewer gets the deletions, never later codes. Every change of
 * the access touches the owner's codes (ProductCodeShare::syncFor).
 *
 * Dedupe: one live row per owner, kind, code and shop; a new or changed row deletes the owner's older duplicates
 * (devices get the deletion with the next pull). At most ProductCode::LIMIT live codes per user: a new code
 * beyond it is refused as a tombstone (the device removes it).
 */
class ProductCodeResource extends SyncResource
{
    /**
     * @var array<int, Collection<int, int>>
     */
    private array $owners = [];

    protected function pullQuery(User $user): Builder
    {
        $active = $this->visibleOwners($user);
        $ended = ProductCodeShare::onlyTrashed()
            ->where('viewer_id', $user->id)
            ->whereNotIn('owner_id', $active)
            ->get(['owner_id', 'deleted_at']);

        return ProductCode::withTrashed()
            ->where(function (Builder $query) use ($user, $active, $ended) {
                $query->where('owner_id', $user->id)->orWhereIn('owner_id', $active);
                foreach ($ended as $end) {
                    $query->orWhere(fn (Builder $query) => $query->where('owner_id', $end->owner_id)
                        ->where('updated_at', '<=', $end->deleted_at->copy()->addSeconds(ProductCode::ACCESS_END_TOLERANCE)->format(ProductCode::SYNC_DATE_FORMAT)));
                }
            })
            ->with('owner');
    }

    /**
     * @param  ProductCode  $model
     */
    public function document(Model $model, User $user): array
    {
        $own = $model->owner_id === $user->id;
        if ($model->trashed() || (! $own && ! $this->visibleOwners($user)->contains($model->owner_id))) {
            return self::tombstone($model->id, $model->version, $model->syncTimestamp());
        }

        return [
            'id' => $model->id,
            'kind' => $model->kind,
            'code' => $model->code,
            'format' => $model->format,
            'product_name' => $model->product_name,
            'store' => $model->store,
            'match' => $model->match,
            'is_own' => $own,
            'owner_email' => $model->owner?->email,
            'version' => $model->version,
            'updated_at' => $model->syncTimestamp(),
            '_deleted' => false,
        ];
    }

    /**
     * Deleted code without content.
     *
     * @return array<string, mixed>
     */
    private static function tombstone(string $id, int $version, ?string $updatedAt): array
    {
        return ['id' => $id, 'kind' => '', 'code' => '', 'product_name' => '', 'version' => $version, 'updated_at' => $updatedAt, '_deleted' => true];
    }

    protected function pushRow(User $user, ?array $assumed, array $new): ?array
    {
        /** @var ProductCode|null $code */
        $code = $this->findForUpdate(ProductCode::class, $new['id']);

        if ($code === null) {
            if (! empty($new['_deleted'])) {
                return null;
            }
            if (ProductCode::where('owner_id', $user->id)->count() >= ProductCode::LIMIT) {
                return self::tombstone($new['id'], max(1, (int) ($new['version'] ?? 1)), null);
            }

            $code = new ProductCode($this->attributes($new));
            $code->id = $new['id'];
            $code->owner()->associate($user);
            $code->save();
            $this->deleteDuplicates($code);

            return null;
        }

        if ($code->owner_id !== $user->id) {
            // Household members' codes are read only; codes the user cannot see (anymore) are ignored.
            return $this->visibleOwners($user)->contains($code->owner_id) ? $this->document($code->load('owner'), $user) : null;
        }

        if ($code->trashed() || $this->isConflict($code, $assumed)) {
            return $this->document($code->load('owner'), $user);
        }

        $code->version = $this->nextVersion($code, $new);

        if (! empty($new['_deleted'])) {
            $code->save();
            $code->delete();

            return null;
        }

        $code->fill($this->attributes($new))->save();
        $this->deleteDuplicates($code);

        return null;
    }

    /**
     * Attributes of a pushed document (validated by SyncController::productCodeRules: a gtin is 14 digits with
     * a correct check digit).
     *
     * @param  array<string, mixed>  $doc
     * @return array<string, mixed>
     */
    private function attributes(array $doc): array
    {
        $store = trim((string) ($doc['store'] ?? ''));

        return [
            'kind' => $doc['kind'],
            'code' => trim((string) $doc['code']),
            'format' => $doc['format'] ?? null,
            'product_name' => mb_substr(trim((string) $doc['product_name']), 0, 255),
            'store' => $store !== '' ? mb_substr($store, 0, 255) : null,
            'match' => $doc['match'] ?? null,
        ];
    }

    /**
     * One live row per owner, kind, code and shop: the others go (offline devices create duplicates with
     * other ids, and a code assigned to another product replaces the old assignment).
     */
    private function deleteDuplicates(ProductCode $code): void
    {
        ProductCode::where('owner_id', $code->owner_id)
            ->where('kind', $code->kind)
            ->where('code', $code->code)
            ->whereKeyNot($code->id)
            ->lockForUpdate()
            ->get()
            // Exact code (the collation of MariaDB ignores the case of «other» codes), same shop tag.
            ->filter(fn (ProductCode $other) => $other->code === $code->code && ($other->store === $code->store
                || ($other->store !== null && $code->store !== null && ProductCode::sameName($other->store, $code->store))))
            ->each(function (ProductCode $other) {
                $other->version++;
                $other->save();
                $other->delete();
            });
    }

    /**
     * Users whose codes the user sees: the members of the user's households.
     *
     * @return Collection<int, int>
     */
    private function visibleOwners(User $user): Collection
    {
        return $this->owners[$user->id] ??= ProductCodeShare::coMemberIds($user->id);
    }
}
