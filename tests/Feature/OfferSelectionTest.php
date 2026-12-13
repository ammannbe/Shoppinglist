<?php

namespace Tests\Feature;

use App\Models\Offer;
use App\Models\PlannedRecipe;
use App\Models\Store;
use App\Models\User;
use App\Offers\OfferSelection;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

/**
 * Offers the week planner uses (App\Offers\OfferSelection), the summary for the planner chip and
 * the settings, and the preferences `offer_shops_off` / `offers_excluded`.
 */
class OfferSelectionTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        config(['services.openai.key' => 'test-key', 'services.openai.url' => 'https://openai.test/v1']);
        $this->travelTo('2026-12-10 10:00');
    }

    /**
     * An offer; `user` null: imported (`offers:fetch`).
     *
     * @param  array<string, mixed>  $attributes
     */
    private function offer(string $name, ?string $store = 'C', array $attributes = [], ?User $user = null): Offer
    {
        $offer = (new Offer)->forceFill(['name' => $name, 'store' => $store, 'shared' => true, 'valid_until' => '2026-12-16', ...$attributes]);
        $offer->user_id = $user?->id;
        $offer->save();

        return $offer;
    }

    /** @return list<string> */
    private function names(User $user): array
    {
        return OfferSelection::for($user)->offers()->pluck('name')->sort()->values()->all();
    }

    private function ai(array $data): array
    {
        return ['output' => [['type' => 'message', 'content' => [['type' => 'output_text', 'text' => json_encode($data)]]]]];
    }

    public function test_only_valid_offers_of_the_users_country_are_selected(): void
    {
        $other = User::factory()->create();
        $this->offer('Coop Rahm', 'C');
        $this->offer('Abgelaufen', 'C', ['valid_until' => '2026-12-09']);
        $this->offer('Ohne Datum, alt', 'C', ['valid_until' => null, 'created_at' => now()->subDays(Offer::UNDATED_DAYS + 1)]);
        $this->offer('Rossmann Seife', 'Rossmann', [], $other);
        $this->offer('Privat', 'C', ['shared' => false], $other);
        $this->offer('Ohne Laden', null, [], $other);

        $swiss = User::factory()->create(['preferences' => ['country' => 'CH']]);
        $this->assertSame(['Coop Rahm', 'Ohne Laden'], $this->names($swiss));

        // Rossmann is a German shop; the imported offers are Swiss.
        $german = User::factory()->create(['preferences' => ['country' => 'DE']]);
        $this->assertSame(['Ohne Laden', 'Rossmann Seife'], $this->names($german));

        // Own offers and own shops always count.
        $this->offer('Eigenes', 'Rossmann', [], $swiss);
        Store::forceCreate(['id' => (string) Str::uuid7(), 'owner_id' => $swiss->id, 'name' => 'Hofladen', 'code' => '']);
        $this->offer('Hofladen Eier', 'Hofladen', [], $other);
        $this->assertSame(['Coop Rahm', 'Eigenes', 'Hofladen Eier', 'Ohne Laden'], $this->names($swiss));
    }

    public function test_shops_switched_off_and_excluded_offers_are_left_out(): void
    {
        $rahm = $this->offer('Rahm', 'C');
        $this->offer('Butter', 'C');
        $this->offer('Chips', 'D');
        $user = User::factory()->create();

        $this->actingAs($user)->putJson('/preferences', ['offer_shops_off' => ['D'], 'offers_excluded' => [$rahm->id]])->assertNoContent();

        $this->assertSame(['Butter'], $this->names($user->fresh()));
        $this->actingAs($user)->getJson('/me')
            ->assertJsonPath('preferences.offer_shops_off', ['D'])
            ->assertJsonPath('preferences.offers_excluded', [$rahm->id]);
    }

    public function test_regional_shops_need_a_chosen_region(): void
    {
        $this->offer('National', 'M');
        $this->offer('Luzern', 'M', ['region' => 'migros-luzern']);
        $this->offer('Aare', 'M', ['region' => 'migros-aare']);
        $user = User::factory()->create();
        $this->offer('Eigenes Zürich', 'M', ['region' => 'migros-zuerich'], $user);

        // Without a region: the national offers (and own ones), the shop needs a region.
        $this->assertSame(['Eigenes Zürich', 'National'], $this->names($user));
        $this->actingAs($user)->getJson('/offers/summary')
            ->assertOk()
            ->assertJsonPath('count', 2)
            ->assertJsonPath('shops', [['tag' => 'M', 'count' => 2, 'off' => false]])
            ->assertJsonPath('needs_region', ['M']);
        // The offers page still lists all regions, marked as not used by the planner.
        $offers = collect($this->actingAs($user)->getJson('/offers')->json('offers'))->keyBy('name');
        $this->assertCount(4, $offers);
        $this->assertTrue($offers['National']['selectable']);
        $this->assertFalse($offers['Luzern']['selectable']);

        $user->forceFill(['preferences' => ['regions' => ['M' => 'migros-luzern']]])->save();
        $this->assertSame(['Eigenes Zürich', 'Luzern', 'National'], $this->names($user->fresh()));
        $this->actingAs($user->fresh())->getJson('/offers/summary')->assertJsonPath('needs_region', []);

        // A regional shop with only offers of regions is listed with 0 until a region is chosen.
        Offer::whereIn('name', ['National', 'Eigenes Zürich'])->delete();
        $user->forceFill(['preferences' => []])->save();
        $this->actingAs($user->fresh())->getJson('/offers/summary')
            ->assertJsonPath('count', 0)
            ->assertJsonPath('shops', [['tag' => 'M', 'count' => 0, 'off' => false]]);
    }

    public function test_the_summary_counts_per_shop(): void
    {
        $excluded = $this->offer('Rahm', 'C');
        $this->offer('Butter', 'C');
        $this->offer('Chips', 'D');
        $this->offer('Brot', 'A');
        $user = User::factory()->create(['preferences' => ['offer_shops_off' => ['D'], 'offers_excluded' => [$excluded->id]]]);

        $this->actingAs($user)->getJson('/offers/summary')
            ->assertOk()
            ->assertExactJson([
                'count' => 2,
                'shops' => [['tag' => 'A', 'count' => 1, 'off' => false], ['tag' => 'C', 'count' => 1, 'off' => false], ['tag' => 'D', 'count' => 1, 'off' => true]],
                'needs_region' => [],
            ]);
    }

    public function test_the_ai_gets_the_best_deals_first(): void
    {
        $this->offer('Ohne Rabatt', 'C', ['price' => 1.0]);
        $this->offer('Teuer 20', 'C', ['price' => 8.0, 'regular_price' => 10.0]);
        $this->offer('Billig 20', 'C', ['price' => 4.0, 'regular_price' => 5.0]);
        $this->offer('Halb', 'C', ['discount' => '50%']);
        $this->offer('Text 30', 'C', ['discount' => '−30 %', 'price' => 3.0]);
        $this->offer('Zwei für eins', 'C', ['discount' => '2 für 1']);

        $ranked = OfferSelection::ranked(Offer::all())->pluck('name')->all();
        $this->assertSame(['Halb', 'Text 30', 'Billig 20', 'Teuer 20', 'Ohne Rabatt', 'Zwei für eins'], $ranked);

        foreach (range(1, OfferSelection::PAGE_SIZE + 10) as $index) {
            $this->offer("Extra {$index}", 'D', ['price' => 2.0]);
        }
        $selection = OfferSelection::for(User::factory()->create());
        $this->assertCount(OfferSelection::PAGE_SIZE, $selection->forAi());
        $this->assertCount(16, $selection->page(1)['offers']);
        $this->assertSame('Halb', $selection->forAi()[0]['name']);
        $this->assertSame(['name', 'brand', 'price', 'regular_price', 'discount', 'valid_from', 'valid_until', 'store'], array_keys($selection->forAi()[0]));
    }

    public function test_offers_are_paged_and_start_at_the_top_again(): void
    {
        foreach (range(1, 2 * OfferSelection::PAGE_SIZE + 20) as $index) {
            // Higher index, higher discount: offer 320 is the best deal.
            $this->offer(sprintf('Angebot %03d', $index), 'C', ['price' => 1.0, 'regular_price' => 1.0 + $index / 100]);
        }
        $selection = OfferSelection::for(User::factory()->create());

        $first = $selection->page(0);
        $this->assertSame(['page' => 0, 'pages' => 3, 'wrapped' => false], Arr::except($first, 'offers'));
        $this->assertSame('Angebot 320', $first['offers'][0]['name']);
        $this->assertSame('Angebot 171', $first['offers'][149]['name']);
        $this->assertSame('Angebot 170', $selection->page(1)['offers'][0]['name']);
        $third = $selection->page(2);
        $this->assertCount(20, $third['offers']);
        $this->assertSame('Angebot 001', $third['offers'][19]['name']);
        // Past the last page: the first again, the user is told once per round.
        $this->assertSame(['page' => 0, 'pages' => 3, 'wrapped' => true], Arr::except($selection->page(3), 'offers'));
        $this->assertSame($first['offers'], $selection->page(3)['offers']);
        $this->assertSame(['page' => 1, 'pages' => 3, 'wrapped' => false], Arr::except($selection->page(4), 'offers'));
        $this->assertFalse($selection->page(-1)['wrapped']);

        // One page only: every search uses all offers, nothing to tell.
        $few = User::factory()->create(['preferences' => ['offer_shops_off' => ['C']]]);
        $this->offer('Einzeln', 'D');
        $this->assertSame(['page' => 0, 'pages' => 1, 'wrapped' => false], Arr::except(OfferSelection::for($few)->page(1), 'offers'));
    }

    public function test_further_searches_use_the_next_offers_for_the_ai_and_the_recipe_app(): void
    {
        foreach (range(1, OfferSelection::PAGE_SIZE + 10) as $index) {
            $this->offer(sprintf('Angebot %03d', $index), 'C', ['price' => 1.0, 'regular_price' => 1.0 + $index / 100]);
        }
        config(['services.recipes.url' => 'https://recipes.test', 'services.recipes.client_id' => '1', 'services.recipes.client_secret' => 'secret']);
        $user = User::factory()->create();
        $user->forceFill(['recipes_connection' => [
            'access_token' => 'token', 'refresh_token' => 'refresh', 'expires_at' => now()->addHour()->timestamp,
            'account' => ['name' => 'Beni', 'email' => 'beni@example.ch'],
        ]])->save();
        Http::fake([
            'recipes.test/api/foods' => Http::response(['data' => [['id' => 1, 'name' => 'Hackfleisch']]]),
            'recipes.test/api/vocabulary' => Http::response(['data' => ['categories' => [], 'units' => [], 'complexities' => []]]),
            'recipes.test/api/recipes/search' => Http::response(['data' => []]),
            'openai.test/*' => function (Request $request) {
                $input = json_decode($request['input'][0]['content'][0]['text'], true);

                return Http::response(isset($input['products'])
                    ? $this->ai(['matches' => [['product' => $input['products'][0], 'food_id' => 1]]])
                    : $this->ai(['picks' => [], 'ideas' => []]));
            },
        ]);
        $request = ['pantry' => [], 'servings' => 2, 'count' => 1, 'ideas' => true];

        // Older clients send no page: the best offers, as before.
        $this->actingAs($user)->postJson('/planner/suggestions', $request)
            ->assertOk()->assertJson(['offers_page' => 0, 'offers_pages' => 2, 'offers_wrapped' => false]);
        $this->actingAs($user)->postJson('/planner/suggestions', [...$request, 'offers_page' => 1])
            ->assertOk()->assertJson(['offers_page' => 1, 'offers_pages' => 2, 'offers_wrapped' => false]);
        $this->actingAs($user)->postJson('/planner/suggestions', [...$request, 'offers_page' => 2])
            ->assertOk()->assertJson(['offers_page' => 0, 'offers_wrapped' => true]);
        $this->actingAs($user)->postJson('/planner/suggestions', [...$request, 'offers_page' => -1])->assertJsonValidationErrors('offers_page');

        $inputs = collect(Http::recorded())
            ->filter(fn ($pair) => str_contains($pair[0]->url(), 'openai.test'))
            ->map(fn ($pair) => json_decode($pair[0]['input'][0]['content'][0]['text'], true))
            ->values();
        // Per search: the food matching of the recipe app candidates, then the suggestions; both the same window.
        $windows = $inputs->map(fn (array $input) => $input['products'] ?? array_column($input['offers'], 'name'))->all();
        $this->assertCount(6, $windows);
        $this->assertSame(['Angebot 160', 150], [$windows[0][0], count($windows[0])]);
        $this->assertSame($windows[0], $windows[1]);
        $this->assertSame(['Angebot 010', 10], [$windows[2][0], count($windows[2])]);
        $this->assertSame($windows[2], $windows[3]);
        $this->assertSame($windows[0], $windows[5]);
    }

    public function test_offers_sent_by_old_clients_or_switched_off_are_not_paged(): void
    {
        $this->offer('Rindshackfleisch', 'M');
        Http::fake(['openai.test/*' => Http::response($this->ai(['picks' => [], 'ideas' => []]))]);
        $user = User::factory()->create();

        $this->actingAs($user)->postJson('/planner/suggestions', ['offers' => [['name' => 'Gesendet']], 'offers_page' => 3, 'pantry' => [], 'servings' => 2, 'count' => 1, 'ideas' => true])
            ->assertOk()->assertJson(['offers_page' => null, 'offers_wrapped' => false]);
        $this->actingAs($user)->postJson('/planner/suggestions', ['use_offers' => false, 'offers_page' => 3, 'pantry' => [], 'servings' => 2, 'count' => 1, 'ideas' => true])
            ->assertOk()->assertJson(['offers_page' => null, 'offers_wrapped' => false]);
    }

    public function test_excluded_offers_are_validated_and_pruned(): void
    {
        $user = User::factory()->create();
        $valid = $this->offer('Rahm', 'C');
        $expired = $this->offer('Alt', 'C', ['valid_until' => '2026-12-01']);
        $private = $this->offer('Fremd privat', 'C', ['shared' => false], User::factory()->create());

        $this->actingAs($user)->putJson('/preferences', ['offers_excluded' => ['not-a-uuid']])->assertJsonValidationErrors('offers_excluded.0');
        $this->actingAs($user)->putJson('/preferences', ['offer_shops_off' => 'C'])->assertJsonValidationErrors('offer_shops_off');
        $this->actingAs($user)->putJson('/preferences', ['offer_shops_off' => ['C', 'C']])->assertJsonValidationErrors('offer_shops_off.0');

        $this->actingAs($user)->putJson('/preferences', ['offers_excluded' => [$valid->id, $expired->id, $private->id, (string) Str::uuid()]])->assertNoContent();
        $this->assertSame([$valid->id], $user->fresh()->preferences['offers_excluded']);
    }

    public function test_suggestions_use_the_users_offers_without_client_offers(): void
    {
        $this->offer('Rindshackfleisch', 'M', ['discount' => '−30 %']);
        $this->offer('Luzerner Käse', 'M', ['region' => 'migros-luzern']);
        $excluded = $this->offer('Rahm', 'C');
        $this->offer('Chips', 'D');
        $user = User::factory()->create(['preferences' => ['offer_shops_off' => ['D'], 'offers_excluded' => [$excluded->id]]]);
        Http::fake(['openai.test/*' => Http::response($this->ai(['picks' => [], 'ideas' => [
            ['name' => 'Hacktätschli', 'reason' => 'Aktion', 'servings' => 2, 'ingredients' => [], 'instructions' => '', 'uses_offers' => ['Rindshackfleisch'], 'uses_pantry' => []],
        ]]))]);

        $this->actingAs($user)->postJson('/planner/suggestions', ['pantry' => [], 'servings' => 2, 'count' => 1, 'ideas' => true])
            ->assertOk()
            ->assertJsonPath('suggestions.0.name', 'Hacktätschli');

        Http::assertSent(function (Request $request) {
            $input = json_decode($request['input'][0]['content'][0]['text'], true);

            return array_column($input['offers'], 'name') === ['Rindshackfleisch'] && $input['offers'][0]['store'] === 'M';
        });
    }

    public function test_suggestions_without_offers_when_switched_off_and_old_clients_unchanged(): void
    {
        $this->offer('Rindshackfleisch', 'M');
        $user = User::factory()->create();
        Http::fake(['openai.test/*' => Http::response($this->ai(['picks' => [], 'ideas' => []]))]);

        $this->actingAs($user)->postJson('/planner/suggestions', ['use_offers' => false, 'pantry' => [], 'servings' => 2, 'count' => 1, 'ideas' => true])->assertOk();
        // Cached old clients send their ticked offers (also none): used as they are.
        $this->actingAs($user)->postJson('/planner/suggestions', ['offers' => [['name' => 'Gesendet', 'store' => 'C']], 'pantry' => [], 'servings' => 2, 'count' => 1, 'ideas' => true])->assertOk();
        $this->actingAs($user)->postJson('/planner/suggestions', ['offers' => [], 'pantry' => [], 'servings' => 2, 'count' => 1, 'ideas' => true])->assertOk();

        $sent = collect(Http::recorded())->map(fn ($pair) => array_column(json_decode($pair[0]['input'][0]['content'][0]['text'], true)['offers'], 'name'))->all();
        $this->assertSame([[], ['Gesendet'], []], $sent);
    }

    public function test_the_list_and_planning_again_use_the_users_offers(): void
    {
        $this->offer('Rindshackfleisch', 'M');
        $user = User::factory()->create();
        Http::fake(['openai.test/*' => Http::response($this->ai(['items' => [
            ['name' => 'Hackfleisch', 'amount' => 500, 'unit' => 'g', 'offer' => 'Rindshackfleisch', 'recipes' => ['Lasagne']],
        ]]))]);

        $this->actingAs($user)->postJson('/planner/list', [
            'pantry' => [],
            'recipes' => [['key' => 'idea-1', 'source' => 'ai', 'name' => 'Lasagne', 'servings' => 2, 'ingredients' => [['amount' => 500, 'unit' => 'g', 'name' => 'Hackfleisch']]]],
        ])->assertOk();
        Http::assertSent(fn (Request $request) => array_column(json_decode($request['input'][0]['content'][0]['text'], true)['offers'], 'name') === ['Rindshackfleisch']);

        $recipe = PlannedRecipe::forceCreate([
            'user_id' => $user->id, 'key' => 'idea-0190a0b0-0000-7000-8000-000000000009', 'source' => 'ai', 'name' => 'Lasagne', 'servings' => 2,
            'data' => ['ingredients' => [['amount' => 500, 'unit' => 'g', 'name' => 'Hackfleisch']]],
        ]);
        $this->actingAs($user)->postJson("/planned-recipes/{$recipe->id}/plan", ['use_offers' => true, 'pantry' => []])
            ->assertOk()->assertJsonPath('recipe.uses_offers', ['Rindshackfleisch']);
        // Older clients send the ticked ids (none: no offers).
        $this->actingAs($user)->postJson("/planned-recipes/{$recipe->id}/plan", ['pantry' => []])
            ->assertOk()->assertJsonPath('recipe.uses_offers', []);
    }
}
