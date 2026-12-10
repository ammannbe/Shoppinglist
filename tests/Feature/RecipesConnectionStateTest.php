<?php

namespace Tests\Feature;

use App\Models\User;
use App\Recipes\RecipesClient;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/**
 * The connection to the recipe app on several devices: Passport rotates the refresh token and
 * revokes the old access token on every refresh, so a request with an older copy of the tokens
 * (another device, a parallel or longer request) must use the stored ones instead of ending the
 * connection; the device learns the server's state with the answers.
 */
class RecipesConnectionStateTest extends TestCase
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

    private function connected(int $expiresAt): User
    {
        $user = User::factory()->create();
        $user->forceFill(['recipes_connection' => [
            'access_token' => 'token', 'refresh_token' => 'refresh', 'expires_at' => $expiresAt,
            'account' => ['name' => 'Beni', 'email' => 'beni@example.ch'],
        ]])->save();

        return $user;
    }

    /**
     * Recipe app like Passport: only the newest access token works, a used refresh token is refused.
     *
     * @param  array<string, string>  $refreshes  refresh token => new access token
     */
    private function fakeRecipeApp(string $validToken, array $refreshes): void
    {
        Http::fake(function (Request $request) use (&$validToken, &$refreshes) {
            // Anything else (connecting again) is answered by a later fake.
            if (($request->data()['grant_type'] ?? null) === 'authorization_code' || str_ends_with($request->url(), '/api/user')) {
                return null;
            }
            if (str_ends_with($request->url(), '/oauth/token')) {
                $new = $refreshes[$request['refresh_token']] ?? null;
                if ($new === null) {
                    return Http::response(['error' => 'invalid_grant', 'message' => 'The refresh token is invalid.'], 400);
                }
                unset($refreshes[$request['refresh_token']]);
                $validToken = $new;

                return Http::response(['access_token' => $new, 'refresh_token' => 'refresh-'.$new, 'expires_in' => 3600]);
            }

            if ($request->header('Authorization') !== ['Bearer '.$validToken]) {
                return Http::response(['message' => 'Unauthenticated.'], 401);
            }

            return Http::response(['data' => [['id' => 7, 'name' => 'Lasagne']]]);
        });
    }

    private function tokenRequests(): int
    {
        return Http::recorded(fn (Request $request) => str_ends_with($request->url(), '/oauth/token'))->count();
    }

    public function test_two_devices_refreshing_an_expired_token_keep_the_connection(): void
    {
        $user = $this->connected(now()->subMinute()->timestamp);
        // Both devices' requests loaded the user before either refreshed.
        $deviceA = User::find($user->id);
        $deviceB = User::find($user->id);
        $this->fakeRecipeApp('token', ['refresh' => 'new']);

        $recipes = app(RecipesClient::class);
        $this->assertSame('Lasagne', $recipes->get($deviceA, '/api/recipes')['data'][0]['name']);
        // The refresh token of device B's copy was used up by A: B takes the stored tokens.
        $this->assertSame('Lasagne', $recipes->get($deviceB, '/api/recipes')['data'][0]['name']);

        $this->assertSame(1, $this->tokenRequests(), 'refreshed once');
        $this->assertTrue(RecipesClient::connected($user->fresh()));
        $this->assertSame('new', $user->fresh()->recipes_connection['access_token']);
    }

    public function test_a_request_with_tokens_revoked_by_another_refresh_keeps_the_connection(): void
    {
        $user = $this->connected(now()->addHour()->timestamp);
        // E.g. a longer AI request loaded the user, then another request refreshed the tokens.
        $stale = User::find($user->id);
        $this->fakeRecipeApp('new', []);
        $user->forceFill(['recipes_connection' => [...$user->recipes_connection, 'access_token' => 'new', 'refresh_token' => 'refresh-new']])->save();

        $this->assertSame('Lasagne', app(RecipesClient::class)->get($stale, '/api/recipes')['data'][0]['name']);

        $this->assertSame(0, $this->tokenRequests());
        $this->assertSame('new', $user->fresh()->recipes_connection['access_token']);
    }

    public function test_the_planner_search_keeps_working_after_another_device_refreshed(): void
    {
        $user = $this->connected(now()->subMinute()->timestamp);
        $this->fakeRecipeApp('token', ['refresh' => 'new']);
        $other = User::find($user->id);
        app(RecipesClient::class)->get($other, '/api/recipes');

        // Before: the stale copy refreshed with the used refresh token, the connection was dropped and the
        // planner answered «Verbinde zuerst …» while the settings (loaded earlier) still said connected.
        $this->actingAs($user)->postJson('/planner/recipe-search', ['query' => 'Lasagne'])
            ->assertOk()
            ->assertJsonPath('recipes.0.name', 'Lasagne');
        $this->actingAs($user->fresh())->getJson('/me')->assertJsonPath('recipes.connected', true);
    }

    public function test_a_refused_refresh_token_asks_to_connect_again(): void
    {
        $user = $this->connected(now()->subMinute()->timestamp);
        $this->fakeRecipeApp('token', []);

        $this->actingAs($user)->postJson('/planner/recipe-search', ['query' => 'Lasagne'])
            ->assertStatus(409)
            ->assertJsonPath('message', 'The connection to Kochbuch has expired. Please connect again.')
            ->assertJsonPath('recipe_app.connected', false)
            ->assertJsonPath('recipe_app.expired', true);

        $connection = $user->fresh()->recipes_connection;
        $this->assertArrayNotHasKey('access_token', $connection);
        $this->assertArrayNotHasKey('refresh_token', $connection);
        $this->assertSame('Beni', $connection['account']['name']);

        $this->actingAs($user->fresh())->getJson('/me')
            ->assertJsonPath('recipes.connected', false)
            ->assertJsonPath('recipes.expired', true);

        // Connecting again clears it.
        Http::fake([
            'recipes.test/oauth/token' => Http::response(['access_token' => 'at', 'refresh_token' => 'rt', 'expires_in' => 3600]),
            'recipes.test/api/user' => Http::response(['id' => 3, 'name' => 'Beni', 'email' => 'beni@example.ch']),
        ]);
        $this->actingAs($user)->get('/recipes/connect?from=planner');
        $this->actingAs($user)->get('/recipes/callback?code=abc&state='.session('recipes_oauth_state'))->assertRedirect('/?recipes=connected#/planner');
        $this->assertArrayNotHasKey('expired_at', $user->fresh()->recipes_connection);
        $this->actingAs($user->fresh())->getJson('/me')
            ->assertJsonPath('recipes.connected', true)
            ->assertJsonPath('recipes.expired', false);
    }

    public function test_a_failing_recipe_app_does_not_end_the_connection(): void
    {
        $user = $this->connected(now()->subMinute()->timestamp);
        Http::fake(['recipes.test/*' => Http::response('Down', 500)]);

        $this->actingAs($user)->postJson('/planner/recipe-search', ['query' => 'Lasagne'])->assertStatus(502);

        $this->assertTrue(RecipesClient::connected($user->fresh()));
    }

    public function test_without_connection_the_device_learns_the_state(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user)->postJson('/planner/recipe-search', ['query' => 'Lasagne'])
            ->assertStatus(409)
            ->assertJsonPath('message', 'Connect Kochbuch first.')
            ->assertJsonPath('recipe_app.connected', false)
            ->assertJsonPath('recipe_app.expired', false);

        // "Disconnect" is no expiry.
        $connected = $this->connected(now()->addHour()->timestamp);
        $this->actingAs($connected)->deleteJson('/recipes/connection')->assertNoContent();
        $this->actingAs($connected->fresh())->getJson('/me')
            ->assertJsonPath('recipes.connected', false)
            ->assertJsonPath('recipes.expired', false);
    }

    public function test_suggestions_send_the_connection_state_along(): void
    {
        $user = User::factory()->create();
        Http::fake(['openai.test/*' => Http::response(['output' => [['type' => 'message', 'content' => [['type' => 'output_text', 'text' => json_encode(['picks' => [], 'ideas' => []])]]]]])]);

        $this->actingAs($user)->postJson('/planner/suggestions', [
            'offers' => [['store' => 'M', 'name' => 'Rüebli']], 'pantry' => [], 'servings' => 2, 'count' => 1, 'ideas' => true,
        ])->assertOk()->assertJsonPath('recipe_app.connected', false);
    }
}
