<?php

namespace Tests\Feature;

use App\Models\PlannedRecipe;
use App\Models\User;
use App\Recipes\RecipeServings;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/**
 * Servings of own recipes (App\Recipes\RecipeServings): the user confirms the recipe's base, the
 * recipe app is asked for wanted × recipe servings ÷ base; older clients keep the old scaling.
 */
class RecipeServingsTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        config([
            'services.openai.key' => 'test-key',
            'services.openai.url' => 'https://openai.test/v1',
            'services.recipes.url' => 'https://recipes.test',
            'services.recipes.client_id' => '1',
            'services.recipes.client_secret' => 'secret',
            'services.recipes.name' => 'Kochbuch',
        ]);
    }

    private function ai(array $data): array
    {
        return ['output' => [['type' => 'message', 'content' => [['type' => 'output_text', 'text' => json_encode($data)]]]]];
    }

    private function connected(): User
    {
        $user = User::factory()->create();
        $user->forceFill(['recipes_connection' => [
            'access_token' => 'token', 'refresh_token' => 'refresh', 'expires_at' => now()->addHour()->timestamp,
            'account' => ['name' => 'Beni', 'email' => 'beni@example.ch'],
        ]])->save();

        return $user;
    }

    /**
     * Recipe app answer of GET /api/recipes/5 scaled like the recipe app does (`original_servings` = 1 unless given).
     */
    private function fakeRecipe(float $original = 1, string $type = 'Personen', float $grams = 500): void
    {
        Http::fake([
            'recipes.test/api/recipes/5*' => function (Request $request) use ($original, $type, $grams) {
                parse_str((string) parse_url($request->url(), PHP_URL_QUERY), $query);
                $factor = isset($query['servings']) ? $query['servings'] / $original : 1;

                return Http::response(['data' => [
                    'id' => 5, 'name' => 'Kürbissuppe', 'url' => 'https://recipes.test/recipes/5',
                    'servings' => $query['servings'] ?? $original, 'original_servings' => $original, 'serving_type' => $type,
                    'ingredients' => [[
                        'food' => 'Kürbis', 'food_id' => 1, 'amount' => round($grams * $factor, 2), 'amount_max' => null, 'unit' => 'g',
                        'converted' => ['amount' => round($grams * $factor, 2), 'amount_max' => null, 'unit' => 'g'],
                    ]],
                ]]);
            },
            'openai.test/*' => Http::response($this->ai(['items' => [
                ['name' => 'Kürbis', 'amount' => 500, 'unit' => 'g', 'offer' => null, 'at_home' => false, 'recipes' => ['Kürbissuppe']],
            ]])),
        ]);
    }

    /**
     * @param  array<string, mixed>  $recipe
     */
    private function buildList(User $user, array $recipe): PlannedRecipe
    {
        $this->actingAs($user)->postJson('/planner/list', ['offers' => [], 'pantry' => [], 'recipes' => [[
            'source' => 'recipes', 'key' => 'recipe-5', 'recipe_id' => 5, 'name' => 'Kürbissuppe', ...$recipe,
        ]]])->assertOk();

        return PlannedRecipe::where('user_id', $user->id)->where('key', 'recipe-5')->sole();
    }

    private function sentServings(): array
    {
        return Http::recorded(fn (Request $request) => str_contains($request->url(), '/api/recipes/5'))
            ->map(fn (array $pair) => parse_url($pair[0]->url(), PHP_URL_QUERY))->all();
    }

    public function test_a_wrong_base_is_corrected_when_asking_the_recipe_app(): void
    {
        // The recipe says 1 serving, the user confirmed 4 and wants 4: factor 1, so servings=1.
        $this->fakeRecipe();
        $saved = $this->buildList($this->connected(), ['servings' => 4, 'recipe_servings' => 1, 'serving_type' => 'Personen', 'base_servings' => 4, 'servings_checked' => true]);

        $this->assertSame(['servings=1'], $this->sentServings());
        $this->assertSame(500, $saved->data['ingredients'][0]['amount']);
        $this->assertSame(4, $saved->servings);
        $this->assertSame(4, $saved->data['base_servings']);
        $this->assertTrue($saved->data['servings_checked']);
        $this->assertSame(1, $saved->data['recipe_servings']);
        // Read back the same way (dialog, "Plan again", the next build).
        $this->actingAs($saved->user)->getJson('/planned-recipes')->assertJsonPath('recipes.0.base_servings', 4)->assertJsonPath('recipes.0.servings', 4);
    }

    public function test_servings_outside_the_recipe_apps_range_are_scaled_here(): void
    {
        // 1 wanted of a recipe for 4 that says 1: 0.25, refused by the recipe app (min 0.5).
        $this->fakeRecipe();
        $saved = $this->buildList($this->connected(), ['servings' => 1, 'recipe_servings' => 1, 'base_servings' => 4]);

        $this->assertSame([null], $this->sentServings());
        $this->assertSame(125, $saved->data['ingredients'][0]['amount']);
    }

    public function test_recipes_without_servings_are_scaled_from_the_confirmed_base(): void
    {
        Http::fake([
            'recipes.test/api/recipes/5*' => Http::response(['data' => [
                'id' => 5, 'name' => 'Kürbissuppe', 'servings' => null, 'original_servings' => null, 'serving_type' => null,
                'ingredients' => [['food' => 'Kürbis', 'amount' => 300, 'amount_max' => 400, 'unit' => 'g', 'converted' => ['amount' => 300, 'amount_max' => 400, 'unit' => 'g']]],
            ]]),
            'openai.test/*' => Http::response($this->ai(['items' => []])),
        ]);

        $saved = $this->buildList($this->connected(), ['servings' => 4, 'recipe_servings' => null, 'base_servings' => 2]);

        $this->assertSame([null], $this->sentServings());
        $this->assertSame(['amount' => 600, 'unit' => 'g', 'name' => 'Kürbis'], $saved->data['ingredients'][0]);
    }

    public function test_a_changed_recipe_in_the_recipe_app_is_corrected_by_its_answer(): void
    {
        // The client knew 1, the recipe app has 2 meanwhile: it scaled by 1 ÷ 2, corrected to factor 1.
        $this->fakeRecipe(original: 2, grams: 500);
        $saved = $this->buildList($this->connected(), ['servings' => 4, 'recipe_servings' => 1, 'base_servings' => 4]);

        $this->assertSame(['servings=1'], $this->sentServings());
        $this->assertSame(500, $saved->data['ingredients'][0]['amount']);
        $this->assertSame(2, $saved->data['recipe_servings']);
    }

    public function test_batch_recipes_are_planned_in_whole_units(): void
    {
        // «Blech (18 x 27cm)» = 1: the client sends one batch (never the planner's 4).
        $this->fakeRecipe(type: 'Blech (18 x 27cm)');
        $saved = $this->buildList($this->connected(), ['servings' => 1, 'recipe_servings' => 1, 'serving_type' => 'Blech (18 x 27cm)', 'base_servings' => 1]);

        $this->assertSame(['servings=1'], $this->sentServings());
        $this->assertSame(500, $saved->data['ingredients'][0]['amount']);

        // Two of them.
        $this->fakeRecipe(type: 'Blech (18 x 27cm)');
        $saved = $this->buildList($saved->user, ['servings' => 2, 'recipe_servings' => 1, 'base_servings' => 1]);
        $this->assertSame(1000, $saved->data['ingredients'][0]['amount']);
    }

    public function test_older_clients_keep_the_scaling_by_the_recipe_apps_servings(): void
    {
        // Cached app versions send `servings` only: the recipe app scales by its servings as before.
        $this->fakeRecipe();
        $saved = $this->buildList($this->connected(), ['servings' => 4]);

        $this->assertSame(['servings=4'], $this->sentServings());
        $this->assertSame(2000, $saved->data['ingredients'][0]['amount']);
        $this->assertArrayNotHasKey('base_servings', $saved->data);
    }

    public function test_the_request_servings(): void
    {
        $this->assertSame(1.0, RecipeServings::requestServings(4, 4, 1));
        $this->assertSame(0.75, RecipeServings::requestServings(3, 4, 1));
        $this->assertSame(8.0, RecipeServings::requestServings(4, 2, 4));
        $this->assertSame(4.0, RecipeServings::requestServings(4, null, 1));
        $this->assertNull(RecipeServings::requestServings(1, 4, 1));
        $this->assertNull(RecipeServings::requestServings(4, 2, null));
        $this->assertNull(RecipeServings::requestServings(100, 1, 100));
    }

    public function test_suggestions_and_the_name_search_bring_the_recipe_apps_servings(): void
    {
        Http::fake([
            'recipes.test/api/foods' => Http::response(['data' => [['id' => 1, 'name' => 'Kürbis']]]),
            'recipes.test/api/vocabulary' => Http::response(['data' => []]),
            'recipes.test/api/recipes/search' => Http::response(['data' => [
                ['id' => 5, 'name' => 'Kürbissuppe', 'url' => 'https://recipes.test/recipes/5', 'servings' => 1, 'serving_type' => 'Portion', 'food_ids' => [1], 'matched_food_ids' => [1]],
                ['id' => 6, 'name' => 'Brownies', 'url' => 'https://recipes.test/recipes/6', 'servings' => 1, 'serving_type' => 'Blech (18 x 27cm)',
                    'servings_unit' => 'Blech', 'servings_kind' => 'batch', 'portions_per_batch' => 24, 'food_ids' => [1], 'matched_food_ids' => [1]],
            ]]),
            'openai.test/*' => Http::sequence()
                ->push($this->ai(['matches' => [['product' => 'Kürbis', 'food_id' => 1]]]))
                ->push($this->ai(['picks' => [
                    ['recipe_id' => 5, 'reason' => 'Kürbis', 'uses_offers' => ['Kürbis'], 'uses_pantry' => []],
                    ['recipe_id' => 6, 'reason' => 'Dessert', 'uses_offers' => [], 'uses_pantry' => []],
                ], 'ideas' => []])),
        ]);
        $user = $this->connected();

        $this->actingAs($user)->postJson('/planner/suggestions', [
            'offers' => [['name' => 'Kürbis', 'store' => 'M']], 'pantry' => [], 'servings' => 4, 'count' => 2, 'ideas' => false,
        ])->assertOk()
            ->assertJsonPath('suggestions.0.recipe_servings', 1)
            ->assertJsonPath('suggestions.0.serving_type', 'Portion')
            ->assertJsonMissingPath('suggestions.0.servings_kind')
            ->assertJsonPath('suggestions.1.servings_kind', 'batch')
            ->assertJsonPath('suggestions.1.servings_unit', 'Blech')
            ->assertJsonPath('suggestions.1.portions_per_batch', 24);

        // The servings are for the user, not for the AI.
        Http::assertNotSent(fn (Request $request) => str_contains($request->url(), 'openai.test') && str_contains(json_encode($request->data()), 'Blech'));

        $this->actingAs($user)->postJson('/planner/recipe-search', ['query' => 'Brownies'])->assertOk()
            ->assertJsonPath('recipes.1.recipe_servings', 1)
            ->assertJsonPath('recipes.1.serving_type', 'Blech (18 x 27cm)')
            ->assertJsonPath('recipes.1.servings_kind', 'batch');
    }

    public function test_planning_keeps_the_servings_check(): void
    {
        $user = $this->connected();

        $this->actingAs($user)->postJson('/planned-recipes', [
            'source' => 'recipes', 'recipe_id' => 5, 'name' => 'Kürbissuppe', 'servings' => 4,
            'recipe_servings' => 1, 'serving_type' => 'Portion', 'base_servings' => 4.5, 'servings_checked' => true,
        ])->assertCreated()
            ->assertJsonPath('recipe.recipe_servings', 1)
            ->assertJsonPath('recipe.base_servings', 4.5)
            ->assertJsonPath('recipe.servings_checked', true);

        $this->actingAs($user)->postJson('/planned-recipes', ['source' => 'recipes', 'recipe_id' => 5, 'name' => 'X', 'servings_kind' => 'pieces'])
            ->assertJsonValidationErrors('servings_kind');
        $this->actingAs($user)->postJson('/planned-recipes', ['source' => 'recipes', 'recipe_id' => 5, 'name' => 'X', 'base_servings' => 0])
            ->assertJsonValidationErrors('base_servings');
    }

    public function test_the_servings_of_a_saved_recipe_can_be_changed(): void
    {
        $user = $this->connected();
        $recipe = PlannedRecipe::forceCreate(['user_id' => $user->id, 'key' => 'recipe-5', 'source' => 'recipes', 'recipe_id' => 5, 'name' => 'Kürbissuppe',
            'servings' => 4, 'planned' => true, 'data' => ['recipe_servings' => 1, 'ingredients' => [['amount' => 2000, 'unit' => 'g', 'name' => 'Kürbis']]]]);

        $this->actingAs($user)->putJson("/planned-recipes/{$recipe->id}/servings", ['servings' => 3, 'base_servings' => 4, 'servings_checked' => true])
            ->assertOk()
            ->assertJsonPath('recipe.servings', 3)
            ->assertJsonPath('recipe.base_servings', 4)
            ->assertJsonPath('recipe.servings_checked', true)
            // Scaled for the old servings: loaded again when needed.
            ->assertJsonMissingPath('recipe.ingredients');

        $this->actingAs($user)->putJson("/planned-recipes/{$recipe->id}/servings", ['servings' => 0])->assertJsonValidationErrors('servings');
        $this->actingAs(User::factory()->create())->putJson("/planned-recipes/{$recipe->id}/servings", ['servings' => 2])->assertForbidden();

        // "Plan again" loads the ingredients with the confirmed base: 3 of 4 from a recipe saying 1.
        $this->fakeRecipe();
        Http::fake(['recipes.test/api/foods' => Http::response(['data' => []])]);
        $this->actingAs($user)->postJson("/planned-recipes/{$recipe->id}/plan", [])->assertOk()
            ->assertJsonPath('recipe.ingredients.0.amount', 375)
            ->assertJsonPath('recipe.servings', 3);
        $this->assertSame(['servings=0.75'], $this->sentServings());
    }
}
