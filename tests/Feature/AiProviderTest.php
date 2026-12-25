<?php

namespace Tests\Feature;

use App\Ai\AiAccess;
use App\Ai\AiCapability;
use App\Ai\AiConfig;
use App\Ai\AiException;
use App\Ai\AiGateway;
use App\Ai\AiInput;
use App\Ai\AudioClip;
use App\Ai\Credentials\CredentialChain;
use App\Ai\Credentials\CredentialResolver;
use App\Ai\Credentials\Credentials;
use App\Ai\Credentials\GlobalKeyResolver;
use App\Ai\StructuredRequest;
use App\Ai\TranscriptionRequest;
use App\Ai\Usage;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Request;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Sleep;
use Tests\TestCase;

/**
 * The provider layer (App\Ai): OpenAI and Mistral through the same Responses API, transcription,
 * retries, error mapping, usage and the key resolvers. Everything faked, no real requests (there is
 * no Mistral key: its behaviour is the documented one, see config/ai.php).
 */
class AiProviderTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        config([
            'services.openai.key' => 'openai-key',
            'services.openai.url' => 'https://openai.test/v1',
            'ai.providers.mistral.key' => 'mistral-key',
            'ai.retry.base_ms' => 1000,
        ]);
        Sleep::fake();
    }

    /** @param  array<string, mixed>  $data */
    private function answer(array $data = ['ok' => true], array $usage = []): array
    {
        return [
            'id' => 'resp_123',
            'model' => 'answering-model',
            'output' => [
                ['type' => 'reasoning', 'summary' => []],
                ['type' => 'message', 'content' => [['type' => 'output_text', 'text' => json_encode($data)]]],
            ],
            'usage' => $usage ?: [
                'input_tokens' => 1200, 'input_tokens_details' => ['cached_tokens' => 200],
                'output_tokens' => 300, 'output_tokens_details' => ['reasoning_tokens' => 120], 'total_tokens' => 1500,
            ],
        ];
    }

    private function request(array $content = []): StructuredRequest
    {
        return new StructuredRequest('Answer with ok.', $content ?: [AiInput::text('Hello')], 'answer', [
            'type' => 'object', 'properties' => ['ok' => ['type' => 'boolean']], 'required' => ['ok'], 'additionalProperties' => false,
        ]);
    }

    private function gateway(): AiGateway
    {
        return app(AiGateway::class);
    }

    /**
     * Multipart parts of a faked request by name (repeated names in order).
     *
     * @return array<string, list<string>>
     */
    private function parts(Request $request): array
    {
        $parts = [];
        foreach ($request->data() as $part) {
            if (! isset($part['filename'])) {
                $parts[$part['name']][] = (string) $part['contents'];
            }
        }

        return $parts;
    }

    public function test_openai_gets_the_responses_payload_as_before(): void
    {
        Http::fake(['openai.test/*' => Http::response($this->answer(), 200, ['x-request-id' => 'req_openai'])]);
        $user = User::factory()->create();

        $result = $this->gateway()->run('test.feature', $user, AiCapability::TEXT, $this->request());

        $this->assertSame(['ok' => true], $result->data);
        $this->assertSame('req_openai', $result->requestId);
        Http::assertSent(function (Request $request) {
            return $request->url() === 'https://openai.test/v1/responses'
                && $request->hasHeader('Authorization', 'Bearer openai-key')
                && $request['model'] === 'gpt-6-luna'
                && $request['store'] === false
                && $request['reasoning'] === ['effort' => 'low']
                && $request['text']['format']['type'] === 'json_schema'
                && $request['text']['format']['strict'] === true
                && $request['input'][0]['content'][0] === ['type' => 'input_text', 'text' => 'Hello']
                && ! isset($request['safety_identifier']);
        });
    }

    public function test_openai_gets_a_hashed_safety_identifier_when_turned_on(): void
    {
        config(['ai.providers.openai.safety_identifier' => true]);
        Http::fake(['openai.test/*' => Http::response($this->answer())]);
        $user = User::factory()->create();

        $this->gateway()->run('test.feature', $user, AiCapability::TEXT, $this->request());
        $this->gateway()->run('offers.import', null, AiCapability::TEXT, $this->request());

        $sent = Http::recorded()->map(fn ($pair) => $pair[0]['safety_identifier'] ?? null)->all();
        $this->assertMatchesRegularExpression('/^[0-9a-f]{32}$/', $sent[0]);
        $this->assertNotSame((string) $user->id, $sent[0]);
        $this->assertNull($sent[1]);
    }

    public function test_reasoning_is_only_sent_to_models_that_take_it(): void
    {
        $this->assertSame('low', AiConfig::reasoningEffort('openai', 'gpt-6-luna'));
        $this->assertSame('low', AiConfig::reasoningEffort('openai', 'o4-mini'));
        $this->assertNull(AiConfig::reasoningEffort('openai', 'gpt-4.1-mini'));
        // Mistral Small 4 takes only none or high (a real request refused low); others fall back to the cheapest.
        $this->assertSame('none', AiConfig::reasoningEffort('mistral', 'mistral-small-2603'));
        config(['ai.providers.mistral.reasoning_effort' => 'low']);
        $this->assertSame('none', AiConfig::reasoningEffort('mistral', 'mistral-small-2603'));
        $this->assertSame('low', AiConfig::reasoningEffort('mistral', 'mistral-large-4-0'));
        config(['ai.providers.mistral.reasoning_effort' => 'high']);
        $this->assertSame('high', AiConfig::reasoningEffort('mistral', 'mistral-small-2603'));
        $this->assertNull(AiConfig::reasoningEffort('mistral', 'mistral-5-nano'));
        $this->assertNull(AiConfig::reasoningEffort('mistral', 'ministral-8b-2512'));

        config(['services.openai.model' => 'gpt-4.1-mini']);
        Http::fake(['openai.test/*' => Http::response($this->answer())]);
        $this->gateway()->run('test.feature', null, AiCapability::TEXT, $this->request());
        Http::assertSent(fn (Request $request) => $request['model'] === 'gpt-4.1-mini' && ! isset($request['reasoning']));

        config(['services.openai.reasoning_effort' => '', 'services.openai.model' => 'gpt-6-luna']);
        $this->assertNull(AiConfig::reasoningEffort('openai', 'gpt-6-luna'));
    }

    public function test_mistral_uses_the_eu_endpoint_without_openai_fields(): void
    {
        config(['ai.provider' => 'mistral']);
        Http::fake(['api.eu.mistral.ai/*' => Http::response($this->answer())]);

        $result = $this->gateway()->run('test.feature', User::factory()->create(), AiCapability::TEXT, $this->request());

        $this->assertSame('mistral', $result->provider);
        $this->assertSame('resp_123', $result->requestId);
        Http::assertSent(function (Request $request) {
            return $request->url() === 'https://api.eu.mistral.ai/v1/responses'
                && $request->hasHeader('Authorization', 'Bearer mistral-key')
                && $request['model'] === 'mistral-small-2603'
                && $request['reasoning'] === ['effort' => 'none']
                && $request['text']['format']['schema']['required'] === ['ok']
                && ! isset($request['store'])
                && ! isset($request['safety_identifier']);
        });
        Http::assertNotSent(fn (Request $request) => str_contains($request->url(), 'openai.test'));
    }

    public function test_mistral_region_and_models_come_from_the_config(): void
    {
        config(['ai.provider' => 'mistral', 'ai.providers.mistral.region' => 'global', 'ai.providers.mistral.models.text' => 'mistral-5-nano']);
        Http::fake(['api.mistral.ai/*' => Http::response($this->answer())]);

        $this->gateway()->run('test.feature', null, AiCapability::TEXT, $this->request());

        Http::assertSent(fn (Request $request) => $request->url() === 'https://api.mistral.ai/v1/responses'
            && $request['model'] === 'mistral-5-nano' && ! isset($request['reasoning']));

        // A region that is not listed is not configured (no free URLs).
        config(['ai.providers.mistral.region' => 'us']);
        $this->assertNull(AiConfig::baseUrl('mistral'));
        $this->assertFalse(AiAccess::configured());
    }

    public function test_each_capability_can_use_its_own_provider(): void
    {
        config(['ai.capabilities.vision' => 'mistral']);
        Http::fake([
            'openai.test/*' => Http::response($this->answer(['items' => [['name' => 'Milch', 'amount' => null]]])),
            'api.eu.mistral.ai/*' => Http::response($this->answer(['items' => [['name' => 'Eier', 'amount' => '6 Stk.']]])),
        ]);
        $user = User::factory()->create();

        $this->actingAs($user)->post('/planner/pantry', ['photos' => [UploadedFile::fake()->image('fridge.jpg')]], ['Accept' => 'application/json'])
            ->assertOk()->assertJsonPath('items.0.name', 'Eier');
        $this->actingAs($user)->postJson('/planner/offers', ['text' => 'Milch −20 %'])->assertOk();

        Http::assertSent(fn (Request $request) => str_contains($request->url(), 'mistral.ai')
            && $request['input'][0]['content'][1]['type'] === 'input_image' && $request['input'][0]['content'][1]['detail'] === 'high');
        Http::assertSent(fn (Request $request) => str_contains($request->url(), 'openai.test') && str_contains(json_encode($request['input']), 'Milch'));
    }

    public function test_only_the_openai_key_keeps_everything_as_before(): void
    {
        config(['ai.providers.mistral.key' => null]);

        $this->assertTrue(AiAccess::configured(AiCapability::TEXT));
        $this->assertTrue(AiAccess::configured(AiCapability::VISION));
        $this->assertTrue(AiAccess::configured(AiCapability::TRANSCRIBE));

        // Mistral chosen without its key: not configured (never another provider in its place).
        config(['ai.capabilities.transcribe' => 'mistral']);
        $this->assertFalse(AiAccess::configured(AiCapability::TRANSCRIBE));
        $this->assertTrue(AiAccess::configured(AiCapability::TEXT));

        config(['ai.provider' => 'unknown']);
        $this->assertFalse(AiAccess::configured(AiCapability::TEXT));
    }

    public function test_the_former_openai_variables_configure_the_provider(): void
    {
        $names = ['OPENAI_API_KEY' => 'old-key', 'OPENAI_MODEL' => 'gpt-old', 'OPENAI_REASONING_EFFORT' => 'medium', 'OPENAI_URL' => 'https://old.test/v1/', 'OPENAI_TIMEOUT' => '99'];
        $cleared = ['AI_PROVIDER', 'AI_TEXT_PROVIDER', 'AI_VISION_PROVIDER', 'AI_TRANSCRIBE_PROVIDER', 'OPENAI_TEXT_MODEL', 'OPENAI_VISION_MODEL', 'OPENAI_TRANSCRIBE_MODEL', 'OPENAI_SAFETY_IDENTIFIER'];
        $backup = [];
        foreach ([...array_keys($names), ...$cleared] as $name) {
            $backup[$name] = [$_ENV[$name] ?? null, $_SERVER[$name] ?? null];
            unset($_ENV[$name], $_SERVER[$name]);
            putenv($name);
        }
        foreach ($names as $name => $value) {
            $_ENV[$name] = $_SERVER[$name] = $value;
        }

        try {
            config(['ai' => require config_path('ai.php'), 'services' => require config_path('services.php')]);
        } finally {
            foreach ($backup as $name => [$env, $server]) {
                unset($_ENV[$name], $_SERVER[$name]);
                if ($env !== null) {
                    $_ENV[$name] = $env;
                }
                if ($server !== null) {
                    $_SERVER[$name] = $server;
                }
            }
        }

        $this->assertSame('openai', AiConfig::providerFor(AiCapability::TEXT));
        $this->assertSame('openai', AiConfig::providerFor(AiCapability::VISION));
        $this->assertSame('old-key', AiConfig::key('openai'));
        $this->assertSame('https://old.test/v1', AiConfig::baseUrl('openai'));
        $this->assertSame('gpt-old', AiConfig::model('openai', AiCapability::TEXT));
        $this->assertSame('gpt-old', AiConfig::model('openai', AiCapability::VISION));
        $this->assertSame('gpt-transcribe', AiConfig::model('openai', AiCapability::TRANSCRIBE));
        $this->assertSame(99, AiConfig::timeout('openai'));
        $this->assertSame('medium', AiConfig::get('openai', 'reasoning_effort'));
        $this->assertFalse((bool) AiConfig::get('openai', 'safety_identifier'));
        $this->assertSame('eu', AiConfig::region('mistral'));
        $this->assertSame('mistral-small-2603', AiConfig::model('mistral', AiCapability::TEXT));
        $this->assertSame('voxtral-mini-transcribe-3-0', AiConfig::model('mistral', AiCapability::TRANSCRIBE));
    }

    public function test_rate_limits_and_server_errors_are_retried_with_retry_after(): void
    {
        Http::fake(['openai.test/*' => Http::sequence()
            ->push(['error' => ['code' => 'rate_limit_exceeded']], 429, ['Retry-After' => '3'])
            ->push('bad gateway', 502)
            ->push($this->answer())]);

        $result = $this->gateway()->run('test.feature', null, AiCapability::TEXT, $this->request());

        $this->assertSame(['ok' => true], $result->data);
        Http::assertSentCount(3);
        Sleep::assertSequence([Sleep::for(3000)->milliseconds(), Sleep::for(2000)->milliseconds()]);
    }

    public function test_connection_errors_are_retried_twice_then_fail_with_the_usual_message(): void
    {
        Http::fake(['openai.test/*' => fn () => throw new ConnectionException('Operation timed out')]);
        Log::spy();

        try {
            $this->gateway()->run('test.feature', null, AiCapability::TEXT, $this->request());
            $this->fail('No exception.');
        } catch (AiException $e) {
            $this->assertSame('The AI request failed.', $e->getMessage());
            $this->assertSame(503, $e->status);
            $this->assertNull($e->reason);
        }
        Sleep::assertSequence([Sleep::for(1000)->milliseconds(), Sleep::for(2000)->milliseconds()]);
        Log::shouldHaveReceived('warning')->withArgs(fn ($message, $context) => $message === 'AI request' && $context['attempts'] === 3 && $context['status'] === 'connection')->once();
    }

    public function test_client_errors_are_not_retried(): void
    {
        foreach ([400, 401, 403] as $status) {
            Http::fake(['openai.test/*' => Http::response(['error' => ['type' => 'invalid_request_error', 'message' => 'Secret input echoed']], $status)]);

            try {
                $this->gateway()->run('test.feature', null, AiCapability::TEXT, $this->request());
                $this->fail('No exception.');
            } catch (AiException $e) {
                $this->assertSame('The AI request failed.', $e->getMessage());
                $this->assertStringNotContainsString('Secret input', (string) $e->getPrevious()?->getMessage());
            }
            Http::assertSentCount(1);
        }
        Sleep::assertNeverSlept();
    }

    public function test_spend_limits_are_not_retried_and_have_their_own_message(): void
    {
        foreach ([[402, 'payment_required'], [429, 'insufficient_quota']] as [$status, $code]) {
            Http::fake(['*' => Http::response(['error' => ['code' => $code]], $status)]);

            $this->actingAs(User::factory()->create())->postJson('/planner/offers', ['text' => 'Milch −20 %'])
                ->assertStatus(503)
                ->assertJsonPath('message', __('The AI credit of this app is used up. Please try again later.'))
                ->assertJsonPath('reason', 'spend_limit');
            Http::assertSentCount(1);
        }
        Sleep::assertNeverSlept();
    }

    public function test_a_rate_limit_that_lasts_answers_busy(): void
    {
        Http::fake(['openai.test/*' => Http::response(['error' => ['code' => 'rate_limit_exceeded']], 429)]);
        $this->actingAs(User::factory()->create())->postJson('/planner/offers', ['text' => 'Milch −20 %'])
            ->assertStatus(503)->assertJsonPath('reason', 'rate_limited');
        Http::assertSentCount(3);
    }

    public function test_a_longer_retry_after_than_the_maximum_wait_is_not_waited_for(): void
    {
        Http::fake(['openai.test/*' => Http::response([], 429, ['Retry-After' => '120'])]);

        try {
            $this->gateway()->run('test.feature', null, AiCapability::TEXT, $this->request());
            $this->fail('No exception.');
        } catch (AiException $e) {
            $this->assertSame(AiException::RATE_LIMITED, $e->reason);
        }
        Http::assertSentCount(1);
        Sleep::assertNeverSlept();
    }

    public function test_usage_is_normalised_and_logged_without_content(): void
    {
        Http::fake(['openai.test/*' => Http::response($this->answer())]);
        Log::spy();

        $result = $this->gateway()->run('pantry.photo', User::factory()->create(), AiCapability::VISION, $this->request([
            AiInput::text('What is in the fridge?'), AiInput::file(UploadedFile::fake()->image('fridge.jpg')),
        ]));

        $this->assertSame(['input_tokens' => 1200, 'cached_input_tokens' => 200, 'output_tokens' => 300, 'reasoning_tokens' => 120, 'audio_ms' => null, 'images' => 1], $result->usage->toArray());
        Log::shouldHaveReceived('info')->withArgs(function ($message, $context) {
            $line = json_encode($context);

            return $message === 'AI request' && $context['feature'] === 'pantry.photo' && $context['provider'] === 'openai'
                && $context['key_source'] === 'global' && $context['usage']['input_tokens'] === 1200
                && ! str_contains($line, 'fridge') && ! str_contains($line, 'Answer with ok') && ! array_key_exists('user', $context);
        })->once();
    }

    public function test_an_unreadable_answer_is_reported_without_its_text(): void
    {
        Http::fake(['openai.test/*' => Http::response(['output' => [['type' => 'message', 'content' => [['type' => 'output_text', 'text' => 'Private shopping list, no JSON']]]]])]);

        try {
            $this->gateway()->run('test.feature', null, AiCapability::TEXT, $this->request());
            $this->fail('No exception.');
        } catch (AiException $e) {
            $this->assertSame('The AI answer could not be read.', $e->getMessage());
        }
        Http::assertSentCount(1);
    }

    public function test_openai_transcription_sends_language_and_keywords(): void
    {
        Http::fake(['openai.test/*' => Http::response(['text' => ' 2 Liter Milch und Rüebli ', 'usage' => ['type' => 'tokens', 'input_tokens' => 40, 'output_tokens' => 9]])]);
        $clip = new AudioClip('RIFF-audio', 'clip.webm', 'audio/webm', 4200);

        $result = $this->gateway()->run('voice.list', User::factory()->create(), AiCapability::TRANSCRIBE, new TranscriptionRequest($clip, 'de-CH', ['Rüebli', ' rüebli ', 'Milch', '']));

        $this->assertSame('2 Liter Milch und Rüebli', $result->text);
        $this->assertSame(4200, $result->usage->audioMs);
        $this->assertSame(40, $result->usage->inputTokens);
        Http::assertSent(function (Request $request) {
            $parts = $this->parts($request);

            return $request->url() === 'https://openai.test/v1/audio/transcriptions'
                && $request->isMultipart()
                && $request->hasFile('file', 'RIFF-audio', 'clip.webm')
                && $parts['model'] === ['gpt-transcribe']
                && $parts['languages[]'] === ['de']
                && $parts['keywords[]'] === ['Rüebli', 'Milch']
                && ! isset($parts['language'], $parts['context_bias']);
        });
    }

    public function test_older_openai_transcription_models_get_language_and_prompt(): void
    {
        config(['ai.providers.openai.models.transcribe' => 'whisper-1']);
        Http::fake(['openai.test/*' => Http::response(['text' => 'Milch', 'usage' => ['type' => 'duration', 'seconds' => 3]])]);

        $result = $this->gateway()->run('voice.list', null, AiCapability::TRANSCRIBE, new TranscriptionRequest(new AudioClip('audio'), 'de', ['Rüebli', 'Milch']));

        $this->assertSame(3000, $result->usage->audioMs);
        Http::assertSent(function (Request $request) {
            $parts = $this->parts($request);

            return $parts['model'] === ['whisper-1'] && $parts['language'] === ['de'] && $parts['prompt'] === ['Rüebli, Milch'] && ! isset($parts['keywords[]']);
        });
    }

    public function test_mistral_transcription_sends_language_and_context_bias(): void
    {
        config(['ai.capabilities.transcribe' => 'mistral']);
        Http::fake(['api.eu.mistral.ai/*' => Http::response([
            'model' => 'voxtral-mini-transcribe-3-0', 'text' => 'Zwei Liter Milch', 'language' => 'de',
            'usage' => ['prompt_audio_seconds' => 5, 'prompt_tokens' => 12, 'completion_tokens' => 6, 'total_tokens' => 18],
        ])]);

        $result = $this->gateway()->run('voice.list', null, AiCapability::TRANSCRIBE, new TranscriptionRequest(new AudioClip('audio', 'clip.m4a', 'audio/mp4'), 'de', ['Milch', 'Rüebli']));

        $this->assertSame('mistral', $result->provider);
        $this->assertSame('Zwei Liter Milch', $result->text);
        $this->assertSame(['input_tokens' => 12, 'cached_input_tokens' => 0, 'output_tokens' => 6, 'reasoning_tokens' => 0, 'audio_ms' => 5000, 'images' => 0], $result->usage->toArray());
        Http::assertSent(function (Request $request) {
            $parts = $this->parts($request);

            return $request->url() === 'https://api.eu.mistral.ai/v1/audio/transcriptions'
                && $request->hasHeader('Authorization', 'Bearer mistral-key')
                && $request->hasFile('file', 'audio', 'clip.m4a')
                && $parts['model'] === ['voxtral-mini-transcribe-3-0']
                && $parts['language'] === ['de']
                && $parts['context_bias'] === ['Milch', 'Rüebli']
                && ! isset($parts['response_format'], $parts['keywords[]']);
        });
    }

    public function test_mistral_transcription_takes_the_prompt_as_free_form_context(): void
    {
        config(['ai.capabilities.transcribe' => 'mistral']);
        Http::fake(['api.eu.mistral.ai/*' => Http::response(['model' => 'voxtral-mini-transcribe-3-1', 'text' => 'Senf', 'usage' => ['prompt_audio_seconds' => 2]])]);

        $this->gateway()->run('voice.compare', null, AiCapability::TRANSCRIBE, new TranscriptionRequest(new AudioClip('audio', 'clip.wav', 'audio/wav'), null, ['Senf'], 'Einkaufsliste auf Schweizerdeutsch'));

        Http::assertSent(function (Request $request) {
            $parts = $this->parts($request);

            return $parts['context_bias'] === ['Senf', 'Einkaufsliste auf Schweizerdeutsch'] && ! isset($parts['language']);
        });
    }

    public function test_usage_of_both_apis_is_parsed(): void
    {
        $this->assertSame(0, Usage::fromResponses(null)->inputTokens);
        $this->assertSame(1500, Usage::fromTranscription(['seconds' => 1.5])->audioMs);
        $this->assertSame(800, Usage::fromTranscription([], 800)->audioMs);
        $this->assertNull(Usage::fromTranscription(null)->audioMs);
    }

    public function test_the_resolvers_are_asked_local_then_account_then_global(): void
    {
        $fixed = fn (?Credentials $credentials) => new class($credentials) implements CredentialResolver
        {
            public function __construct(private ?Credentials $credentials) {}

            public function resolve(?User $user, string $capability): ?Credentials
            {
                return $user ? $this->credentials : null;
            }
        };
        $local = new Credentials('mistral', 'local-key', AiConfig::baseUrl('mistral'), Credentials::USER_APP, 'eu');
        $account = new Credentials('openai', 'account-key', AiConfig::baseUrl('openai'), Credentials::USER_ACCOUNT);
        $user = User::factory()->create();

        $chain = new CredentialChain([$fixed(null), $fixed($account), new GlobalKeyResolver]);
        $this->assertSame($account, $chain->resolve($user, AiCapability::TEXT));
        $this->assertSame(Credentials::GLOBAL, $chain->resolve(null, AiCapability::TEXT)->source);

        $chain = new CredentialChain([$fixed($local), $fixed($account), new GlobalKeyResolver]);
        $this->assertSame($local, $chain->resolve($user, AiCapability::TEXT));

        // The gateway uses what the chain finds (key, provider, source).
        $this->app->instance(CredentialResolver::class, $chain);
        Http::fake(['api.eu.mistral.ai/*' => Http::response($this->answer())]);
        Log::spy();
        $this->app->make(AiGateway::class)->run('test.feature', $user, AiCapability::TEXT, $this->request());
        Http::assertSent(fn (Request $request) => $request->hasHeader('Authorization', 'Bearer local-key'));
        Log::shouldHaveReceived('info')->withArgs(fn ($message, $context) => $context['key_source'] === Credentials::USER_APP)->once();

        // The app's key only: nothing for an unconfigured provider.
        config(['services.openai.key' => null]);
        $this->assertNull((new GlobalKeyResolver)->resolve($user, AiCapability::TEXT));
        $this->assertStringNotContainsString('local-key', print_r($local, true));
    }

    public function test_access_needs_a_key_and_the_feature(): void
    {
        $user = User::factory()->create();
        $this->assertTrue(AiAccess::allows($user));
        $this->assertFalse(AiAccess::locked($user));

        config(['entitlements.local.features' => []]);
        $this->assertFalse(AiAccess::allows($user));
        $this->assertTrue(AiAccess::locked($user));

        config(['services.openai.key' => null]);
        $this->assertFalse(AiAccess::allows($user));
        $this->assertFalse(AiAccess::locked($user));
    }
}
