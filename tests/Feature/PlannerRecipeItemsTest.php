<?php

namespace Tests\Feature;

use App\Ai\AiRateLimit;
use App\Models\Offer;
use App\Models\PlannedRecipe;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Request;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Facades\Route;
use Tests\TestCase;

/**
 * Plan sheet of the week planner (POST /planner/recipe-items): the ingredients of one recipe for the
 * persons, without the AI (except creating a typed dish's ingredients once), with the shop and note of
 * the user's matching offers and the Vorrat marked. OpenAI and the recipe app are faked.
 */
class PlannerRecipeItemsTest extends TestCase
{
    use RefreshDatabase;

    private const KEY = 'custom-0190a0b0-0000-7000-8000-000000000042';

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
        $this->travelTo('2026-12-10 10:00');
    }

    /** @param  array<string, mixed>  $data */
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

    /** @param  array<string, mixed>  $attributes */
    private function offer(string $name, string $store = 'C', array $attributes = []): Offer
    {
        $offer = (new Offer)->forceFill(['name' => $name, 'store' => $store, 'shared' => true, 'valid_until' => '2026-12-16', ...$attributes]);
        $offer->user_id = null;
        $offer->save();

        return $offer;
    }

    /** The recipe app's GET /api/recipes/5, scaled by `servings` like the recipe app (made for 1, really for 4). */
    private function fakeRecipe(): void
    {
        Http::fake(['recipes.test/api/recipes/5*' => function (Request $request) {
            parse_str((string) parse_url($request->url(), PHP_URL_QUERY), $query);
            $factor = (float) ($query['servings'] ?? 1);

            return Http::response(['data' => [
                'id' => 5, 'name' => 'Kürbissuppe', 'servings' => $query['servings'] ?? 1, 'original_servings' => 1, 'serving_type' => 'Personen',
                'ingredients' => [
                    ['food' => 'Kürbis', 'amount' => round(1000 * $factor, 2), 'unit' => 'g'],
                    ['food' => 'Zwiebeln', 'amount' => round(2 * $factor, 2), 'unit' => 'Stk.'],
                    ['food' => 'Gemüsebouillon', 'amount' => round(8 * $factor, 2), 'unit' => 'dl'],
                ],
            ]]);
        }]);
    }

    public function test_own_recipes_are_scaled_from_the_confirmed_base_and_get_offers_and_the_pantry(): void
    {
        $this->fakeRecipe();
        $this->offer('Butternut Kürbis', 'C', ['discount' => '−30 %', 'price' => 3.5, 'regular_price' => 5]);
        $this->offer('Kürbis klein', 'D', ['discount' => '−10 %']);
        $user = $this->connected();

        // The recipe says 1 serving, the user confirmed 4 and wants 2: half of the recipe.
        $response = $this->actingAs($user)->postJson('/planner/recipe-items', [
            'source' => 'recipes', 'key' => 'recipe-5', 'recipe_id' => 5, 'name' => 'Kürbissuppe', 'servings' => 2,
            'base_servings' => 4, 'recipe_servings' => 1, 'pantry' => ['Zwiebeln rot'],
        ])->assertOk();

        $response->assertJsonPath('servings', 2)
            ->assertJsonPath('servings_info.recipe_servings', 1)
            ->assertJsonPath('items.0.name', 'Kürbis')
            ->assertJsonPath('items.0.amount', 500)
            ->assertJsonPath('items.0.unit', 'g')
            // The best deal of the matching offers (highest discount first).
            ->assertJsonPath('items.0.store', 'C')
            ->assertJsonPath('items.0.offer', 'Butternut Kürbis')
            ->assertJsonPath('items.0.at_home', false)
            ->assertJsonPath('items.1.name', 'Zwiebeln')
            ->assertJsonPath('items.1.amount', 1)
            ->assertJsonPath('items.1.store', null)
            ->assertJsonPath('items.1.at_home', true)
            ->assertJsonPath('items.2.amount', 4);
        $this->assertStringStartsWith('Offer −30 %, Butternut Kürbis, CHF 3.50', $response->json('items.0.note'));
        Http::assertSent(fn (Request $request) => str_contains($request->url(), '/api/recipes/5?servings=0.5'));
        Http::assertNotSent(fn (Request $request) => str_contains($request->url(), 'openai.test'));
        // Nothing is saved: the plan sheet keeps the recipe in the week plan.
        $this->assertSame(0, PlannedRecipe::count());
    }

    public function test_own_recipes_need_the_recipe_app(): void
    {
        $this->actingAs(User::factory()->create())->postJson('/planner/recipe-items', [
            'source' => 'recipes', 'recipe_id' => 5, 'name' => 'Kürbissuppe', 'servings' => 2,
        ])->assertStatus(409)->assertJsonPath('recipe_app.connected', false);

        Http::fake(['recipes.test/*' => Http::response(['message' => 'Server error'], 500)]);
        $this->actingAs($this->connected())->postJson('/planner/recipe-items', [
            'source' => 'recipes', 'recipe_id' => 5, 'name' => 'Kürbissuppe', 'servings' => 2,
        ])->assertStatus(502)->assertJsonPath('message', 'The recipes of Kochbuch could not be loaded.');
    }

    public function test_ideas_are_scaled_from_the_servings_they_were_written_for(): void
    {
        Http::fake();
        $this->offer('Mehl', 'C', ['discount' => '−20 %']);
        $user = User::factory()->create();
        $idea = [
            'source' => 'ai', 'key' => 'idea-0190a0b0-0000-7000-8000-000000000001', 'name' => 'Omelette', 'servings' => 3, 'ingredients_servings' => 2,
            'ingredients' => [['name' => 'Eier', 'amount' => 4, 'unit' => 'Stk.'], ['name' => 'Mehl', 'amount' => 66.67, 'unit' => 'g'], ['name' => 'Salz', 'amount' => null, 'unit' => null]],
            'pantry' => ['Bio Eier'],
        ];

        $this->actingAs($user)->postJson('/planner/recipe-items', $idea)->assertOk()
            ->assertJsonPath('items.0.amount', 6)
            ->assertJsonPath('items.0.at_home', true)
            // Rounded up to what one buys (100.01 g → 110 g).
            ->assertJsonPath('items.1.amount', 110)
            ->assertJsonPath('items.1.store', 'C')
            ->assertJsonPath('items.2.amount', null);

        // Offers switched off in the planner: no shops, no notes.
        $this->actingAs($user)->postJson('/planner/recipe-items', [...$idea, 'use_offers' => false])->assertOk()
            ->assertJsonPath('items.1.store', null)
            ->assertJsonPath('items.1.note', null);
        // An idea needs its ingredients.
        $this->actingAs($user)->postJson('/planner/recipe-items', [...$idea, 'ingredients' => null])->assertJsonValidationErrors('ingredients');
        Http::assertNothingSent();
    }

    public function test_a_typed_dish_is_saved_and_gets_its_ingredients_created_once(): void
    {
        Http::fake(['openai.test/*' => Http::response($this->ai([
            'ingredients' => [['amount' => 375, 'unit' => 'g', 'name' => 'Spaghetti'], ['amount' => 1, 'unit' => null, 'name' => 'Zwiebel']],
            'instructions' => '1. Kochen.',
        ]))]);
        $user = User::factory()->create();
        $dish = ['source' => 'custom', 'key' => self::KEY, 'name' => 'Spaghetti Bolognese', 'servings' => 3];

        $this->actingAs($user)->postJson('/planner/recipe-items', $dish)->assertOk()
            ->assertJsonPath('recipe.key', self::KEY)
            ->assertJsonPath('recipe.planned', false)
            ->assertJsonPath('recipe.ingredients.0.name', 'Spaghetti')
            // 375 g rounded up to what one buys.
            ->assertJsonPath('items.0.amount', 400)
            ->assertJsonPath('items.1.name', 'Zwiebel');
        Http::assertSentCount(1);
        Http::assertSent(fn (Request $request) => str_contains((string) $request->body(), 'for 3 servings'));

        // Again for 6 persons: the saved ingredients scaled, no new AI request.
        $this->actingAs($user)->postJson('/planner/recipe-items', [...$dish, 'servings' => 6])->assertOk()
            ->assertJsonPath('items.0.amount', 750);
        Http::assertSentCount(1);
        $this->assertSame(1, PlannedRecipe::where('user_id', $user->id)->count());

        // Only typed dishes get ingredients created.
        $this->actingAs($user)->postJson('/planner/recipe-items', ['source' => 'custom', 'key' => 'idea-0190a0b0-0000-7000-8000-000000000003', 'name' => 'X', 'servings' => 2])
            ->assertStatus(422);
    }

    public function test_a_dish_typed_again_reuses_the_saved_one(): void
    {
        Http::fake(['openai.test/*' => Http::response($this->ai(['ingredients' => [['amount' => 200, 'unit' => 'g', 'name' => 'Reis']], 'instructions' => '1. Kochen.']))]);
        $user = User::factory()->create();

        $this->actingAs($user)->postJson('/planner/recipe-items', ['source' => 'custom', 'key' => self::KEY, 'name' => 'Risotto', 'servings' => 2])->assertOk();
        // The device gives every typed dish a new key: no second row, no second AI request.
        $other = 'custom-0190a0b0-0000-7000-8000-000000000043';
        $this->actingAs($user)->postJson('/planner/recipe-items', ['source' => 'custom', 'key' => $other, 'name' => ' risotto ', 'servings' => 4])->assertOk()
            ->assertJsonPath('items.0.amount', 400)
            ->assertJsonPath('recipe.key', self::KEY);
        Http::assertSentCount(1);
        $this->assertSame(1, PlannedRecipe::where('user_id', $user->id)->count());
    }

    public function test_ai_connection_errors_answer_with_the_usual_message(): void
    {
        Http::fake(['openai.test/*' => fn () => throw new ConnectionException('Operation timed out')]);
        $user = User::factory()->create();

        $this->actingAs($user)->postJson('/planner/recipe-items', ['source' => 'custom', 'key' => self::KEY, 'name' => 'Risotto', 'servings' => 2])
            ->assertStatus(503)
            ->assertJsonPath('message', __('The AI request failed.'));
    }

    public function test_typed_dishes_count_against_the_ai_budget_of_the_planner(): void
    {
        Http::fake(['openai.test/*' => Http::response($this->ai(['ingredients' => [['amount' => 200, 'unit' => 'g', 'name' => 'Reis']], 'instructions' => '1. Kochen.']))]);
        $user = User::factory()->create();

        $this->actingAs($user)->postJson('/planner/recipe-items', ['source' => 'custom', 'key' => self::KEY, 'name' => 'Risotto', 'servings' => 2])->assertOk();
        // 59 more AI requests: the planner's AI routes (throttle:ai) see the budget used up.
        foreach (range(1, AiRateLimit::PER_HOUR - 1) as $ignored) {
            RateLimiter::hit(AiRateLimit::key($user), 3600);
        }
        $this->actingAs($user)->postJson('/planner/suggestions', [])->assertTooManyRequests();
        $this->actingAs($user)->postJson('/planner/recipe-items', ['source' => 'custom', 'key' => 'custom-0190a0b0-0000-7000-8000-000000000044', 'name' => 'Curry', 'servings' => 2])
            ->assertTooManyRequests();
        Http::assertSentCount(1);
        // Refused: no saved dish without ingredients is left behind.
        $this->assertSame(0, PlannedRecipe::where('user_id', $user->id)->where('name', 'Curry')->count());
    }

    public function test_creating_a_typed_dish_needs_the_ai_feature_and_items_need_a_verified_account(): void
    {
        Http::fake();
        config(['entitlements.local.features' => []]);
        $user = User::factory()->create();

        $this->actingAs($user)->postJson('/planner/recipe-items', ['source' => 'custom', 'key' => self::KEY, 'name' => 'Risotto', 'servings' => 2])
            ->assertForbidden()
            ->assertJsonPath('feature', 'shoppinglist.ai');
        // Without the AI: ideas and own dishes with their ingredients still work.
        $this->actingAs($user)->postJson('/planner/recipe-items', [
            'source' => 'custom', 'key' => self::KEY, 'name' => 'Risotto', 'servings' => 2, 'ingredients' => [['name' => 'Reis', 'amount' => 200, 'unit' => 'g']],
        ])->assertOk()->assertJsonPath('items.0.amount', 200);
        Http::assertNothingSent();

        $this->app['auth']->forgetGuards();
        $this->postJson('/planner/recipe-items', ['source' => 'ai', 'name' => 'X', 'servings' => 2])->assertUnauthorized();
        $this->actingAs(User::factory()->unverified()->create())
            ->postJson('/planner/recipe-items', ['source' => 'custom', 'key' => self::KEY, 'name' => 'X', 'servings' => 2])->assertForbidden();
        $this->actingAs($user)->postJson('/planner/recipe-items', ['source' => 'custom', 'key' => self::KEY, 'name' => 'X'])->assertJsonValidationErrors('servings');
    }

    public function test_the_endpoints_of_the_former_wizard_stay_for_cached_clients(): void
    {
        foreach (['planner.offers', 'planner.pantry', 'planner.list'] as $name) {
            $this->assertTrue(Route::has($name), $name);
        }
        Http::fake(['openai.test/*' => Http::sequence()
            ->push($this->ai(['items' => [['name' => 'Eier', 'amount' => '6 Stk.']]]))
            ->push($this->ai(['items' => [['name' => 'Eier', 'amount' => 4, 'unit' => 'Stk.', 'offer' => null, 'at_home' => true, 'recipes' => ['Omelette']]]]))]);
        $user = User::factory()->create();

        $this->actingAs($user)->post('/planner/pantry', ['photos' => [UploadedFile::fake()->image('fridge.jpg')]], ['Accept' => 'application/json'])
            ->assertOk()->assertJsonPath('items.0.name', 'Eier');
        // An old client sends offers and the selected pantry with the recipes, as before.
        $this->actingAs($user)->postJson('/planner/list', ['offers' => [], 'pantry' => [['name' => 'Eier', 'amount' => null]], 'recipes' => [
            ['source' => 'ai', 'key' => 'idea-0190a0b0-0000-7000-8000-000000000004', 'name' => 'Omelette', 'servings' => 2, 'instructions' => '1.', 'ingredients' => [['amount' => 4, 'unit' => 'Stk.', 'name' => 'Eier']]],
        ]])->assertOk()->assertJsonPath('items.0.at_home', true);
    }
}
