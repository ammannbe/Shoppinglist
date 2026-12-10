<?php

namespace Tests\Feature;

use App\Models\PlannedRecipe;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/**
 * Typed dishes (planner step 3, `custom`): ingredients and preparation are created by the AI
 * once (POST /planner/dishes/{id}), saved on the planned recipe and reused for the list.
 * OpenAI is faked, no real requests.
 */
class CustomDishDetailsTest extends TestCase
{
    use RefreshDatabase;

    private const KEY = 'custom-0190a0b0-0000-7000-8000-000000000009';

    protected function setUp(): void
    {
        parent::setUp();
        config(['services.openai.key' => 'test-key', 'services.openai.url' => 'https://openai.test/v1', 'services.recipes.url' => '']);
    }

    /** @param  array<string, mixed>  $data */
    private function ai(array $data): array
    {
        return ['output' => [['type' => 'message', 'content' => [['type' => 'output_text', 'text' => json_encode($data)]]]]];
    }

    private function details(): array
    {
        return [
            'ingredients' => [
                ['amount' => 375, 'unit' => 'g', 'name' => 'Spaghetti'],
                ['amount' => 300, 'unit' => 'g', 'name' => 'Rindshackfleisch'],
                ['amount' => 1, 'unit' => null, 'name' => 'Zwiebel'],
            ],
            'instructions' => "1. Zwiebel hacken und anbraten.\n2. Hackfleisch mitbraten.\n3. Spaghetti kochen.",
        ];
    }

    private function plan(User $user): PlannedRecipe
    {
        $this->actingAs($user)->postJson('/planned-recipes', ['source' => 'custom', 'key' => self::KEY, 'name' => 'Spaghetti Bolognese', 'servings' => 3])->assertCreated();

        return PlannedRecipe::where('key', self::KEY)->firstOrFail();
    }

    public function test_details_of_a_typed_dish_are_created_once_and_saved(): void
    {
        Http::fake(['openai.test/*' => Http::response($this->ai($this->details()))]);
        // German answers for German users (the user's language setting).
        $user = User::factory()->create(['locale' => 'de_CH']);
        $recipe = $this->plan($user);

        $this->actingAs($user)->postJson("/planner/dishes/{$recipe->id}")
            ->assertOk()
            ->assertJsonPath('recipe.id', $recipe->id)
            ->assertJsonPath('recipe.planned', true)
            ->assertJsonPath('recipe.ingredients.0.name', 'Spaghetti')
            ->assertJsonPath('recipe.instructions', $this->details()['instructions']);

        Http::assertSentCount(1);
        Http::assertSent(fn (Request $request) => str_contains((string) $request->body(), 'Spaghetti Bolognese')
            && str_contains((string) $request->body(), 'for 3 servings')
            && str_contains((string) $request->body(), 'Swiss Standard German'));
        $this->assertSame('Zwiebel', $recipe->refresh()->data['ingredients'][2]['name']);

        // Saved: asked again (another device, a retry) no second AI request.
        $this->actingAs($user)->postJson("/planner/dishes/{$recipe->id}")->assertOk()->assertJsonPath('recipe.ingredients.1.name', 'Rindshackfleisch');
        Http::assertSentCount(1);

        // The planned list (GET) and a later save of the plan (older client without details) keep them.
        $this->actingAs($user)->postJson('/planned-recipes', ['source' => 'custom', 'key' => self::KEY, 'name' => 'Spaghetti Bolognese', 'servings' => 3])->assertOk();
        $this->actingAs($user)->getJson('/planned-recipes')->assertJsonPath('recipes.0.ingredients.0.name', 'Spaghetti');
    }

    public function test_the_list_uses_the_saved_ingredients_also_for_older_clients(): void
    {
        $user = User::factory()->create();
        $recipe = $this->plan($user);
        $recipe->update(['data' => [...$recipe->data, ...$this->details()]]);
        Http::fake(['openai.test/*' => Http::response($this->ai(['items' => [
            ['name' => 'Spaghetti', 'amount' => 375, 'unit' => 'g', 'offer' => null, 'at_home' => false, 'recipes' => ['Spaghetti Bolognese']],
        ]]))]);

        // An older (cached) client sends the dish without ingredients: the saved ones are used.
        $this->actingAs($user)->postJson('/planner/list', ['offers' => [], 'pantry' => [], 'recipes' => [
            ['source' => 'custom', 'key' => self::KEY, 'name' => 'Spaghetti Bolognese', 'servings' => 3],
        ]])->assertOk()->assertJsonPath('recipes.0.id', $recipe->id);

        Http::assertSent(function (Request $request) {
            $payload = json_decode($request['input'][0]['content'][0]['text'] ?? 'null', true);

            return ($payload['recipes'][0]['ingredients'][1]['name'] ?? null) === 'Rindshackfleisch';
        });
        $this->assertSame($this->details()['instructions'], $recipe->refresh()->data['instructions']);
    }

    public function test_a_dish_of_another_user_or_another_source_gets_no_details(): void
    {
        Http::fake();
        $user = User::factory()->create();
        $recipe = $this->plan($user);
        $idea = PlannedRecipe::remember($user, [['source' => 'ai', 'key' => 'idea-0190a0b0-0000-7000-8000-000000000001', 'name' => 'Omelette', 'servings' => 2,
            'ingredients' => [['amount' => 4, 'unit' => 'Stk.', 'name' => 'Eier']], 'instructions' => '1. Braten.']])[0];

        $this->actingAs(User::factory()->create())->postJson("/planner/dishes/{$recipe->id}")->assertNotFound();
        $this->actingAs($user)->postJson("/planner/dishes/{$idea->id}")->assertStatus(422);
        Http::assertNothingSent();
    }

    public function test_a_failed_answer_keeps_the_planned_dish_without_details(): void
    {
        Http::fake(['openai.test/*' => Http::sequence()
            ->push($this->ai(['ingredients' => [], 'instructions' => '']))
            ->push('error', 500)]);
        $user = User::factory()->create();
        $recipe = $this->plan($user);

        $this->actingAs($user)->postJson("/planner/dishes/{$recipe->id}")->assertStatus(503)->assertJsonStructure(['message']);
        $this->actingAs($user)->postJson("/planner/dishes/{$recipe->id}")->assertStatus(503);

        $recipe->refresh();
        $this->assertTrue($recipe->planned);
        $this->assertArrayNotHasKey('ingredients', $recipe->data);
    }

    public function test_creating_details_needs_the_ai_feature(): void
    {
        Http::fake();
        config(['entitlements.local.features' => []]);
        $user = User::factory()->create();
        $recipe = PlannedRecipe::remember($user, [['source' => 'custom', 'key' => self::KEY, 'name' => 'Risotto', 'servings' => 2]], planned: true)[0];

        $this->actingAs($user)->postJson("/planner/dishes/{$recipe->id}")->assertForbidden();
        Http::assertNothingSent();
    }
}
