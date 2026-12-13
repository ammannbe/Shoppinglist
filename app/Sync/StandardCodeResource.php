<?php

namespace App\Sync;

use App\Models\StandardProductCode;
use App\Models\User;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;

/**
 * Standard product codes (public, read only, the same for every user; StandardProductCode): pulled by every device
 * as the collection `standardcodes`. The client has no push handler for it; a push anyway (an old or tampered
 * client) changes nothing: every row gets the server document back (unknown ids: a tombstone), like the public
 * catalog entries.
 */
class StandardCodeResource extends SyncResource
{
    protected function pullQuery(User $user): Builder
    {
        return StandardProductCode::withTrashed();
    }

    /**
     * @param  StandardProductCode  $model
     */
    public function document(Model $model, User $user): array
    {
        if ($model->trashed()) {
            return self::tombstone($model->id, $model->version, $model->syncTimestamp());
        }

        return [
            'id' => $model->id,
            'code' => $model->code,
            'product_name' => $model->product_name,
            'brand' => $model->brand,
            'source' => $model->source,
            'version' => $model->version,
            'updated_at' => $model->syncTimestamp(),
            '_deleted' => false,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private static function tombstone(string $id, int $version, ?string $updatedAt): array
    {
        return ['id' => $id, 'code' => '', 'product_name' => '', 'version' => $version, 'updated_at' => $updatedAt, '_deleted' => true];
    }

    protected function pushRow(User $user, ?array $assumed, array $new): ?array
    {
        /** @var StandardProductCode|null $code */
        $code = StandardProductCode::withTrashed()->find($new['id']);

        return $code !== null
            ? $this->document($code, $user)
            : self::tombstone($new['id'], max(1, (int) ($new['version'] ?? 1)), null);
    }
}
