<?php

namespace App\Http\Controllers;

use App\Models\MealEntry;
use App\Models\ProductCode;
use App\Models\ShoppingList;
use App\Recipes\RecipeServings;
use App\Support\Gtin;
use App\Support\ProductCategories;
use App\Sync\ItemResource;
use App\Sync\ListResource;
use App\Sync\MealEntryResource;
use App\Sync\MealPlanResource;
use App\Sync\ProductCodeResource;
use App\Sync\ProductResource;
use App\Sync\RetryLaterException;
use App\Sync\StandardCodeResource;
use App\Sync\StoreResource;
use App\Sync\SyncResource;
use App\Sync\UnitResource;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Validation\Rule;

class SyncController extends Controller
{
    /**
     * @var array<string, class-string<SyncResource>>
     */
    private const RESOURCES = [
        'lists' => ListResource::class,
        'items' => ItemResource::class,
        'products' => ProductResource::class,
        'units' => UnitResource::class,
        'stores' => StoreResource::class,
        'mealplans' => MealPlanResource::class,
        'mealentries' => MealEntryResource::class,
        'productcodes' => ProductCodeResource::class,
        // Public, read only (pull only on the client; pushes get the server documents back).
        'standardcodes' => StandardCodeResource::class,
    ];

    /** Product codes: rows per push and pushes per minute and user (a device pushes 50 rows at a time). */
    public const CODE_PUSH_ROWS = 100;

    public const CODE_PUSHES_PER_MINUTE = 120;

    public function pull(Request $request, string $collection): JsonResponse
    {
        $validated = $request->validate([
            'updated_at' => ['nullable', 'date_format:Y-m-d H:i:s.v'],
            'id' => ['nullable', 'string', 'max:64'],
            'limit' => ['nullable', 'integer', 'min:1', 'max:500'],
        ]);

        return response()->json($this->resource($collection)->pull(
            $request->user(),
            $validated,
            (int) ($validated['limit'] ?? 100),
        ));
    }

    public function push(Request $request, string $collection): JsonResponse
    {
        $resource = $this->resource($collection);
        if ($collection === 'productcodes') {
            abort_if(count($request->json()->all()) > self::CODE_PUSH_ROWS, 413);
            $key = 'sync-codes:'.$request->user()->id;
            abort_if(RateLimiter::tooManyAttempts($key, self::CODE_PUSHES_PER_MINUTE), 429);
            RateLimiter::hit($key, 60);
        }
        $rows = $request->validate(match ($collection) {
            'mealentries' => $this->mealEntryRules(),
            'productcodes' => $this->productCodeRules(),
            'standardcodes' => $this->standardCodeRules(),
            default => $this->catalogRules(),
        });

        abort_if(count($rows) > 500, 413);

        try {
            return response()->json($resource->push($request->user(), array_values($rows)));
        } catch (RetryLaterException $e) {
            return response()->json(['message' => $e->getMessage()], 409);
        }
    }

