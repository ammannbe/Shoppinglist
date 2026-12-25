<?php

namespace Tests\Feature;

use App\Ai\VoiceDebugClips;
use App\Models\AiUsage;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request as ClientRequest;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Sleep;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

/**
 * Voice input, transcription (POST /voice/transcribe): opt-in, AI feature, limits, metering, formats and the
 * provider named for the privacy text. The provider is faked (Mistral, EU), no real requests.
 */
class VoiceTest extends TestCase
{
    use RefreshDatabase;

    private const URL = 'https://api.eu.mistral.ai/v1/audio/transcriptions';

    protected function setUp(): void
    {
        parent::setUp();
        config([
            'services.openai.key' => 'openai-key',
            'services.openai.url' => 'https://openai.test/v1',
            'ai.providers.mistral.key' => 'mistral-key',
            'ai.capabilities.transcribe' => 'mistral',
        ]);
        Sleep::fake();
        Carbon::setTestNow(Carbon::parse('2026-12-24 10:00', 'Europe/Zurich'));
    }

    /** A tiny valid WAV file (16 kHz mono, silence): detected as audio/x-wav. */
    private function wav(string $name = 'clip.wav'): UploadedFile
    {
        $samples = str_repeat("\0\0", 1600);
        $header = 'RIFF'.pack('V', 36 + strlen($samples)).'WAVEfmt '.pack('VvvVVvv', 16, 1, 1, 16000, 32000, 2, 16).'data'.pack('V', strlen($samples));

        return UploadedFile::fake()->createWithContent($name, $header.$samples);
    }

    private function user(bool $optedIn = true): User
    {
        return User::factory()->create(['preferences' => $optedIn ? ['voice_input' => true] : []]);
    }

    private function fakeProvider(string $text = 'Drei Eier und ein halbes Kilo Mehl.', int $seconds = 3): void
    {
        Http::fake([self::URL => Http::response(['model' => 'voxtral-mini-transcribe-3-0', 'text' => $text, 'usage' => ['prompt_audio_seconds' => $seconds]])]);
    }

    private function send(User $user, array $data = []): TestResponse
    {
        return $this->actingAs($user)->post('/voice/transcribe', ['audio' => $this->wav(), 'duration_ms' => 3000, ...$data], ['Accept' => 'application/json']);
    }

    public function test_a_clip_becomes_text_with_the_names_of_the_scope_as_context(): void
    {
        $this->fakeProvider();
        $user = $this->user();

        $this->send($user, ['keywords' => ['Eier', 'Mehl', 'Kühlschrank']])
            ->assertOk()
            ->assertExactJson(['text' => 'Drei Eier und ein halbes Kilo Mehl.']);

        Http::assertSent(function (ClientRequest $request) {
            $fields = collect($request->data())->mapToGroups(fn (array $part) => [$part['name'] => $part['contents']]);

            return $request->url() === self::URL
                && $fields['model']->first() === 'voxtral-mini-transcribe-3-0'
                && $fields['language']->first() === 'de'
                && $fields['context_bias']->all() === ['Eier', 'Mehl', 'Kühlschrank']
                && str_ends_with((string) collect($request->data())->firstWhere('name', 'file')['filename'], '.wav');
        });
        $usage = AiUsage::sole();
        $this->assertSame('voice.transcribe', $usage->feature);
        $this->assertSame($user->id, $usage->user_id);
        $this->assertSame(3000, $usage->audio_ms);
        // Nothing of the audio is stored.
        $this->assertSame([], glob(storage_path('app/private/voice*')) ?: []);
    }

    public function test_it_needs_the_users_opt_in_and_the_ai_feature(): void
    {
        Http::fake();
        $this->send($this->user(false))->assertForbidden()->assertJson(['reason' => 'opt_in']);

        config(['entitlements.local.features' => []]);
        $this->send($this->user())->assertForbidden()->assertJson(['feature' => 'shoppinglist.ai']);
        Http::assertNothingSent();
    }

