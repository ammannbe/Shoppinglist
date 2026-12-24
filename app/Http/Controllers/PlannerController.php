<?php

namespace App\Http\Controllers;

use App\Ai\AiAccess;
use App\Ai\AiException;
use App\Ai\AiRateLimit;
use App\Ai\Assistant;
use App\Http\Requests\PlannerListRequest;
use App\Http\Requests\PlannerRecipeItemsRequest;
use App\Http\Requests\PlannerSuggestionsRequest;
use App\Models\Offer;
use App\Models\PlannedRecipe;
use App\Offers\OfferSelection;
use App\Recipes\RecipeIngredients;
use App\Recipes\RecipesClient;
use App\Recipes\RecipeServings;
use App\Recipes\RecipesException;
use App\Support\FoodNames;
use App\Support\Seasons;
use Carbon\Exceptions\InvalidFormatException;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Arr;
use Illuminate\Support\Carbon;
use Illuminate\Support\Str;

/**
 * Week planner: offers and pantry are read by the AI, recipes come from the connected
 * recipe app and/or the AI, the result is a shopping list the client stores locally.
 * Stateless: the client sends the pantry back with every step; the offers are resolved by the
 * server (App\Offers\OfferSelection) unless a cached old client sends them.
 */
class PlannerController extends Controller
{
    public function __construct(private Assistant $assistant, private RecipesClient $recipes) {}