    /**
     * Lists, items, products, units and shops.
     *
     * @return array<string, mixed>
     */
    private function catalogRules(): array
    {
        return [
            '*' => ['array'],
            '*.assumedMasterState' => ['nullable', 'array'],
            '*.newDocumentState' => ['required', 'array'],
            '*.newDocumentState.id' => ['required', 'uuid'],
            '*.newDocumentState._deleted' => ['boolean'],
            '*.newDocumentState.version' => ['nullable', 'integer', 'min:1'],
            '*.newDocumentState.name' => ['required_unless:*.newDocumentState._deleted,true', 'nullable', 'string', 'max:255'],
            '*.newDocumentState.shopping_list_id' => ['nullable', 'uuid'],
            '*.newDocumentState.amount' => ['nullable', 'numeric', 'min:0', 'max:9999999'],
            '*.newDocumentState.unit' => ['nullable', 'string', 'max:255'],
            // Clients from before the shops list (one code).
            '*.newDocumentState.store' => ['nullable', 'string', 'max:10'],
            '*.newDocumentState.stores' => ['nullable', 'array', 'max:20'],
            '*.newDocumentState.stores.*' => ['string', 'max:255'],
            '*.newDocumentState.recipes' => ['nullable', 'array', 'max:20'],
            '*.newDocumentState.recipes.*.name' => ['required', 'string', 'max:255'],
            '*.newDocumentState.recipes.*.url' => ['nullable', 'url:https,http', 'max:2048'],
            // Saved recipe (planned_recipes id), clients from before the links send none.
            '*.newDocumentState.recipes.*.key' => ['nullable', 'uuid'],
            '*.newDocumentState.code' => ['nullable', 'string', 'max:10'],
            // Own images only (StoreResource keeps nothing else, e.g. the file name of a standard shop).
            '*.newDocumentState.icon' => ['nullable', 'string', 'max:'.StoreResource::ICON_MAX],
            '*.newDocumentState.note' => ['nullable', 'string', 'max:255'],
            '*.newDocumentState.done' => ['nullable', 'boolean'],
            '*.newDocumentState.position' => ['nullable', 'numeric'],
            '*.newDocumentState.item_sort' => ['nullable', Rule::in(PreferenceController::ITEM_SORTS)],
            // Lists: shopping or pantry, clients from before the pantry lists send none.
            '*.newDocumentState.kind' => ['nullable', Rule::in(ShoppingList::KINDS)],
            '*.newDocumentState.image' => ['nullable', 'uuid'],
            // Products: category key, clients from before the categories send none.
            '*.newDocumentState.category' => ['nullable', Rule::in(ProductCategories::keys())],
        ];
    }

    /**
     * Product codes (ProductCodeResource): a gtin is normalised on the device (App\Support\Gtin,
     * resources/js/barcodes.js) and must be 14 digits with a correct check digit.
     *
     * @return array<string, mixed>
     */
    private function productCodeRules(): array
    {
        $doc = '*.newDocumentState.';
        $live = 'required_unless:*.newDocumentState._deleted,true';

        return [
            '*' => ['array'],
            '*.assumedMasterState' => ['nullable', 'array'],
            '*.newDocumentState' => ['required', 'array'],
            $doc.'id' => ['required', 'uuid'],
            $doc.'_deleted' => ['boolean'],
            $doc.'version' => ['nullable', 'integer', 'min:1'],
            $doc.'kind' => [$live, 'nullable', Rule::in(Gtin::KINDS)],
            $doc.'code' => [$live, 'nullable', 'string', 'max:'.Gtin::OTHER_MAX, function (string $attribute, mixed $value, \Closure $fail) {
                $kind = request()->input(str_replace('.code', '.kind', $attribute));
                if ($kind === 'gtin' && ! Gtin::isGtin14((string) $value)) {
                    $fail(__('The code is not a valid GTIN.'));
                }
            }],
            $doc.'format' => ['nullable', 'string', 'max:20', 'regex:/^[a-z0-9_]+$/'],
            $doc.'product_name' => [$live, 'nullable', 'string', 'max:255'],
            $doc.'store' => ['nullable', 'string', 'max:255'],
            $doc.'match' => ['nullable', Rule::in(ProductCode::MATCHES)],
        ];
    }

    /**
     * Standard product codes (StandardCodeResource): read only, every row is answered with the server document; the
     * fields are validated like any synced field anyway.
     *
     * @return array<string, mixed>
     */
    private function standardCodeRules(): array
    {
        $doc = '*.newDocumentState.';

        return [
            '*' => ['array'],
            '*.assumedMasterState' => ['nullable', 'array'],
            '*.newDocumentState' => ['required', 'array'],
            $doc.'id' => ['required', 'uuid'],
            $doc.'_deleted' => ['boolean'],
            $doc.'version' => ['nullable', 'integer', 'min:1'],
            $doc.'code' => ['nullable', 'string', 'max:14'],
            $doc.'product_name' => ['nullable', 'string', 'max:255'],
            $doc.'brand' => ['nullable', 'string', 'max:255'],
            $doc.'source' => ['nullable', 'string', 'max:64'],
        ];
    }