    public function test_the_audio_seconds_per_day_are_limited(): void
    {
        config(['ai.voice.audio_seconds_per_day' => 5]);
        $this->fakeProvider();
        $user = $this->user();

        $this->send($user)->assertOk();
        $this->send($user)->assertStatus(429)->assertJson(['reason' => 'voice_limit', 'message' => 'You have used the voice input a lot today. It is available again tomorrow.']);
        Http::assertSentCount(1);

        // The next day (Europe/Zurich) starts again.
        Carbon::setTestNow(Carbon::parse('2026-12-25 00:05', 'Europe/Zurich'));
        $this->send($user)->assertOk();
    }

    public function test_transcriptions_per_minute_are_limited(): void
    {
        config(['ai.voice.transcriptions_per_minute' => 2]);
        $this->fakeProvider();
        $user = $this->user();

        $this->send($user)->assertOk();
        $this->send($user)->assertOk();
        $this->send($user)->assertStatus(429)->assertJson(['reason' => 'voice_limit']);
        Http::assertSentCount(2);
    }

    public function test_the_monthly_budget_applies(): void
    {
        config(['ai.budget.monthly_usd' => 0.000001]);
        $this->fakeProvider();

        $this->send($this->user())->assertStatus(429)->assertJson(['reason' => 'budget']);
        Http::assertNothingSent();
    }

    public function test_clips_are_validated(): void
    {
        Http::fake();
        $user = $this->user();

        $this->send($user, ['duration_ms' => 31000])->assertUnprocessable()->assertJsonValidationErrors('duration_ms');
        $this->actingAs($user)->post('/voice/transcribe', ['audio' => UploadedFile::fake()->createWithContent('notes.txt', 'not audio at all'), 'duration_ms' => 1000], ['Accept' => 'application/json'])
            ->assertUnprocessable()->assertJson(['reason' => 'format']);
        $this->send($user, ['keywords' => [str_repeat('x', 101)]])->assertUnprocessable()->assertJsonValidationErrors('keywords.0');
        Http::assertNothingSent();
    }

    public function test_a_failing_provider_gives_the_usual_message_and_still_counts_the_audio(): void
    {
        config(['ai.voice.audio_seconds_per_day' => 5]);
        Http::fake([self::URL => Http::response(['error' => 'down'], 500)]);
        $user = $this->user();

        $this->send($user)->assertStatus(503)->assertJson(['message' => 'The AI request failed.']);
        $this->fakeProvider();
        $this->send($user)->assertStatus(429);
    }

    public function test_clips_are_never_kept_by_default(): void
    {
        $dir = $this->debugDir();
        $this->fakeProvider();
        $this->send($this->user())->assertOk();

        $this->assertDirectoryDoesNotExist($dir);
    }

    public function test_the_debug_switch_keeps_clips_only_with_app_env_local(): void
    {
        $dir = $this->debugDir();
        config(['ai.voice.debug_keep_clips' => true]);
        Log::spy();
        $this->fakeProvider('Eier, Tube, Sanft.');

        // Testing (like production): refused with a warning, nothing stored.
        $this->send($this->user())->assertOk();
        $this->assertDirectoryDoesNotExist($dir);
        Log::shouldHaveReceived('warning')->withArgs(fn (string $message) => str_contains($message, 'ignored'))->atLeast()->once();

        // APP_ENV=local (without the middleware: the CSRF check, which the testing environment skips, would refuse).
        $this->app->detectEnvironment(fn () => 'local');
        $this->withoutMiddleware();
        $this->send($this->user(), ['keywords' => ['Senf']])->assertOk()->assertJson(['text' => 'Eier, Tube, Sanft.']);
        $files = glob("{$dir}/*.wav");
        $this->assertCount(1, $files);
        $this->assertStringStartsWith('RIFF', (string) file_get_contents($files[0]));
        $this->assertMatchesRegularExpression('/^\d{8}-\d{6}-1\.wav$/', basename($files[0]));
        $entry = VoiceDebugClips::recorded($files[0]);
        $this->assertSame(['provider' => 'mistral', 'model' => 'voxtral-mini-transcribe-3-0', 'language' => 'de', 'keywords' => ['Senf'], 'duration_ms' => 3000, 'text' => 'Eier, Tube, Sanft.', 'status' => 'ok'],
            array_diff_key($entry, array_flip(['file', 'at'])));
        Log::shouldHaveReceived('warning')->withArgs(fn (string $message) => str_contains($message, 'clip kept'))->once();
    }

