<?php

namespace Tests\Feature;

use App\Ai\AiBudget;
use App\Ai\AiCapability;
use App\Ai\AiConfig;
use App\Ai\AiException;
use App\Ai\AiGateway;
use App\Ai\AiInput;
use App\Ai\AiPrices;
use App\Ai\AudioClip;
use App\Ai\Credentials\CredentialChain;
use App\Ai\Credentials\CredentialResolver;
use App\Ai\Credentials\Credentials;
use App\Ai\Credentials\GlobalKeyResolver;
use App\Ai\StructuredRequest;
use App\Ai\TranscriptionRequest;
use App\Ai\Usage;
use App\Models\AiUsage;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Sleep;
use Tests\TestCase;

/**
 * Metering (ai_usages, one row per request, no content), costs from config ai.prices, the monthly budget
 * of the app's key per user, ai:usage and ai:prune-usage. Providers faked.
 */
class AiUsageTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        config([
            'services.openai.key' => 'openai-key',
            'services.openai.url' => 'https://openai.test/v1',
            'ai.providers.mistral.key' => 'mistral-key',
            'services.recipes.url' => '',
        ]);
        Sleep::fake();
        Carbon::setTestNow(Carbon::parse('2026-12-24 10:00', 'Europe/Zurich'));
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        parent::tearDown();
    }

    private function answer(array $data = ['ok' => true], int $input = 1_000_000, int $cached = 200_000, int $output = 100_000): array
    {
        return [
            'model' => 'gpt-6-luna-2026-11-01',
            'output' => [['type' => 'message', 'content' => [['type' => 'output_text', 'text' => json_encode($data)]]]],
            'usage' => ['input_tokens' => $input, 'input_tokens_details' => ['cached_tokens' => $cached], 'output_tokens' => $output, 'output_tokens_details' => ['reasoning_tokens' => 40_000]],
        ];
    }

    private function request(): StructuredRequest
    {
        return new StructuredRequest('Secret instructions', [AiInput::text('Private shopping list')], 'answer', ['type' => 'object', 'properties' => ['ok' => ['type' => 'boolean']], 'required' => ['ok'], 'additionalProperties' => false]);
    }

    private function ask(?User $user, string $feature = 'planner.suggestions'): void
    {
        app(AiGateway::class)->run($feature, $user, AiCapability::TEXT, $this->request());
    }

    private function spent(User $user, int $micros, string $source = Credentials::GLOBAL, ?Carbon $at = null): void
    {
        AiUsage::create(['user_id' => $user->id, 'feature' => 'planner.suggestions', 'capability' => 'text', 'provider' => 'openai', 'model' => 'gpt-6-luna',
            'key_source' => $source, 'status' => 'ok', 'cost_micros' => $micros, 'created_at' => $at ?? now()]);
    }

    public function test_every_request_gets_a_row_without_content(): void
    {
        Http::fake(['openai.test/*' => Http::response($this->answer(), 200, ['x-request-id' => 'req_1'])]);
        $user = User::factory()->create();

        $this->ask($user);

        $row = AiUsage::sole();
        $this->assertSame($user->id, $row->user_id);
        $this->assertSame(['planner.suggestions', 'text', 'openai', 'gpt-6-luna', 'global', 'ok'], [$row->feature, $row->capability, $row->provider, $row->model, $row->key_source, $row->status]);
        $this->assertSame([1_000_000, 200_000, 100_000, 40_000], [$row->input_tokens, $row->cached_input_tokens, $row->output_tokens, $row->reasoning_tokens]);
        // 800k × 0.10 + 200k × 0.01 + 100k × 0.50 USD per 1M = 0.08 + 0.002 + 0.05 USD.
        $this->assertSame(132_000, $row->cost_micros);
        $this->assertSame('2026-12-25', $row->price_version);
        $this->assertSame('req_1', $row->provider_request_id);

        $columns = Schema::getColumnListing('ai_usages');
        foreach (['prompt', 'instructions', 'input', 'content', 'text', 'transcript', 'answer', 'image', 'audio'] as $forbidden) {
            $this->assertNotContains($forbidden, $columns);
        }
        $this->assertStringNotContainsString('Private shopping list', json_encode($row->getAttributes()));
    }

    public function test_failures_and_unreadable_answers_are_metered_too(): void
    {
        $user = User::factory()->create();
        Http::fake(['openai.test/*' => Http::sequence()
            ->push('down', 500)->push('down', 500)->push('down', 500)
            ->push(['error' => ['code' => 'rate_limit_exceeded']], 429)->push([], 429)->push([], 429)
            ->push(['output' => [['type' => 'message', 'content' => [['type' => 'output_text', 'text' => 'no json']]]], 'usage' => ['input_tokens' => 10, 'output_tokens' => 5]])]);

        foreach (range(1, 3) as $ignored) {
            try {
                $this->ask($user);
            } catch (AiException) {
            }
        }

        $this->assertSame(['error', 'rate_limited', 'error'], AiUsage::orderBy('id')->pluck('status')->all());
        $this->assertSame(10, AiUsage::where('input_tokens', '>', 0)->sole()->input_tokens);
    }

    public function test_system_requests_have_no_user(): void
    {
        Http::fake(['openai.test/*' => Http::response($this->answer())]);
        config(['ai.budget.monthly_usd' => 0]);

        $this->ask(null, 'offers.import');

        $this->assertNull(AiUsage::sole()->user_id);
        $this->assertSame('offers.import', AiUsage::sole()->feature);
    }

    public function test_costs_follow_the_prices_with_the_eu_surcharge_and_unknown_models_are_not_priced(): void
    {
        // Mistral Small 4 has no cached price: cached tokens at the input price; EU +10 %.
        $this->assertSame(825_000, AiPrices::cost('mistral', 'mistral-small-2603', 'eu', new Usage(1_000_000, 500_000, 1_000_000)));
        $this->assertSame(750_000, AiPrices::cost('mistral', 'mistral-small-2603', 'global', new Usage(1_000_000, 500_000, 1_000_000)));
        // Audio per minute: 90 s of Voxtral = 1.5 × 0.0035 USD × 1.1.
        $this->assertSame(5775, AiPrices::cost('mistral', 'voxtral-mini-transcribe-3-0', 'eu', new Usage(audioMs: 90_000)));
        // Dated snapshots use the prices of their model.
        $this->assertSame(100_000, AiPrices::cost('openai', 'gpt-6-luna-2026-11-01', null, new Usage(1_000_000)));

        Log::spy();
        $this->assertNull(AiPrices::cost('openai', 'gpt-7-unknown', null, new Usage(10)));
        $this->assertNull(AiPrices::cost('openai', 'gpt-transcribe', null, new Usage(10)));
        Log::shouldHaveReceived('warning')->twice();
    }

    public function test_transcriptions_are_metered_by_audio_length(): void
    {
        config(['ai.capabilities.transcribe' => 'mistral']);
        Http::fake(['api.eu.mistral.ai/*' => Http::response(['text' => 'Milch', 'usage' => ['prompt_audio_seconds' => 60, 'prompt_tokens' => 10, 'completion_tokens' => 2]])]);

        app(AiGateway::class)->transcribe('voice.list', User::factory()->create(), new TranscriptionRequest(new AudioClip('audio'), 'de', ['Milch']));

        $row = AiUsage::sole();
        $this->assertSame([60_000, 'voxtral-mini-transcribe-3-0', 'mistral', 'transcribe'], [$row->audio_ms, $row->model, $row->provider, $row->capability]);
        $this->assertSame(3850, $row->cost_micros);
    }

    public function test_the_budget_is_unlimited_by_default(): void
    {
        Http::fake(['openai.test/*' => Http::response($this->answer())]);
        $user = User::factory()->create();
        $this->spent($user, 50_000_000);

        $this->ask($user);

        $this->assertNull(AiBudget::limitMicros());
        $this->assertSame(2, AiUsage::count());
        $this->actingAs($user)->getJson('/me')->assertJsonPath('ai_budget', null);
    }

    public function test_a_used_up_budget_answers_429_with_the_reset_date(): void
    {
        config(['ai.budget.monthly_usd' => 0.50]);
        Http::fake(['openai.test/*' => Http::response($this->answer())]);
        $user = User::factory()->create();
        $this->spent($user, 499_000);
        // Other months and other users' costs do not count.
        $this->spent($user, 9_000_000, at: now()->subMonth());
        $this->spent(User::factory()->create(), 9_000_000);

        $this->actingAs($user)->postJson('/planner/offers', ['text' => 'Milch −20 %'])
            ->assertStatus(429)
            ->assertJsonPath('reason', 'budget')
            ->assertJsonPath('resets_at', '2027-01-01T00:00:00+01:00')
            ->assertJsonPath('message', __('Your AI quota for this month is used up. It is available again from :date.', ['date' => '01.01.2027']));
        $this->assertSame('Dein KI-Kontingent für diesen Monat ist aufgebraucht. Ab dem 01.01.2027 steht es wieder zur Verfügung.',
            __('Your AI quota for this month is used up. It is available again from :date.', ['date' => '01.01.2027'], 'de_CH'));

        Http::assertNothingSent();
        $this->assertSame(1, AiUsage::where('status', AiUsage::BUDGET)->where('user_id', $user->id)->count());

        // The next month starts afresh.
        Carbon::setTestNow(Carbon::parse('2027-01-01 00:05', 'Europe/Zurich'));
        $this->actingAs($user)->postJson('/planner/offers', ['text' => 'Milch −20 %'])->assertOk();
    }

    public function test_the_cached_sum_grows_with_every_request(): void
    {
        config(['ai.budget.monthly_usd' => 0.30]);
        Http::fake(['openai.test/*' => Http::response($this->answer())]);
        $user = User::factory()->create();

        $this->assertSame(0, AiBudget::usedMicros($user));
        $this->ask($user);
        $this->ask($user);
        $this->assertSame(264_000, AiBudget::usedMicros($user));
        $this->assertSame(264_000, (int) Cache::get('ai-budget:'.$user->id.':2026-12'));

        // 264k + the estimate is below 300k: one more; then 396k is above.
        $this->ask($user);
        $this->expectException(AiException::class);
        $this->ask($user);
    }

    public function test_own_keys_are_metered_but_not_capped(): void
    {
        config(['ai.budget.monthly_usd' => 0]);
        $own = new class implements CredentialResolver
        {
            public function resolve(?User $user, string $capability): ?Credentials
            {
                return $user ? new Credentials('openai', 'own-key', AiConfig::baseUrl('openai'), Credentials::USER_APP) : null;
            }
        };
        $this->app->instance(CredentialResolver::class, new CredentialChain([$own, new GlobalKeyResolver]));
        Http::fake(['openai.test/*' => Http::response($this->answer())]);
        $user = User::factory()->create();

        $this->ask($user);
        $this->ask($user);

        $this->assertSame(2, AiUsage::where('key_source', Credentials::USER_APP)->where('status', 'ok')->count());
        $this->assertSame(0, AiBudget::usedMicros($user));
    }

    public function test_status_tells_used_limit_and_reset(): void
    {
        $user = User::factory()->create();
        $this->spent($user, 1_200_000);
        $this->spent($user, 300_000, Credentials::USER_ACCOUNT);

        $this->assertSame(['used_micros' => 1_200_000, 'limit_micros' => null, 'remaining_micros' => null, 'exceeded' => false, 'resets_at' => '2027-01-01T00:00:00+01:00'], AiBudget::status($user));

        config(['ai.budget.monthly_usd' => 1.0]);
        Cache::flush();
        $this->assertSame(['used_micros' => 1_200_000, 'limit_micros' => 1_000_000, 'remaining_micros' => 0, 'exceeded' => true, 'resets_at' => '2027-01-01T00:00:00+01:00'], AiBudget::status($user));
        $this->actingAs($user)->getJson('/me')->assertJsonPath('ai_budget.exceeded', true)->assertJsonPath('ai_budget.limit_micros', 1_000_000);
    }

    public function test_the_usage_report_and_the_pruning(): void
    {
        $user = User::factory()->create(['email' => 'anna@example.com']);
        $this->spent($user, 1_500_000);
        $this->spent($user, 500_000);
        AiUsage::create(['user_id' => null, 'feature' => 'offers.import', 'capability' => 'text', 'provider' => 'mistral', 'model' => 'mistral-small-2603',
            'key_source' => 'global', 'status' => 'ok', 'input_tokens' => 5000, 'cost_micros' => null, 'created_at' => now()]);
        $this->spent($user, 7_000_000, at: Carbon::parse('2024-11-01'));

        $this->artisan('ai:usage')
            ->expectsOutputToContain('AI usage 2026-12')
            ->expectsOutputToContain('anna@example.com')
            ->expectsOutputToContain('2.0000')
            ->expectsOutputToContain('(system)')
            ->assertSuccessful();
        $this->artisan('ai:usage', ['--user' => 'anna@example.com', '--feature' => 'planner.suggestions'])->doesntExpectOutputToContain('(system)')->assertSuccessful();
        $this->artisan('ai:usage', ['--month' => '2024-11'])->expectsOutputToContain('7.0000')->assertSuccessful();
        $this->artisan('ai:usage', ['--month' => 'soon'])->assertFailed();

        $this->artisan('ai:prune-usage')->expectsOutputToContain('Pruned 1')->assertSuccessful();
        $this->assertSame(3, AiUsage::count());
    }

    public function test_deleting_a_user_keeps_the_costs_without_the_user(): void
    {
        $user = User::factory()->create();
        $this->spent($user, 100);

        $user->delete();

        $this->assertNull(AiUsage::sole()->user_id);
    }
}