    public function offers(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'file' => ['nullable', 'required_without:text', 'file', 'mimetypes:image/jpeg,image/png,image/webp,image/heic,application/pdf', 'max:20480'],
            'text' => ['nullable', 'required_without:file', 'string', 'max:20000'],
            // Share the offers with all users (default for clients that do not send it).
            'share' => ['sometimes', 'boolean'],
        ]);
        $user = $request->user();
        $shared = $request->boolean('share', true);
        // Offers of a regional shop without a region in the material are the user's region's
        // (shop pages show the offers of the region chosen there).
        $regions = (array) ($user->preferences['regions'] ?? []);

        // The offers are saved in the pool (#/offers), the planner gets them with their ids.
        return $this->answer(fn () => ['offers' => array_map(
            fn (array $offer) => OfferController::save($user, [
                ...$offer,
                'region' => $offer['region'] ?? $regions[$offer['store'] ?? ''] ?? null,
                'shared' => $shared,
            ])->toClient($user),
            $this->assistant->for($user)->readOffers($request->file('file'), $validated['text'] ?? null, $this->language()),
        )]);
    }

    public function pantry(Request $request): JsonResponse
    {
        $request->validate([
            'photos' => ['required', 'array', 'min:1', 'max:6'],
            'photos.*' => ['file', 'mimetypes:image/jpeg,image/png,image/webp,image/heic', 'max:10240'],
        ]);

        return $this->answer(fn () => ['items' => $this->assistant->for($request->user())->readPantry($request->file('photos'), $this->language())]);
    }

    public function suggestions(PlannerSuggestionsRequest $request): JsonResponse
    {
        $data = $request->validated();
        $user = $request->user();
        [$offers, $paging] = self::offersOf($data, $user, (int) ($data['offers_page'] ?? 0));
        $pantry = $data['pantry'] ?? [];

        return $this->answer(function () use ($data, $offers, $paging, $pantry, $user) {
            $month = Seasons::month();
            [$candidates, $urls, $warning, $foods] = $this->candidates($user, $offers, $pantry, $month);
            $seasonal = Seasons::names($month, $foods);
            // Shown, planned or rejected recipes are not offered again.
            $excludedIds = [...$data['exclude']['recipe_ids'] ?? [], ...$data['rejected']['recipe_ids'] ?? []];
            $candidates = array_values(array_filter($candidates, fn (array $candidate) => ! in_array($candidate['id'], $excludedIds, true)));
            // Servings go to the client, not to the AI.
            $servingsOf = array_column($candidates, 'servings', 'id');
            $candidates = array_map(fn (array $candidate) => Arr::except($candidate, 'servings'), $candidates);
            $rejected = array_values(array_unique($data['rejected']['names'] ?? []));
            $result = $this->assistant->for($user)->suggest(
                $offers, $pantry, $candidates, (int) $data['servings'], (int) $data['count'],
                (bool) $data['ideas'] || $candidates === [], $data['wishes'] ?? null, $this->language(),
                $this->vocabulary($user), $data['exclude']['names'] ?? [], $seasonal, $rejected,
            );
            // An idea named like one shown or rejected (the AI may repeat itself) is left out.
            $known = array_map(fn (string $name) => mb_strtolower(trim($name)), [...$data['exclude']['names'] ?? [], ...$rejected]);
            $result['ideas'] = array_values(array_filter($result['ideas'], fn (array $idea) => ! in_array(mb_strtolower(trim((string) ($idea['name'] ?? ''))), $known, true)));
            $names = array_column($candidates, 'name', 'id');
            $seasonOf = array_column($candidates, 'season', 'id');

            $suggestions = [
                ...array_map(fn (array $pick) => [
                    'key' => 'recipe-'.$pick['recipe_id'],
                    'source' => 'recipes',
                    'recipe_id' => $pick['recipe_id'],
                    'name' => $names[$pick['recipe_id']],
                    'url' => $urls[$pick['recipe_id']] ?? null,
                    'reason' => $pick['reason'],
                    'uses_offers' => $pick['uses_offers'],
                    'uses_pantry' => $pick['uses_pantry'],
                    'uses_season' => $seasonOf[$pick['recipe_id']] ?? [],
                    // Servings of the recipe app: the user checks them before planning.
                    ...$servingsOf[$pick['recipe_id']] ?? [],
                ], $result['picks']),
                // Unique keys: "suggest more" appends to the shown suggestions.
                ...array_map(fn (array $idea) => [
                    'key' => 'idea-'.Str::uuid7(),
                    'source' => 'ai',
                    ...$idea,
                    'uses_season' => Seasons::among(array_column($idea['ingredients'] ?? [], 'name'), $seasonal),
                ], $result['ideas']),
            ];

            // Not saved: the user saves the ones to keep (POST /planned-recipes), the ones a list is built from are saved then.
            // `recipe_app`: the device updates its connection state (it may have ended meanwhile).
            // `offers_page`: the page of the user's offers used (null: none paged), the device asks for the
            // next one with «Weitere suchen»; `offers_wrapped`: all pages were used, this one is the first again.
            return [
                'suggestions' => $suggestions, 'warning' => $warning, 'recipe_app' => RecipesClient::state($user),
                'offers_page' => $paging['page'] ?? null, 'offers_pages' => $paging['pages'] ?? null, 'offers_wrapped' => $paging['wrapped'] ?? false,
            ];
        });
    }

    public function list(PlannerListRequest $request): JsonResponse
    {
        $data = $request->validated();
        $user = $request->user();
        $data['offers'] = self::offersOf($data, $user)[0];

        return $this->answer(function () use ($data, $user) {
            // Typed dishes sent without ingredients (older clients) use the ones saved for them.
            $typed = PlannedRecipe::where('user_id', $user->id)->where('source', 'custom')
                ->whereIn('key', array_filter(array_column($data['recipes'], 'key')))->get()
                ->mapWithKeys(fn (PlannedRecipe $recipe) => [$recipe->key => $recipe->data['ingredients'] ?? []])->all();
            $recipes = [];
            $loaded = [];
            foreach ($data['recipes'] as $index => $recipe) {
                if ($recipe['source'] === 'recipes') {
                    try {
                        // Scaled from the base the user confirmed (older clients: by the recipe app's servings).
                        $details = RecipeServings::load(
                            $this->recipes, $user, (int) $recipe['recipe_id'], (float) $recipe['servings'],
                            isset($recipe['base_servings']) ? (float) $recipe['base_servings'] : null,
                            isset($recipe['recipe_servings']) ? (float) $recipe['recipe_servings'] : null,
                        );
                    } catch (RecipesException $e) {
                        throw new AiException(RecipesClient::connected($user)
                            ? __('The recipes of :name could not be loaded.', ['name' => config('services.recipes.name')])
                            : $this->reconnectMessage($user), previous: $e);
                    }
                    $loaded[$index] = $details['ingredients'] ?? [];
                    // The recipe app's current servings data is saved with the recipe.
                    $data['recipes'][$index] = [...$data['recipes'][$index], ...RecipeServings::info($details)];
                    $recipes[$index] = ['name' => $details['name'] ?? $recipe['name'], 'servings' => $recipe['servings']];
                } else {
                    $recipes[$index] = ['name' => $recipe['name'], 'servings' => $recipe['servings'], 'ingredients' => ($recipe['ingredients'] ?? []) ?: ($typed[$recipe['key'] ?? ''] ?? [])];
                }
            }

            foreach (RecipeIngredients::unify($loaded) as $index => $ingredients) {
                $recipes[$index]['ingredients'] = $ingredients;
            }

            // The items name the recipes as the AI got them: the suggestion's name again (the
            // client links the items to the saved recipes by it).
            $names = [];
            foreach ($recipes as $index => $recipe) {
                $names[mb_strtolower($recipe['name'])] = $data['recipes'][$index]['name'];
            }
            $items = array_map(fn (array $item) => [
                ...$item,
                'recipes' => array_values(array_unique(array_map(fn (string $name) => $names[mb_strtolower($name)] ?? $name, $item['recipes'] ?? []))),
            ], $this->assistant->for($user)->shoppingList(array_values($recipes), $data['offers'] ?? [], $data['pantry'] ?? [], $this->language()));

            // The recipes are saved (Menüplan tab), own recipes with the ingredients loaded above.
            // They stay planned: they are on a list once the client added the items (POST
            // /planned-recipes/used). Recipes without key (older clients) are not saved.
            $saving = array_filter($data['recipes'], fn (array $recipe) => filled($recipe['key'] ?? null));
            foreach (array_keys($saving) as $index) {
                if (isset($loaded[$index])) {
                    $saving[$index]['ingredients'] = RecipeIngredients::forSaving($loaded[$index]);
                }
            }
            $saved = PlannedRecipe::remember($user, array_values($saving));

            return [
                'items' => $items,
                // Ids of the saved recipes: the items link to them (`items.recipes[].key`).
                'recipes' => array_map(fn (array $recipe, PlannedRecipe $planned) => ['key' => $recipe['key'], 'id' => $planned->id], array_values($saving), $saved),
            ];
        });
    }

    /**
     * Ingredients of one recipe for the plan sheet («Auf Liste …»), scaled to `servings`, without the
     * AI (fast): own recipes from the recipe app (RecipeServings::load, the confirmed base), AI ideas
     * and typed dishes from the sent ingredients (scaled from `ingredients_servings`). A typed dish
     * without ingredients is saved (not planned) and gets them created once (the only AI call here,
     * needs the AI feature and counts against its own hourly limit). Each ingredient gets the shop and
     * the note of the best matching offer of the user (OfferSelection, FoodNames like `uses_offers`)
     * and `at_home` when its name is among the sent Vorrat names.
     */
    public function recipeItems(PlannerRecipeItemsRequest $request): JsonResponse
    {
        $data = $request->validated();
        $user = $request->user();
        $wanted = (float) $data['servings'];
        $answer = ['servings' => $wanted + 0];

        if ($data['source'] === 'recipes') {
            if (! RecipesClient::connected($user)) {
                return $this->notConnected($user);
            }
            try {
                $details = RecipeServings::load(
                    $this->recipes, $user, (int) $data['recipe_id'], $wanted,
                    isset($data['base_servings']) ? (float) $data['base_servings'] : null,
                    isset($data['recipe_servings']) ? (float) $data['recipe_servings'] : null,
                );
            } catch (RecipesException|ConnectionException $e) {
                report($e);
                if (! RecipesClient::connected($user)) {
                    return $this->notConnected($user);
                }

                return response()->json(['message' => __('The recipes of :name could not be loaded.', ['name' => config('services.recipes.name')]), 'recipe_app' => RecipesClient::state($user)], 502);
            }
            $ingredients = RecipeIngredients::unify([$details['ingredients'] ?? []])[0];
            // The recipe app's current servings data (the sheet's servings check uses it).
            $answer['servings_info'] = RecipeServings::info($details);
            $answer['recipe_app'] = RecipesClient::state($user);
        } else {
            $ingredients = $data['ingredients'] ?? [];
            $base = (float) ($data['ingredients_servings'] ?? $data['servings']);
            if ($ingredients === [] && $data['source'] === 'custom') {
                $saved = $this->typedDish($user, $data, $wanted);
                if ($saved instanceof JsonResponse) {
                    return $saved;
                }
                $ingredients = $saved->data['ingredients'] ?? [];
                $base = (float) ($saved->servings ?: $wanted);
                $answer['recipe'] = $saved->toClient();
            }
            $factor = $base > 0 ? $wanted / $base : 1.0;
            $ingredients = array_map(fn (array $ingredient) => [
                'name' => $ingredient['name'],
                'amount' => is_numeric($ingredient['amount'] ?? null) ? round($ingredient['amount'] * $factor, 2) : null,
                'unit' => $ingredient['unit'] ?? null,
            ], $ingredients);
        }

        $answer['items'] = $this->sheetItems($user, $ingredients, $data['pantry'] ?? [], $data['use_offers'] ?? true);

        return response()->json($answer);
    }

    /**
     * The saved typed dish of the plan sheet (saved by its key if it is not yet, not planned) with
     * ingredients and preparation, created by the AI once (like dishDetails). Refused without the AI
     * feature or beyond the hourly limit (the response is returned).
     *
     * @param  array<string, mixed>  $data
     */
    private function typedDish($user, array $data, float $wanted): PlannedRecipe|JsonResponse
    {
        abort_if(blank($data['key'] ?? null) || ! str_starts_with($data['key'], 'custom-'), 422, __('Only own dishes get their details created.'));
        // The dish saved by its key, else the same dish typed before (every typed dish gets a new key on
        // the device): no second row and no second AI request for it.
        $saved = PlannedRecipe::where('user_id', $user->id)->where('key', $data['key'])->first()
            ?? $this->typedBefore($user, $data['name']);
        if ($saved !== null && ! empty($saved->data['ingredients'])) {
            return $saved;
        }
        if (AiAccess::locked($user)) {
            return response()->json(['message' => __('The AI features are not enabled for your account.'), 'feature' => AiAccess::FEATURE], 403);
        }
        // The same budget as the planner's AI routes (throttle:ai, the same limiter key).
        if (! AiRateLimit::attempt($user)) {
            return response()->json(['message' => __('Too many requests. Please try again later.')], 429);
        }
        $saved ??= PlannedRecipe::remember($user, [['source' => 'custom', 'key' => $data['key'], 'name' => $data['name'], 'servings' => max(1, round($wanted))]])[0];

        $created = $this->answer(function () use ($saved, $user) {
            $details = $this->assistant->for($user)->dishDetails($saved->name, max(1, (int) ($saved->servings ?: 4)), $this->language());
            if ($details['ingredients'] === [] || $details['instructions'] === '') {
                throw new AiException('The AI answer could not be read.');
            }
            $saved->refresh();
            $saved->data = [...$saved->data ?? [], ...$details];
            $saved->save();

            return [];
        });

        return $created->getStatusCode() === 200 ? $saved : $created;
    }

    /**
     * A typed dish of the user with the same name (case-insensitive), the one with ingredients first.
     */
    private function typedBefore($user, string $name): ?PlannedRecipe
    {
        $name = mb_strtolower(trim($name));

        // Max. PlannedRecipe::LIMIT rows per user; compared here, the same in MariaDB and SQLite.
        return PlannedRecipe::where('user_id', $user->id)->where('source', 'custom')->latest('updated_at')->get()
            ->filter(fn (PlannedRecipe $recipe) => mb_strtolower(trim($recipe->name)) === $name)
            ->sortByDesc(fn (PlannedRecipe $recipe) => ! empty($recipe->data['ingredients']))
            ->first();
    }

    /**
     * Items of the plan sheet: amounts rounded to what one buys, the shop and note of the best
     * matching offer (ranked like the AI budget: highest discount first), `at_home` for Vorrat names.
     *
     * @param  list<array<string, mixed>>  $ingredients  name, amount, unit
     * @param  list<string>  $pantry
     * @return list<array<string, mixed>>
     */
    private function sheetItems($user, array $ingredients, array $pantry, bool $useOffers): array
    {
        $offers = $useOffers ? OfferSelection::ranked(OfferSelection::for($user)->offers())->values() : collect();
        $offerNames = $offers->pluck('name')->all();
        $items = [];
        foreach ($ingredients as $ingredient) {
            $name = mb_substr(trim((string) ($ingredient['name'] ?? '')), 0, 255);
            if ($name === '') {
                continue;
            }
            $unit = filled($ingredient['unit'] ?? null) ? mb_substr((string) $ingredient['unit'], 0, 50) : null;
            $index = FoodNames::firstMatch($name, $offerNames);
            $offer = $index === null ? null : $offers[$index];
            $items[] = [
                'name' => $name,
                'amount' => $this->assistant->roundForShopping(is_numeric($ingredient['amount'] ?? null) ? $ingredient['amount'] + 0 : null, $unit),
                'unit' => $unit,
                'store' => $offer?->store,
                'note' => $offer ? Offer::note([...$offer->only(['name', 'brand', 'price', 'regular_price', 'discount']), 'valid_until' => $offer->valid_until?->format('Y-m-d')], $name) : null,
                'offer' => $offer?->name,
                'at_home' => FoodNames::firstMatch($name, $pantry) !== null,
            ];
        }

        return $items;
    }

    /**
     * Ingredients and preparation of a typed dish (`custom`, step 3), created by the AI once and
     * saved on the planned recipe: the dialog shows them, building the list uses them. A dish that
     * has both already is returned without asking the AI again.
     */
    public function dishDetails(Request $request, PlannedRecipe $plannedRecipe): JsonResponse
    {
        abort_unless($plannedRecipe->user_id === $request->user()->id, 404);
        abort_unless($plannedRecipe->source === 'custom', 422, __('Only own dishes get their details created.'));

        if ($plannedRecipe->hasDetails()) {
            return response()->json(['recipe' => $plannedRecipe->toClient()]);
        }

        return $this->answer(function () use ($plannedRecipe, $request) {
            $details = $this->assistant->for($request->user())->dishDetails($plannedRecipe->name, max(1, (int) ($plannedRecipe->servings ?: 4)), $this->language());
            if ($details['ingredients'] === [] || $details['instructions'] === '') {
                throw new AiException('The AI answer could not be read.');
            }
            // Saved on the current row (it may have changed while the AI was writing).
            $plannedRecipe->refresh();
            $plannedRecipe->data = [...$plannedRecipe->data ?? [], ...$details];
            $plannedRecipe->save();

            return ['recipe' => $plannedRecipe->toClient()];
        });
    }

    /**
     * Own recipes of the recipe app by name, to plan one by hand (step 3). Same shape as the
     * suggestions of the recipe app, so the client plans them with POST /planned-recipes.
     */
    public function searchRecipes(Request $request): JsonResponse
    {
        $data = $request->validate(['query' => ['required', 'string', 'min:2', 'max:100']]);
        $user = $request->user();
        $name = config('services.recipes.name');

        if (! RecipesClient::connected($user)) {
            return $this->notConnected($user);
        }

        try {
            $found = $this->recipes->post($user, '/api/recipes/search', ['query' => trim($data['query']), 'limit' => 20])['data'] ?? [];
        } catch (RecipesException|ConnectionException $e) {
            report($e);
            if (! RecipesClient::connected($user)) {
                return $this->notConnected($user);
            }

            return response()->json(['message' => __('The recipes of :name could not be loaded.', ['name' => $name])], 502);
        }

        return response()->json(['recipes' => array_values(array_map(fn (array $recipe) => [
            'key' => 'recipe-'.$recipe['id'],
            'source' => 'recipes',
            'recipe_id' => $recipe['id'],
            'name' => $recipe['name'],
            'url' => $recipe['url'] ?? null,
            ...RecipeServings::info($recipe),
        ], array_filter($found, fn ($recipe) => is_array($recipe) && isset($recipe['id'], $recipe['name']))))]);
    }

    /**
     * Hand an AI recipe idea to the recipe app as a draft. The user checks and imports it there
     * (matching foods, units and the category), so nothing is created without a person.
     * An idea with a key is saved first if it is not yet (Menüplan tab), so the import link is kept.
     */
    public function saveRecipe(Request $request): JsonResponse
    {
        $data = $request->validate([
            // Saved entry of the idea (gets the import link, saved now if it is not yet).
            'key' => ['nullable', 'string', 'max:100', 'regex:/^idea-[A-Za-z0-9-]+$/'],
            'name' => ['required', 'string', 'max:100'],
            'servings' => ['required', 'integer', 'min:1', 'max:100'],
            'category' => ['nullable', 'string', 'max:50'],
            'complexity' => ['nullable', 'string', 'max:20'],
            'instructions' => ['required', 'string', 'max:20000'],
            'ingredients' => ['required', 'array', 'min:1', 'max:100'],
            'ingredients.*.name' => ['required', 'string', 'max:50'],
            'ingredients.*.amount' => ['nullable', 'numeric', 'min:0'],
            'ingredients.*.unit' => ['nullable', 'string', 'max:20'],
            // Only kept when the idea is saved here.
            'reason' => ['nullable', 'string', 'max:1000'],
            ...collect(['uses_offers', 'uses_pantry', 'uses_season'])->flatMap(fn (string $field) => [
                $field => ['nullable', 'array', 'max:50'],
                $field.'.*' => ['string', 'max:255'],
            ])->all(),
        ]);
        $user = $request->user();

        try {
            $result = $this->recipes->post($user, '/api/recipe-drafts', [
                'name' => $data['name'],
                // Required by the import format; an unknown category is matched in the import wizard.
                'category' => filled($data['category'] ?? null) ? $data['category'] : __('Recipe ideas'),
                'complexity' => in_array($data['complexity'] ?? null, Assistant::COMPLEXITIES, true) ? $data['complexity'] : 'normal',
                'servings' => $data['servings'],
                'instructions' => $data['instructions'],
                'ingredients' => array_map(fn (array $i) => ['amount' => $i['amount'] ?? null, 'unit' => $i['unit'] ?? null, 'food' => $i['name']], $data['ingredients']),
            ]);
        } catch (RecipesException $e) {
            report($e);
            if (! RecipesClient::connected($user)) {
                return $this->notConnected($user);
            }

            return response()->json(['message' => __('The recipe could not be handed over to :name.', ['name' => config('services.recipes.name')])], 502);
        }

        $url = $result['data']['url'] ?? null;
        $saved = null;
        if (filled($data['key'] ?? null) && $url !== null) {
            $saved = PlannedRecipe::where('user_id', $user->id)->where('key', $data['key'])->first()
                ?? PlannedRecipe::remember($user, [[...$data, 'source' => 'ai']])[0];
            // The draft id: once imported there, the entry becomes the own recipe (RecipeDrafts).
            $draftId = $result['data']['id'] ?? null;
            $saved->update([
                'draft_url' => $url,
                'draft_id' => is_string($draftId) && Str::isUuid($draftId) ? $draftId : null,
                'draft_expires_at' => $this->draftExpiry($result['data']['expires_at'] ?? null),
            ]);
        }

        return response()->json(['url' => $url, 'recipe' => $saved?->toClient()]);
    }

    /** Expiry of a draft as sent by the recipe app (24 h if missing or invalid). */
    private function draftExpiry(mixed $value): Carbon
    {
        try {
            return is_string($value) && $value !== '' ? Carbon::parse($value) : now()->addDay();
        } catch (InvalidFormatException) {
            return now()->addDay();
        }
    }

    /**
     * Categories, units and complexities of the recipe app, so AI ideas fit its import.
     *
     * @return array{categories?: list<string>, units?: list<string>, complexities?: list<string>}|null
     */
    private function vocabulary($user): ?array
    {
        if (! RecipesClient::connected($user)) {
            return null;
        }

        try {
            return $this->recipes->get($user, '/api/vocabulary')['data'] ?? null;
        } catch (RecipesException|ConnectionException $e) {
            // Optional: the ideas just fit the recipe app less well.
            report($e);

            return null;
        }
    }

    /**
     * Offers of a planner request: the ones sent (cached old clients, unchanged, not paged), otherwise
     * the user's offers resolved by the server (`use_offers`, default true): the window `$page` of
     * OfferSelection::PAGE_SIZE ranked offers, for the AI and the recipe search alike, with its paging
     * (OfferSelection::page; null when not paged).
     *
     * @param  array<string, mixed>  $data
     * @return array{0: list<array<string, mixed>>, 1: ?array{page: int, pages: int, wrapped: bool}}
     */
    private static function offersOf(array $data, $user, int $page = 0): array
    {
        if (array_key_exists('offers', $data)) {
            return [$data['offers'] ?? [], null];
        }
        if (! ($data['use_offers'] ?? true)) {
            return [[], null];
        }
        $window = OfferSelection::for($user)->page($page);

        return [$window['offers'], Arr::except($window, 'offers')];
    }

    /**
     * Recipes of the recipe app that use the offers or the pantry; recipes using several offers come
     * first, then by pantry and by foods in season (`servings`: RecipeServings::info, for the client only).
     * Also returns the recipe app's foods (null if unknown).
     *
     * @return array{0: list<array{id: int, name: string, foods: list<string>, offers: list<string>, pantry: list<string>, season: list<string>, servings: array<string, mixed>}>, 1: array<int, string>, 2: ?string, 3: ?list<array<string, mixed>>}
     */
    private function candidates($user, array $offers, array $pantry, int $month): array
    {
        if (! RecipesClient::connected($user)) {
            return [[], [], null, null];
        }

        $foods = null;
        try {
            $foods = $this->recipes->get($user, '/api/foods')['data'] ?? [];
            $offerNames = array_values(array_unique(array_column($offers, 'name')));
            $pantryNames = array_values(array_unique(array_column($pantry, 'name')));
            $matches = $this->assistant->for($user)->matchFoods(array_values(array_unique([...$offerNames, ...$pantryNames])), $foods);
            $offerFoods = array_filter(array_intersect_key($matches, array_flip($offerNames)));
            $pantryFoods = array_filter(array_intersect_key($matches, array_flip($pantryNames)));
            if ($offerFoods === [] && $pantryFoods === []) {
                return [[], [], null, $foods];
            }

            // The recipe app ranks by matched foods: search the offers on their own so recipes
            // combining several offers are not pushed out by pantry matches, then add pantry recipes.
            $found = [];
            foreach ([[$offerFoods, 25], [$pantryFoods, $offerFoods === [] ? 30 : 10]] as [$ids, $limit]) {
                $ids = array_values(array_unique($ids));
                if ($ids !== []) {
                    // season_month: among equally good matches the recipe app prefers seasonal recipes.
                    $found = [...$found, ...$this->recipes->post($user, '/api/recipes/search', ['food_ids' => array_slice($ids, 0, 200), 'limit' => $limit, 'season_month' => $month])['data'] ?? []];
                }
            }
            $found = collect($found)->unique('id')->values()->all();
        } catch (RecipesException $e) {
            report($e);
            $warning = RecipesClient::connected($user)
                ? __('The recipes of :name could not be loaded.', ['name' => config('services.recipes.name')])
                : $this->reconnectMessage($user);

            return [[], [], $warning, $foods];
        }

        $foodNames = array_column($foods, 'name', 'id');
        $seasonal = Seasons::foodIds($month, $foods);
        $using = fn (array $recipe, array $products) => array_keys(array_filter(
            $products, fn ($foodId) => in_array($foodId, $recipe['food_ids'] ?? [], true),
        ));

        return [
            collect($found)
                ->map(fn (array $recipe) => [
                    'id' => $recipe['id'],
                    'name' => $recipe['name'],
                    'foods' => array_values(array_filter(array_map(fn ($id) => $foodNames[$id] ?? null, $recipe['food_ids'] ?? []))),
                    'offers' => array_map('strval', $using($recipe, $offerFoods)),
                    'pantry' => array_map('strval', $using($recipe, $pantryFoods)),
                    'season' => array_values(array_filter(array_map(fn ($id) => in_array($id, $seasonal, true) ? $foodNames[$id] ?? null : null, $recipe['food_ids'] ?? []))),
                    'servings' => RecipeServings::info($recipe),
                ])
                // Offers first, then the pantry, then foods in season.
                ->sortByDesc(fn (array $recipe) => count($recipe['offers']) * 10000 + count($recipe['pantry']) * 100 + count($recipe['season']))
                ->values()
                ->all(),
            array_column($found, 'url', 'id'),
            null,
            $foods,
        ];
    }

    /**
     * @param  callable(): array<string, mixed>  $work
     */
    private function answer(callable $work): JsonResponse
    {
        // The AI may need longer than the default limit.
        set_time_limit(240);

        try {
            return response()->json($work());
        } catch (AiException $e) {
            $user = request()->user();

            // `reason`: e.g. spend_limit or rate_limited (App\Ai\AiException), absent for the usual failure.
            // `context`: e.g. `resets_at` of a used up monthly budget (429).
            return response()->json(array_filter(['message' => __($e->getMessage()), 'reason' => $e->reason]) + $e->context + ['recipe_app' => $user ? RecipesClient::state($user) : null], $e->status);
        }
    }

    /**
     * Not connected (never, disconnected, or the recipe app refused the refresh token): the device
     * gets the current state with it (`recipe_app`) and shows "Connect" instead of a stale "connected".
     */
    private function notConnected($user): JsonResponse
    {
        return response()->json(['message' => $this->reconnectMessage($user), 'recipe_app' => RecipesClient::state($user)], 409);
    }

    private function reconnectMessage($user): string
    {
        $name = config('services.recipes.name');

        return (RecipesClient::state($user)['expired'] ?? false)
            ? __('The connection to :name has expired. Please connect again.', ['name' => $name])
            : __('Connect :name first.', ['name' => $name]);
    }

    private function language(): string
    {
        return str_starts_with(app()->getLocale(), 'de') ? Assistant::SWISS_GERMAN : 'English';
    }
}
