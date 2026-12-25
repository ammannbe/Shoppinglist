<?php

namespace Tests\Feature;

use App\Console\Commands\VoiceCompare;
use App\Models\AiUsage;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request as ClientRequest;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Sleep;
use Tests\TestCase;

/**
 * `voice:compare` (manual evaluation of the transcription with real providers): both providers faked here.
 */
class VoiceCompareTest extends TestCase
{
    use RefreshDatabase;

    private string $dir;

    protected function setUp(): void
    {
        parent::setUp();
        config([
            'services.openai.key' => 'openai-key',
            'services.openai.url' => 'https://openai.test/v1',
            'ai.providers.mistral.key' => 'mistral-key',
        ]);
        Sleep::fake();
        $this->dir = sys_get_temp_dir().'/voice-compare-'.bin2hex(random_bytes(4));
        File::ensureDirectoryExists($this->dir);
        $samples = str_repeat("\0\0", 32000);
        $wav = 'RIFF'.pack('V', 36 + strlen($samples)).'WAVEfmt '.pack('VvvVVvv', 16, 1, 1, 16000, 32000, 2, 16).'data'.pack('V', strlen($samples)).$samples;
        file_put_contents("{$this->dir}/0000.wav", $wav);
        file_put_contents("{$this->dir}/manifest.json", json_encode([['file' => '0000.wav', 'text' => 'Eier, eine Tube Senf.', 'sentence_ch' => 'Eier, e Tube Senf.']]));
    }

    protected function tearDown(): void
    {
        File::deleteDirectory($this->dir);
        parent::tearDown();
    }

    private function fake(): void
    {
        Http::fake([
            'openai.test/*' => Http::response(['text' => 'Eier, eine Tube Senf.', 'usage' => ['type' => 'duration', 'seconds' => 2]]),
            'api.eu.mistral.ai/*' => Http::response(['model' => 'voxtral-mini-transcribe-3-1', 'text' => 'Eier, Tube, Sanft.', 'usage' => ['prompt_audio_seconds' => 2]]),
        ]);
    }

    public function test_it_compares_providers_and_models_against_the_manifest(): void
    {
        $this->fake();
        $json = "{$this->dir}/results.json";

        $this->artisan('voice:compare', [
            'file' => [$this->dir], '--model' => ['openai:gpt-transcribe', 'voxtral-mini-transcribe-3-1'], '--keywords' => ['Senf'], '--prompt' => 'Vorrat', '--json' => $json,
        ])->expectsOutputToContain('2 real request(s)')->assertSuccessful();

        $results = json_decode((string) file_get_contents($json), true);
        $this->assertSame(['openai', 'mistral'], array_column($results, 'provider'));
        $this->assertSame(['gpt-transcribe', 'voxtral-mini-transcribe-3-1'], array_column($results, 'model'));
        $this->assertEquals([0, 0.5], array_column($results, 'wer'));
        $this->assertEquals(1, $results[0]['chars']);
        $this->assertSame([2.0, 2.0], array_map('floatval', array_column($results, 'audio_s')));
        // 2 s of Voxtral at $0.0035/min, +10 % EU.
        $this->assertEqualsWithDelta(0.0035 / 30 * 1.1, $results[1]['cost_usd'], 0.000002);
        $this->assertSame(['voice.compare'], AiUsage::pluck('feature')->unique()->values()->all());
        Http::assertSent(fn (ClientRequest $request) => str_contains($request->url(), 'mistral') && collect($request->data())->where('name', 'context_bias')->pluck('contents')->all() === ['Senf', 'Vorrat']);
        Http::assertSent(fn (ClientRequest $request) => str_contains($request->url(), 'openai') && collect($request->data())->firstWhere('name', 'languages[]')['contents'] === 'de');
    }

    public function test_without_language_hint_and_with_another_reference_field(): void
    {
        $this->fake();
        $this->artisan('voice:compare', ['file' => [$this->dir], '--providers' => 'mistral', '--language' => 'none', '--reference-field' => 'sentence_ch'])
            ->expectsOutputToContain('Eier, e Tube Senf.')->assertSuccessful();
        Http::assertSent(fn (ClientRequest $request) => collect($request->data())->where('name', 'language')->isEmpty());
    }

    public function test_it_refuses_unknown_models_and_missing_keys(): void
    {
        $this->artisan('voice:compare', ['file' => [$this->dir], '--model' => ['acme:speech']])->assertFailed();
        config(['ai.providers.mistral.key' => null]);
        $this->artisan('voice:compare', ['file' => [$this->dir], '--providers' => 'mistral'])->assertFailed();
        Http::assertNothingSent();
    }

    public function test_the_measures(): void
    {
        $this->assertSame('eier eine tube senf', VoiceCompare::normalize('Eier, eine «Tube» Senf!'));
        $this->assertSame(0.0, VoiceCompare::wer('Grüsse aus Zürich', 'grüße aus zürich'));
        $this->assertSame(0.5, VoiceCompare::wer('Zwei Eier', 'zwei Eiern'));
        $this->assertSame(0.75, VoiceCompare::characterSimilarity('Senf', 'Sanf'));
        $this->assertSame(1.0, VoiceCompare::characterSimilarity('', ''));
    }
}
