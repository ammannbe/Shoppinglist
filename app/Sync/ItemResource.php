<?php

namespace App\Sync;

use App\Models\Item;
use App\Models\MealEntry;
use App\Models\PlannedRecipe;
use App\Models\Product;
use App\Models\ShoppingList;
use App\Models\User;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;

class ItemResource extends SyncResource
{
    protected function pullQuery(User $user): Builder
    {
        return Item::withTrashed()
            ->whereIn('shopping_list_id', $user->accessibleListIds())
            ->with('creator');
    }

    /**
     * @param  Item  $model
     */
    public function document(Model $model, User $user): array
    {
        return [
            'id' => $model->id,
            'shopping_list_id' => $model->shopping_list_id,
            'name' => $model->name,
            'amount' => $model->amount,
            'unit' => $model->unit,
            'stores' => $model->stores ?? [],
            'note' => $model->note,
            'recipes' => array_map(fn (array $recipe) => ['name' => $recipe['name'], 'url' => $recipe['url'] ?? null, 'key' => $recipe['key'] ?? null], $model->recipes ?? []),
            'image' => $model->image,
            'done' => $model->done,
            'position' => $model->position,
            'creator_email' => $model->creator?->email,
            'version' => $model->version,
            'updated_at' => $model->syncTimestamp(),
            '_deleted' => $model->trashed(),
        ];
    }

    protected function pushRow(User $user, ?array $assumed, array $new): ?array
    {
        /** @var Item|null $item */
        $item = $this->findForUpdate(Item::class, $new['id']);
        $listId = $item->shopping_list_id ?? $new['shopping_list_id'];

        if (! $this->canAccessList($user, $listId)) {
            return null;
        }

        if ($item === null) {
            if (! empty($new['_deleted'])) {
                return null;
            }

            $item = new Item($this->attributes($new, $user));
            $item->id = $new['id'];
            $item->shopping_list_id = $listId;
            $item->creator()->associate($user);
            $item->save();

            return null;
        }

        if ($item->trashed() || $this->isConflict($item, $assumed)) {
            return $this->document($item, $user);
        }

        $item->version = $this->nextVersion($item, $new);

        if (! empty($new['_deleted'])) {
            $item->save();
            $item->delete();

            return null;
        }

        $item->fill($this->attributes($new, $user, $item))->save();

        return null;
    }

    /**
     * @throws RetryLaterException when the list was created offline and not pushed yet
     */
    private function canAccessList(User $user, string $listId): bool
    {
        if (! ShoppingList::withTrashed()->whereKey($listId)->exists()) {
            throw new RetryLaterException("Unknown shopping list {$listId}.");
        }

        return $user->accessibleListIds()->whereKey($listId)->exists();
    }

    /**
     * @param  array<string, mixed>  $doc
     * @return array<string, mixed>
     */
    private function attributes(array $doc, User $user, ?Item $item = null): array
    {
        // Only images of own products (or the one the item already has), so nobody gets
        // access to a foreign image by pushing its id.
        $image = $doc['image'] ?? null;
        if ($image !== null && $image !== $item?->image
            && ! Product::where('image', $image)->where('owner_id', $user->id)->exists()) {
            $image = $item?->image;
        }

        // Clients from before the shops list send `store`, and no recipes: keep what the item has.
        $stores = array_key_exists('stores', $doc) ? $doc['stores'] : (array_key_exists('store', $doc)
            ? array_filter([$doc['store']])
            : $item?->stores);
        $recipes = array_key_exists('recipes', $doc) ? $this->recipes($doc['recipes'] ?? [], $user, $item) : $item?->recipes;

        return [
            'image' => $image,
            'stores' => $stores ? array_values(array_unique(array_map('trim', $stores))) : null,
            'note' => $doc['note'] ?? null,
            'recipes' => $recipes ?: null,
            'name' => $doc['name'],
            'amount' => $doc['amount'] ?? null,
            'unit' => $doc['unit'] ?? null,
            'done' => (bool) ($doc['done'] ?? false),
            'position' => $doc['position'] ?? null,
        ];
    }

    /**
     * Recipes of an item, `key` links a saved recipe (planned_recipes id, Menüplan tab). Kept are
     * keys the item has, own recipes, ones already linked in the user's lists (moved items) and the
     * ones of the user's recipe week plans (`recipe.key` or the entry id, MealEntry::keysIn),
     * so nobody gets read access to a foreign recipe by pushing its id. Clients from before the
     * links send no key: the item's link of the same recipe stays.
     *
     * @param  list<array{name: string, url?: ?string, key?: ?string}>  $recipes
     * @return list<array{name: string, url: ?string, key: ?string}>
     */
    private function recipes(array $recipes, User $user, ?Item $item): array
    {
        $known = array_values(array_filter($item?->recipes ?? [], fn (array $recipe) => filled($recipe['key'] ?? null)));
        $pushed = array_values(array_diff(array_unique(array_filter(array_column($recipes, 'key'))), array_column($known, 'key')));
        $allowed = [
            ...array_column($known, 'key'),
            ...PlannedRecipe::whereIn('id', $pushed)->where('user_id', $user->id)->pluck('id'),
            ...PlannedRecipe::linkedInListsOf($user, $pushed),
            // Recipes of the user's week plans (also saved by another member, or entries without saved recipe).
            ...MealEntry::keysIn($user, $pushed),
        ];

        return array_map(function (array $recipe) use ($known, $allowed) {
            $url = $recipe['url'] ?? null;
            $key = $recipe['key'] ?? null;
            foreach ($key === null ? $known : [] as $each) {
                if ($each['name'] === $recipe['name'] && ($each['url'] ?? null) === $url) {
                    $key = $each['key'];
                }
            }

            return ['name' => $recipe['name'], 'url' => $url, 'key' => in_array($key, $allowed, true) ? $key : null];
        }, $recipes);
    }
}
