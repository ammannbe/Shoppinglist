<?php

namespace App\Sync;

use App\Models\Product;
use App\Models\ProductCode;
use App\Models\User;
use Illuminate\Database\Eloquent\Model;

class ProductResource extends CatalogResource
{
    protected function model(): string
    {
        return Product::class;
    }

    /**
     * The image is set by the upload (ImageController), pushes never change it.
     */
    protected function extraFields(Model $model): array
    {
        return ['image' => $model->image, 'category' => $model->category];
    }

    /**
     * Clients from before the categories send none: the stored category stays.
     */
    protected function attributes(array $new): array
    {
        return [
            ...parent::attributes($new),
            ...(array_key_exists('category', $new) ? ['category' => $new['category']] : []),
        ];
    }

    /**
     * A renamed product keeps its codes (they point to the name), also when an older client renamed it.
     */
    protected function updated(User $user, array $before, Model $entry): void
    {
        if (($before['name'] ?? null) !== $entry->name) {
            ProductCode::rename($user, 'product_name', (string) $before['name'], $entry->name);
        }
    }
}