    /**
     * Entries of the recipe week plans (MealEntryResource): a title instead of a name, the recipe snapshot
     * (MealEntry::RECIPE_FIELDS, capped by MealEntry::snapshot()).
     *
     * @return array<string, mixed>
     */
    private function mealEntryRules(): array
    {
        $doc = '*.newDocumentState.';
        $recipe = $doc.'recipe.';

        return [
            '*' => ['array'],
            '*.assumedMasterState' => ['nullable', 'array'],
            '*.newDocumentState' => ['required', 'array'],
            $doc.'id' => ['required', 'uuid'],
            $doc.'_deleted' => ['boolean'],
            $doc.'version' => ['nullable', 'integer', 'min:1'],
            $doc.'meal_plan_id' => ['required_unless:*.newDocumentState._deleted,true', 'nullable', 'uuid'],
            $doc.'state' => ['nullable', Rule::in(MealEntry::STATES)],
            $doc.'date' => ['nullable', 'date_format:Y-m-d'],
            $doc.'meal' => ['nullable', Rule::in(MealEntry::MEALS)],
            // Persons = wanted servings; yields (46 Stück) are multiples of the recipe, up to 1000.
            $doc.'persons' => ['nullable', 'integer', 'min:1', 'max:1000'],
            $doc.'kind' => ['nullable', Rule::in(MealEntry::KINDS)],
            $doc.'title' => ['required_unless:*.newDocumentState._deleted,true', 'nullable', 'string', 'max:255'],
            $doc.'list_added_at' => ['nullable', 'integer', 'min:0'],
            $doc.'position' => ['nullable', 'numeric'],
            $doc.'recipe' => ['nullable', 'array'],
            $recipe.'source' => ['nullable', 'in:recipes,ai,custom'],
            $recipe.'recipe_id' => ['nullable', 'integer', 'min:1'],
            $recipe.'url' => ['nullable', 'string', 'max:2048', 'url:http,https'],
            // The saved recipe (planned_recipes id) list items link to, and the planner's key of it.
            $recipe.'key' => ['nullable', 'string', 'max:64'],
            $recipe.'suggestion_key' => ['nullable', 'string', 'max:100'],
            $recipe.'servings' => ['nullable', 'numeric', 'min:0', 'max:1000'],
            $recipe.'recipe_servings' => ['nullable', 'numeric', 'min:0', 'max:100000'],
            $recipe.'serving_type' => ['nullable', 'string', 'max:100'],
            $recipe.'servings_unit' => ['nullable', 'string', 'max:100'],
            $recipe.'servings_kind' => ['nullable', Rule::in(RecipeServings::KINDS)],
            $recipe.'portions_per_batch' => ['nullable', 'numeric', 'min:0', 'max:10000'],
            $recipe.'base_servings' => ['nullable', 'numeric', 'min:0', 'max:1000'],
            $recipe.'servings_checked' => ['nullable', 'boolean'],
            $recipe.'ingredients' => ['nullable', 'array', 'max:100'],
            $recipe.'ingredients.*' => ['array'],
            // Every field of an ingredient needs its own rule: validated() keeps only the validated keys of nested
            // arrays (without these two, amounts and units were dropped and the pull removed them on every device).
            $recipe.'ingredients.*.name' => ['required', 'string', 'max:255'],
            $recipe.'ingredients.*.amount' => ['nullable', 'numeric', 'min:0', 'max:9999999'],
            $recipe.'ingredients.*.unit' => ['nullable', 'string', 'max:255'],
            $recipe.'instructions' => ['nullable', 'string', 'max:20000'],
            $recipe.'reason' => ['nullable', 'string', 'max:1000'],
            $recipe.'category' => ['nullable', 'string', 'max:50'],
            $recipe.'complexity' => ['nullable', 'string', 'max:20'],
            ...collect(['uses_offers', 'uses_pantry', 'uses_season'])->flatMap(fn (string $field) => [
                $recipe.$field => ['nullable', 'array', 'max:50'],
                $recipe.$field.'.*' => ['string', 'max:255'],
            ])->all(),
        ];
    }

    private function resource(string $collection): SyncResource
    {
        abort_unless(isset(self::RESOURCES[$collection]), 404);

        return app(self::RESOURCES[$collection]);
    }
}
