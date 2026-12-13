<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Tests\TestCase;

class PreferenceTest extends TestCase
{
    use RefreshDatabase;

    public function test_defaults_are_returned_until_changed(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user)->getJson('/me')->assertJsonPath('preferences.row_actions', 'swipe');

        $this->actingAs($user)->putJson('/preferences', ['row_actions' => 'longpress'])->assertNoContent();

        $this->actingAs($user->fresh())->getJson('/me')->assertJsonPath('preferences.row_actions', 'longpress');
    }

    public function test_standard_shops_can_be_hidden(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user)->getJson('/me')->assertJsonPath('preferences.hidden_stores', []);
        $this->actingAs($user)->putJson('/preferences', ['hidden_stores' => ['D', 'L']])->assertNoContent();
        $this->actingAs($user->fresh())->getJson('/me')->assertJsonPath('preferences.hidden_stores', ['D', 'L'])
            ->assertJsonPath('preferences.row_actions', 'swipe');

        $this->actingAs($user)->putJson('/preferences', ['hidden_stores' => []])->assertNoContent();
        $this->actingAs($user->fresh())->getJson('/me')->assertJsonPath('preferences.hidden_stores', []);

        $this->actingAs($user)->putJson('/preferences', ['hidden_stores' => 'D'])->assertUnprocessable();
    }

    public function test_the_country_of_the_shops_is_stored(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user)->getJson('/me')->assertJsonPath('preferences.country', null);
        $this->actingAs($user)->putJson('/preferences', ['country' => 'DE', 'hidden_stores' => ['Volg']])->assertNoContent();
        $this->actingAs($user->fresh())->getJson('/me')->assertJsonPath('preferences.country', 'DE')
            ->assertJsonPath('preferences.hidden_stores', ['Volg']);

        $this->actingAs($user)->putJson('/preferences', ['country' => 'FR'])->assertUnprocessable();
    }

    public function test_the_region_of_shops_with_regional_offers_is_stored(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user)->getJson('/me')->assertJsonPath('preferences.regions', [])
            ->assertJsonPath('regions.M.migros-aare', 'Migros Aare (AG, BE, SO)');
        $this->actingAs($user)->putJson('/preferences', ['regions' => ['M' => 'migros-aare']])->assertNoContent();
        $this->actingAs($user->fresh())->getJson('/me')->assertJsonPath('preferences.regions', ['M' => 'migros-aare']);

        $this->actingAs($user)->putJson('/preferences', ['regions' => ['M' => null]])->assertNoContent();
        $this->actingAs($user->fresh())->getJson('/me')->assertJsonPath('preferences.regions', []);

        $this->actingAs($user)->putJson('/preferences', ['regions' => ['M' => 'migros-bern']])->assertUnprocessable();
        $this->actingAs($user)->putJson('/preferences', ['regions' => ['C' => 'migros-aare']])->assertUnprocessable();
    }

    public function test_me_lists_the_foods_in_season(): void
    {
        $this->travelTo(Carbon::parse('2026-07-10 12:00', 'Europe/Zurich'));

        $season = $this->actingAs(User::factory()->create())->getJson('/me')->assertOk()->json('season');

        $this->assertSame(7, $season['month']);
        $this->assertContains('Zucchetti', $season['foods']);
        $this->assertNotContains('Rosenkohl', $season['foods']);
    }

    public function test_the_options_of_the_week_planner_are_stored_and_validated(): void
    {
        $user = User::factory()->create();
        $this->actingAs($user)->getJson('/me')->assertJsonPath('preferences.planner', []);

        $options = ['persons' => 3, 'count' => 5, 'ideas' => false, 'wishes' => ['vegetarian', 'quick'], 'wish_text' => 'mit Reis', 'use_offers' => true, 'use_pantry' => false, 'household_size' => 3];
        $this->actingAs($user)->putJson('/preferences', ['planner' => $options])->assertNoContent();
        $this->actingAs($user->fresh())->getJson('/me')->assertJsonPath('preferences.planner', $options);

        foreach ([
            ['persons' => 0], ['persons' => 21], ['count' => 11], ['ideas' => 'maybe'], ['wishes' => ['spicy']], ['wishes' => ['quick', 'quick']],
            ['wish_text' => str_repeat('a', 501)], ['use_offers' => 'yes'], ['household_size' => 0], ['unknown' => 1], 'text',
        ] as $invalid) {
            $this->actingAs($user)->putJson('/preferences', ['planner' => $invalid])->assertUnprocessable();
        }
        // Nothing invalid was stored, other settings stay.
        $this->assertSame($options, $user->fresh()->preferences['planner']);
    }

    public function test_retired_wish_chips_of_cached_clients_are_still_accepted(): void
    {
        $user = User::factory()->create();
        $options = ['wishes' => ['vegan', 'quick', 'no_pork', 'light']];

        // The chips vegan, no pork and light are gone from the planner page; older cached clients may still send them.
        $this->actingAs($user)->putJson('/preferences', ['planner' => $options])->assertNoContent();
        $this->assertSame($options, $user->fresh()->preferences['planner']);
    }

    public function test_the_scanner_settings_default_to_on_and_can_be_turned_off(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user)->getJson('/me')
            ->assertJsonPath('preferences.scan_wedge', true)
            ->assertJsonPath('preferences.scan_sound', true);

        $this->actingAs($user)->putJson('/preferences', ['scan_sound' => false])->assertNoContent();
        $this->actingAs($user->fresh())->getJson('/me')
            ->assertJsonPath('preferences.scan_sound', false)
            ->assertJsonPath('preferences.scan_wedge', true);

        $this->actingAs($user)->putJson('/preferences', ['scan_sound' => 'loud'])->assertUnprocessable();
    }

    public function test_invalid_values_and_guests_are_rejected(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user)->putJson('/preferences', ['row_actions' => 'shake'])->assertUnprocessable();
        $this->app['auth']->forgetGuards();
        $this->putJson('/preferences', ['row_actions' => 'swipe'])->assertUnauthorized();
    }
}
