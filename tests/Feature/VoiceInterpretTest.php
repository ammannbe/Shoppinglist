<?php

namespace Tests\Feature;

use App\Models\AiUsage;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request as ClientRequest;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Sleep;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * Voice input in the Vorrat, interpretation (POST /voice/interpret, Assistant::voicePantry): the fixtures of
 * tests/Fixtures/voice (sentence → expected operations, also used by tests/js/voice-pantry-diff.test.js and the
 * manual `voice:eval` against the real model) with a fake LLM answering them, the per-call ref enum, the
 * filtering of invented refs, the minimal context, opt-in and limits.
 */
class VoiceInterpretTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        config(['services.openai.key' => 'openai-key', 'services.openai.url' => 'https://openai.test/v1']);
        Sleep::fake();
    }

    /** @return array<string, array{0: array<string, mixed>}> */
    public static function fixtures(): array
    {
        $fixtures = [];
        foreach (glob(__DIR__.'/../Fixtures/voice/*.json') as $file) {
            $fixture = json_decode((string) file_get_contents($file), true, flags: JSON_THROW_ON_ERROR);
            $fixtures[$fixture['name']] = [$fixture];
        }

        return $fixtures;
    }

    /** @param  list<array<string, mixed>>  $operations */
    private function fakeModel(array $operations): void
    {
        Http::fake(['openai.test/*' => Http::response([
            'id' => 'resp_1',
            'model' => 'gpt-6-luna',
            'output' => [['type' => 'message', 'content' => [['type' => 'output_text', 'text' => json_encode(['operations' => $operations])]]]],
            'usage' => ['input_tokens' => 900, 'output_tokens' => 80],
        ])]);
    }

    /** @param  array<string, mixed>  $fixture */
    private function interpret(User $user, array $fixture): TestResponse
    {
        return $this->actingAs($user)->postJson('/voice/interpret', [
            'mode' => $fixture['mode'],
            'sentences' => $fixture['sentences'],
            'items' => $fixture['items'],
            'preview' => $fixture['preview'],
            'places' => ['Kühlschrank'],
            'units' => ['Stk.', 'g', 'kg', 'l', 'dl', 'Pck.'],
        ]);
    }

    private function user(): User
    {
        return User::factory()->create(['preferences' => ['voice_input' => true]]);
    }

    /** @param  array<string, mixed>  $fixture */
    #[DataProvider('fixtures')]
    public function test_a_fixture_round_trips_through_the_model(array $fixture): void
    {
        // The model also invents a target that was never sent: it comes back without a ref.
        $invented = ['op' => 'add', 'ref' => 'i99', 'name' => 'Erfundenes', 'amount' => 1, 'unit' => null, 'note' => null, 'used_up' => false];
        $this->fakeModel([...$fixture['expected'], $invented]);

        $this->interpret($this->user(), $fixture)
            ->assertOk()
            ->assertExactJson(['operations' => [...$fixture['expected'], [...$invented, 'ref' => null]]]);

        Http::assertSent(function (ClientRequest $request) use ($fixture) {
            $schema = $request['text']['format']['schema']['properties']['operations']['items']['properties'];
            $input = json_decode($request['input'][0]['content'][0]['text'], true);

            return $request['text']['format']['strict'] === true
                && $schema['ref']['enum'] === [...array_column($fixture['items'], 'ref'), null]
                && $schema['op']['enum'] === ['set', 'add', 'consume', 'retract']
                && $input['new_sentences'] === $fixture['sentences']
                && $input['mode'] === $fixture['mode']
                && $input['items'] === $fixture['items']
                && str_contains($request['instructions'], 'Swiss German');
        });
        $this->assertSame('voice.interpret', AiUsage::sole()->feature);
    }

    public function test_only_the_minimal_context_is_sent(): void
    {
        $this->fakeModel([]);
        $user = $this->user();
        $this->actingAs($user)->postJson('/voice/interpret', [
            'mode' => 'add',
            'sentences' => ['drei Eier'],
            'items' => [['ref' => 'i1', 'name' => 'Eier', 'amount' => 2, 'unit' => null, 'id' => 'secret-uuid', 'creator_email' => 'anna@example.com']],
            'preview' => [['ref' => null, 'name' => 'Mehl', 'op' => 'add', 'amount' => 1, 'unit' => 'kg', 'from' => ['s1']]],
            'places' => ['Kühlschrank'],
        ])->assertOk()->assertExactJson(['operations' => []]);

        Http::assertSent(function (ClientRequest $request) use ($user) {
            $body = json_encode($request->data());

            return ! str_contains($body, 'secret-uuid') && ! str_contains($body, 'anna@example.com') && ! str_contains($body, $user->email)
                && ! str_contains($body, '"from"');
        });
    }

    public function test_it_needs_the_opt_in_the_feature_and_valid_input(): void
    {
        Http::fake();
        $fixture = self::fixtures()['inventory-numbers'][0];

        $this->interpret(User::factory()->create(), $fixture)->assertForbidden()->assertJson(['reason' => 'opt_in']);
        $user = $this->user();
        $this->interpret($user, [...$fixture, 'mode' => 'everything'])->assertUnprocessable()->assertJsonValidationErrors('mode');
        $this->interpret($user, [...$fixture, 'sentences' => [str_repeat('Eier ', 120), str_repeat('Mehl ', 120)]])->assertUnprocessable()->assertJsonValidationErrors('sentences');
        $this->interpret($user, [...$fixture, 'items' => [['ref' => 'item-1', 'name' => 'Eier']]])->assertUnprocessable()->assertJsonValidationErrors('items.0.ref');
        config(['entitlements.local.features' => []]);
        $this->interpret($user, $fixture)->assertForbidden()->assertJson(['feature' => 'shoppinglist.ai']);
        Http::assertNothingSent();
    }

    public function test_interpretations_per_day_are_limited(): void
    {
        config(['ai.voice.interpretations_per_day' => 2]);
        $this->fakeModel([]);
        $user = $this->user();
        $fixture = self::fixtures()['inventory-numbers'][0];

        $this->interpret($user, $fixture)->assertOk();
        $this->interpret($user, $fixture)->assertOk();
        $this->interpret($user, $fixture)->assertStatus(429)->assertJson(['reason' => 'voice_limit', 'message' => 'You have used the voice input a lot today. It is available again tomorrow.']);
        Http::assertSentCount(2);
    }

    public function test_a_failing_model_gives_the_usual_message(): void
    {
        Http::fake(['openai.test/*' => Http::response(['error' => ['message' => 'down']], 500)]);

        $this->interpret($this->user(), self::fixtures()['use-none-left'][0])->assertStatus(503)->assertJson(['message' => 'The AI request failed.']);
    }
}
