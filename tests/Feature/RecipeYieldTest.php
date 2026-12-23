<?php

namespace Tests\Feature;

use App\Models\MealEntry;
use App\Models\MealPlan;
use App\Models\PlannedRecipe;
use App\Models\User;
use App\Recipes\RecipeServings;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

/**
 * Yields of own recipes (recipe app `servings_kind: yield`: 46 Stück, 4 Gläser, 1 Liter …): never scaled by
 * persons, planned as a multiple of the recipe (46 → 92 → 138 Stück, up to 1000), see resources/js/servings.js.
 */
class RecipeYieldTest extends TestCase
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

    private function connected(): User
    {
        $user = User::factory()->create();
        $user->forceFill(['recipes_connection' => [
            'access_token' => 'token', 'refresh_token' => 'refresh', 'expires_at' => now()->addHour()->timestamp,
            'account' => ['name' => 'Beni', 'email' => 'beni@example.ch'],
        ]])->save();

        return $user;
    }

    /** Recipe app answer of GET /api/recipes/7 (46 Mailänderli), scaled by `servings` like the recipe app. */
    private function fakeRecipe(): void
    {
        Http::fake(['recipes.test/api/recipes/7*' => function (Request $request) {
            parse_str((string) parse_url($request->url(), PHP_URL_QUERY), $query);
            $factor = isset($query['servings']) ? $query['servings'] / 46 : 1;

            return Http::response(['data' => [
                'id' => 7, 'name' => 'Mailänderli', 'url' => 'https://recipes.test/recipes/7',
                'servings' => $query['servings'] ?? 46, 'original_servings' => 46, 'serving_type' => 'Stück', 'servings_unit' => 'Stück',
                'servings_kind' => 'yield', 'portions_per_batch' => null,
                'ingredients' => [['food' => 'Mehl', 'food_id' => 1, 'amount' => round(500 * $factor, 2), 'amount_max' => null, 'unit' => 'g']],
            ]]);
        }]);
    }

    public function test_the_recipe_apps_yield_kind_is_kept_and_unknown_kinds_count_as_batch(): void
    {
        $this->assertSame('yield', RecipeServings::info(['servings' => 46, 'servings_kind' => 'yield'])['servings_kind']);
        $this->assertSame('batch', RecipeServings::info(['servings' => 1, 'servings_kind' => 'batch'])['servings_kind']);
        // A kind of a newer recipe app is never scaled by persons.
        $this->assertSame('batch', RecipeServings::info(['servings' => 2, 'servings_kind' => 'something-new'])['servings_kind']);
        // Older recipe apps send none: the client decides by the type as before.
        $this->assertArrayNotHasKey('servings_kind', RecipeServings::info(['servings' => 4]));
        $this->assertArrayNotHasKey('servings_kind', RecipeServings::info(['servings' => 4, 'servings_kind' => null]));
    }

    public function test_the_name_search_brings_the_yield(): void
    {
        Http::fake(['recipes.test/api/recipes/search' => Http::response(['data' => [
            ['id' => 7, 'name' => 'Mailänderli', 'url' => 'https://recipes.test/recipes/7', 'servings' => 46, 'serving_type' => 'Stück',
                'servings_unit' => 'Stück', 'servings_kind' => 'yield', 'portions_per_batch' => null, 'food_ids' => [1]],
        ]])]);

        $this->actingAs($this->connected())->postJson('/planner/recipe-search', ['query' => 'Mailänderli'])->assertOk()
            ->assertJsonPath('recipes.0.recipe_servings', 46)
            ->assertJsonPath('recipes.0.servings_unit', 'Stück')
            ->assertJsonPath('recipes.0.servings_kind', 'yield');
    }

    public function test_a_multiple_of_a_yield_above_100_is_scaled_here(): void
    {
        $this->fakeRecipe();

        // Three times the recipe (138 Stück): outside what the recipe app scales, loaded unscaled and scaled here.
        $this->actingAs($this->connected())->postJson('/planner/recipe-items', [
            'source' => 'recipes', 'key' => 'recipe-7', 'recipe_id' => 7, 'name' => 'Mailänderli', 'servings' => 138,
            'base_servings' => 46, 'recipe_servings' => 46, 'servings_unit' => 'Stück', 'servings_kind' => 'yield', 'pantry' => [],
        ])->assertOk()
            ->assertJsonPath('servings', 138)
            ->assertJsonPath('servings_info.servings_kind', 'yield')
            ->assertJsonPath('items.0.name', 'Mehl')
            ->assertJsonPath('items.0.amount', 1500);

        Http::assertSent(fn (Request $request) => str_ends_with($request->url(), '/api/recipes/7'));

        // Twice (92 Stück): the recipe app scales it.
        $this->fakeRecipe();
        $this->actingAs($this->connected())->postJson('/planner/recipe-items', [
            'source' => 'recipes', 'key' => 'recipe-7', 'recipe_id' => 7, 'name' => 'Mailänderli', 'servings' => 92,
            'base_servings' => 46, 'recipe_servings' => 46, 'servings_kind' => 'yield', 'pantry' => [],
        ])->assertOk()->assertJsonPath('items.0.amount', 1000);
        Http::assertSent(fn (Request $request) => str_contains($request->url(), '/api/recipes/7?servings=92'));
    }

    public function test_saved_recipes_keep_the_yield_and_take_multiples_above_100(): void
    {
        $user = $this->connected();

        $id = $this->actingAs($user)->postJson('/planned-recipes', [
            'source' => 'recipes', 'recipe_id' => 7, 'name' => 'Mailänderli', 'servings' => 138,
            'recipe_servings' => 46, 'servings_unit' => 'Stück', 'servings_kind' => 'yield', 'base_servings' => 46,
        ])->assertCreated()
            ->assertJsonPath('recipe.servings', 138)
            ->assertJsonPath('recipe.servings_kind', 'yield')
            ->json('recipe.id');

        $this->actingAs($user)->putJson("/planned-recipes/{$id}/servings", ['servings' => 184, 'base_servings' => 46])->assertOk()
            ->assertJsonPath('recipe.servings', 184);
        $this->assertSame(184, PlannedRecipe::find($id)->servings);
        $this->actingAs($user)->putJson("/planned-recipes/{$id}/servings", ['servings' => 1001])->assertJsonValidationErrors('servings');
    }

    public function test_menu_plan_entries_sync_yields_with_more_than_100_pieces(): void
    {
        $user = User::factory()->create();
        $planId = (string) Str::uuid();
        $this->actingAs($user)->postJson('/sync/mealplans/push', [['newDocumentState' => ['id' => $planId, 'name' => 'Menüplan', 'position' => 1]]])
            ->assertOk()->assertExactJson([]);
        $entry = fn (array $attributes) => ['newDocumentState' => [
            'id' => (string) Str::uuid(), 'meal_plan_id' => $planId, 'state' => 'saved', 'kind' => 'recipe', 'title' => 'Mailänderli', 'persons' => 138,
            'recipe' => ['source' => 'recipes', 'recipe_id' => 7, 'servings' => 46, 'recipe_servings' => 46, 'servings_unit' => 'Stück', 'servings_kind' => 'yield',
                'base_servings' => 46, 'ingredients' => [['name' => 'Mehl', 'amount' => 500, 'unit' => 'g']]],
            ...$attributes,
        ]];

        $row = $entry([]);
        $this->actingAs($user)->postJson('/sync/mealentries/push', [$row])->assertOk()->assertExactJson([]);
        $saved = MealEntry::find($row['newDocumentState']['id']);
        $this->assertSame(138, $saved->persons);
        $this->assertSame('yield', $saved->recipe['servings_kind']);
        $this->assertSame(1, MealPlan::find($planId)->entries()->count());

        $this->actingAs($user)->postJson('/sync/mealentries/push', [$entry(['persons' => 1001])])->assertUnprocessable();
        $this->actingAs($user)->postJson('/sync/mealentries/push', [$entry(['recipe' => ['source' => 'recipes', 'servings_kind' => 'pieces']])])->assertUnprocessable();
    }
}