    private function debugDir(): string
    {
        $dir = sys_get_temp_dir().'/voice-debug-'.bin2hex(random_bytes(4));
        config(['ai.voice.debug_path' => $dir]);
        $this->beforeApplicationDestroyed(fn () => File::deleteDirectory($dir));

        return $dir;
    }

    public function test_me_names_the_provider_for_the_privacy_text_and_the_opt_in(): void
    {
        $user = $this->user(false);
        $this->actingAs($user)->getJson('/me')
            ->assertJsonPath('voice.provider', 'Mistral, EU')
            ->assertJsonPath('voice.enabled', false)
            ->assertJsonPath('voice.audio_seconds_per_day', 1200)
            ->assertJsonPath('preferences.voice_input', false);

        $this->actingAs($user)->putJson('/preferences', ['voice_input' => true])->assertNoContent();
        $this->actingAs($user)->getJson('/me')->assertJsonPath('voice.enabled', true);

        config(['ai.capabilities.transcribe' => null]);
        $this->actingAs($user)->getJson('/me')->assertJsonPath('voice.provider', 'OpenAI, USA');

        config(['entitlements.local.features' => []]);
        $this->actingAs($user)->getJson('/me')->assertJsonPath('voice', null);
    }

    public function test_me_lists_one_provider_when_transcription_and_interpretation_share_it(): void
    {
        config(['ai.capabilities.text' => 'mistral']);
        $this->actingAs($this->user())->getJson('/me')
            ->assertJsonPath('voice.provider', 'Mistral, EU')
            ->assertJsonPath('voice.providers', [['name' => 'Mistral', 'region' => 'EU', 'uses' => ['transcribe', 'text']]]);

        config(['ai.capabilities.transcribe' => null, 'ai.capabilities.text' => null]);
        $this->actingAs($this->user())->getJson('/me')
            ->assertJsonPath('voice.providers', [['name' => 'OpenAI', 'region' => 'USA', 'uses' => ['transcribe', 'text']]]);
    }

    public function test_me_lists_both_providers_when_transcription_and_interpretation_differ(): void
    {
        // Mistral transcribes (setUp), OpenAI interprets (the default provider).
        $this->actingAs($this->user())->getJson('/me')
            ->assertJsonPath('voice.provider', 'Mistral, EU')
            ->assertJsonPath('voice.providers', [
                ['name' => 'Mistral', 'region' => 'EU', 'uses' => ['transcribe']],
                ['name' => 'OpenAI', 'region' => 'USA', 'uses' => ['text']],
            ]);

        config(['ai.capabilities.transcribe' => 'openai', 'ai.capabilities.text' => 'mistral']);
        $this->actingAs($this->user())->getJson('/me')
            ->assertJsonPath('voice.provider', 'OpenAI, USA')
            ->assertJsonPath('voice.providers', [
                ['name' => 'OpenAI', 'region' => 'USA', 'uses' => ['transcribe']],
                ['name' => 'Mistral', 'region' => 'EU', 'uses' => ['text']],
            ]);
    }

    public function test_mistral_outside_the_eu_endpoint_names_no_region(): void
    {
        config(['ai.capabilities.text' => 'mistral', 'ai.providers.mistral.region' => 'global']);
        $this->actingAs($this->user())->getJson('/me')
            ->assertJsonPath('voice.provider', 'Mistral')
            ->assertJsonPath('voice.providers', [['name' => 'Mistral', 'region' => null, 'uses' => ['transcribe', 'text']]]);

        // A region without an endpoint (e.g. «us») is not configured: no voice input instead of another region.
        config(['ai.providers.mistral.region' => 'us']);
        $this->actingAs($this->user())->getJson('/me')->assertJsonPath('voice', null);
    }
}
