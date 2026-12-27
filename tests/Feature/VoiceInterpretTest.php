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

    /**
     * @param  list<array<string, mixed>>  $operations
     * @param  list<array<string, mixed>>  $corrections
     * @param  list<string>  $unclear
     */
    private function fakeModel(array $operations, array $corrections = [], array $unclear = []): void
    {
        Http::fake(['openai.test/*' => Http::response([
            'id' => 'resp_1',
            'model' => 'gpt-6-luna',
            'output' => [['type' => 'message', 'content' => [['type' => 'output_text', 'text' => json_encode(['operations' => $operations, 'corrections' => $corrections, 'unclear' => $unclear])]]]],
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
            'vocabulary' => $fixture['vocabulary'] ?? [],
            'hints' => $fixture['hints'] ?? [],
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
        $invented = ['op' => $fixture['mode'] === 'inventory' ? 'set' : 'add', 'ref' => 'i99', 'name' => 'Erfundenes', 'amount' => 1, 'unit' => null, 'note' => null, 'used_up' => false];
        $this->fakeModel([...$fixture['expected'], $invented]);

        $plain = fn (array $op) => [...$op, 'uncertain' => false, 'correction' => null, 'more' => (bool) ($op['more'] ?? false), 'is_new' => ($op['ref'] ?? null) === null];
        $this->interpret($this->user(), $fixture)
            ->assertOk()
            ->assertExactJson([
                'operations' => [...array_map($plain, $fixture['expected']), $plain([...$invented, 'ref' => null])],
                'corrections' => [],
                'unclear' => [],
            ]);

        Http::assertSent(function (ClientRequest $request) use ($fixture) {
            $schema = $request['text']['format']['schema']['properties']['operations']['items']['properties'];
            $input = json_decode($request['input'][0]['content'][0]['text'], true);

            return $request['text']['format']['strict'] === true
                && $schema['ref']['enum'] === [...array_column($fixture['items'], 'ref'), null]
                && $schema['op']['enum'] === ($fixture['mode'] === 'inventory' ? ['set', 'consume', 'retract'] : ['add', 'consume', 'retract'])
                && array_search('is_new', array_keys($schema), true) < array_search('ref', array_keys($schema), true)
                && $input['new_sentences'] === $fixture['sentences']
                && $input['mode'] === $fixture['mode']
                && $input['items'] === $fixture['items']
                && str_contains($request['instructions'], 'Swiss German');
        });
        $this->assertSame('voice.interpret', AiUsage::sole()->feature);
    }

    public function test_mentions_that_add_up_and_new_products_are_marked(): void
    {
        $this->fakeModel([
            ['op' => 'set', 'ref' => 'i1', 'name' => 'Teigwaren', 'amount' => 2, 'unit' => 'Pck.', 'note' => null, 'used_up' => false, 'uncertain' => false, 'more' => false, 'is_new' => true],
            ['op' => 'set', 'ref' => 'i1', 'name' => 'Teigwaren', 'amount' => 1, 'unit' => 'Pck.', 'note' => 'Bio', 'used_up' => false, 'uncertain' => false, 'more' => true, 'is_new' => false],
            // A retract never adds up; an invented ref is a new product whatever the model says.
            ['op' => 'retract', 'ref' => 'i1', 'name' => 'Teigwaren', 'amount' => null, 'unit' => null, 'note' => null, 'used_up' => false, 'uncertain' => false, 'more' => true, 'is_new' => false],
            ['op' => 'set', 'ref' => 'i7', 'name' => 'Linsen', 'amount' => 1, 'unit' => 'Säckli', 'note' => null, 'used_up' => false, 'uncertain' => false, 'more' => false, 'is_new' => false],
        ]);

        $this->actingAs($this->user())->postJson('/voice/interpret', [
            'mode' => 'inventory',
            'sentences' => ['2 Packungen Pasta, noch eine Packung Bio-Teigwaren, es Säckli Linsen.'],
            'items' => [['ref' => 'i1', 'name' => 'Teigwaren', 'amount' => 1, 'unit' => 'Pck.']],
            'preview' => [],
            'units' => ['Stk.', 'Pck.'],
        ])->assertOk()
            ->assertJsonPath('operations.0.is_new', false)
            ->assertJsonPath('operations.0.more', false)
            ->assertJsonPath('operations.1.more', true)
            ->assertJsonPath('operations.1.note', 'Bio')
            ->assertJsonPath('operations.2.more', false)
            ->assertJsonPath('operations.3.ref', null)
            ->assertJsonPath('operations.3.is_new', true)
            ->assertJsonPath('operations.3.unit', 'Säckli');

        Http::assertSent(function (ClientRequest $request) {
            $required = $request['text']['format']['schema']['properties']['operations']['items']['required'];

            return in_array('more', $required, true) && in_array('is_new', $required, true)
                && str_contains($request['instructions'], 'One operation per MENTION')
                && str_contains($request['instructions'], '"Teigwaren":["Spaghetti"')
                && str_contains($request['instructions'], '"Pasta":"Teigwaren"')
                && str_contains($request['instructions'], 'never the product or the unit');
        });
    }

    public function test_the_answer_is_made_consistent_with_the_mode_and_the_items(): void
    {
        $this->fakeModel([
            // A provider without the per-mode enum answers «add» in the mode Inventur: a further mention (set, more).
            ['op' => 'add', 'ref' => 'i1', 'name' => 'Teigwaren', 'amount' => 2, 'unit' => 'Pck.', 'note' => null, 'used_up' => false, 'more' => false],
            // Another product pointed at an item: the ref is dropped (the device matches by name).
            ['op' => 'set', 'ref' => 'i2', 'name' => 'Hackfleisch', 'amount' => 500, 'unit' => 'g', 'note' => 'vom Metzger', 'used_up' => false, 'more' => false],
            // Synonyms and the general name keep their ref.
            ['op' => 'set', 'ref' => 'i1', 'name' => 'Spaghetti', 'amount' => 1, 'unit' => 'Pck.', 'note' => null, 'used_up' => false, 'more' => true],
            ['op' => 'set', 'ref' => 'i3', 'name' => 'Anke', 'amount' => 1, 'unit' => 'Pck.', 'note' => null, 'used_up' => false, 'more' => false],
            // Used up carries no amount or unit.
            ['op' => 'consume', 'ref' => 'i2', 'name' => 'Milch', 'amount' => 2, 'unit' => 'l', 'note' => null, 'used_up' => true, 'more' => false],
            // The name of exactly one item without a ref: that item.
            ['op' => 'set', 'ref' => null, 'name' => 'teigwaren', 'amount' => 3, 'unit' => 'Pck.', 'note' => null, 'used_up' => false, 'more' => false],
        ]);

        $this->actingAs($this->user())->postJson('/voice/interpret', [
            'mode' => 'inventory',
            'sentences' => ['Zwei Packungen Pasta, 500 g Hackfleisch vom Metzger, noch Spaghetti, es Päckli Anke und keine Milch mehr.'],
            'items' => [
                ['ref' => 'i1', 'name' => 'Teigwaren', 'amount' => 1, 'unit' => 'Pck.'],
                ['ref' => 'i2', 'name' => 'Milch', 'amount' => 2, 'unit' => 'l'],
                ['ref' => 'i3', 'name' => 'Butter', 'amount' => 1, 'unit' => null],
            ],
            'preview' => [],
        ])->assertOk()
            ->assertJsonPath('operations.0.op', 'set')
            ->assertJsonPath('operations.0.more', true)
            ->assertJsonPath('operations.0.ref', 'i1')
            ->assertJsonPath('operations.1.ref', null)
            ->assertJsonPath('operations.1.is_new', true)
            ->assertJsonPath('operations.1.note', 'vom Metzger')
            ->assertJsonPath('operations.2.ref', 'i1')
            ->assertJsonPath('operations.3.ref', 'i3')
            ->assertJsonPath('operations.3.unit', 'Pck.')
            ->assertJsonPath('operations.4.ref', 'i2')
            ->assertJsonPath('operations.4.used_up', true)
            ->assertJsonPath('operations.4.amount', null)
            ->assertJsonPath('operations.4.unit', null)
            ->assertJsonPath('operations.5.ref', 'i1')
            ->assertJsonPath('operations.5.is_new', false);

        Http::assertSent(function (ClientRequest $request) {
            $schema = $request['text']['format']['schema']['properties']['operations']['items']['properties'];

            return $schema['op']['enum'] === ['set', 'consume', 'retract']
                && str_starts_with($request['instructions'], 'MODE inventory')
                && str_contains($request['instructions'], 'another product is never the ref');
        });
    }

    public function test_the_other_modes_have_no_set(): void
    {
        $this->fakeModel([
            ['op' => 'add', 'ref' => 'i1', 'name' => 'Eier', 'amount' => 6, 'unit' => null, 'note' => 'Bio', 'used_up' => false, 'more' => false],
            // A provider without the per-mode enum answers «set» while putting groceries away: an «add».
            ['op' => 'set', 'ref' => null, 'name' => 'Äpfel', 'amount' => 1, 'unit' => 'kg', 'note' => 'aus dem Tessin', 'used_up' => false, 'more' => false],
        ]);

        $this->actingAs($this->user())->postJson('/voice/interpret', [
            'mode' => 'add',
            'sentences' => ['Sechs Bio Eier gekauft.'],
            'items' => [['ref' => 'i1', 'name' => 'Eier', 'amount' => 2, 'unit' => null]],
            'preview' => [],
        ])->assertOk()
            ->assertJsonPath('operations.0.op', 'add')
            ->assertJsonPath('operations.0.more', false)
            ->assertJsonPath('operations.0.ref', 'i1')
            ->assertJsonPath('operations.1.op', 'add')
            ->assertJsonPath('operations.1.is_new', true);

        Http::assertSent(fn (ClientRequest $request) => $request['text']['format']['schema']['properties']['operations']['items']['properties']['op']['enum'] === ['add', 'consume', 'retract']
            && str_starts_with($request['instructions'], 'MODE add'));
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
        ])->assertOk()->assertExactJson(['operations' => [], 'corrections' => [], 'unclear' => []]);

        Http::assertSent(function (ClientRequest $request) use ($user) {
            $body = json_encode($request->data());

            return ! str_contains($body, 'secret-uuid') && ! str_contains($body, 'anna@example.com') && ! str_contains($body, $user->email)
                && ! str_contains($body, '"from"');
        });
    }

    public function test_corrections_come_from_the_vocabulary_and_are_attached_to_their_operations(): void
    {
        $this->fakeModel(
            [
                ['op' => 'add', 'ref' => 'i1', 'name' => 'Senf', 'amount' => 1, 'unit' => 'Tube', 'note' => null, 'used_up' => false, 'uncertain' => false],
                ['op' => 'add', 'ref' => null, 'name' => 'Kaviar', 'amount' => null, 'unit' => null, 'note' => null, 'used_up' => false, 'uncertain' => false],
                ['op' => 'add', 'ref' => null, 'name' => 'Tahini', 'amount' => 1, 'unit' => 'Glas', 'note' => null, 'used_up' => false, 'uncertain' => false],
            ],
            [
                ['heard' => 'Sanft', 'meant' => 'Senf', 'reason' => 'mustard in a tube', 'confidence' => 0.92],
                // Nobody sent «Kaviar»: kept, but the device asks.
                ['heard' => 'Kawia', 'meant' => 'Kaviar', 'reason' => 'sounds alike', 'confidence' => 0.9],
                ['heard' => 'Senf', 'meant' => 'senf', 'reason' => 'no change', 'confidence' => 1],
                // Dialect translations are no repairs (Mistral Small 4 listed them in the real run of 2026-12-25).
                ['heard' => 'Es Kilo Rüebli', 'meant' => '1 kg Karotten', 'reason' => 'dialect', 'confidence' => 0.5],
                ['heard' => 'Anke', 'meant' => 'Butter', 'reason' => 'dialect', 'confidence' => 1],
                ['heard' => 'Kilo', 'meant' => 'kg', 'reason' => 'unit', 'confidence' => 0.5],
            ],
            ['Tahini'],
        );

        $response = $this->actingAs($this->user())->postJson('/voice/interpret', [
            'mode' => 'add',
            'sentences' => ['Eier, Tube, Sanft. Kawia. Tahini.'],
            'items' => [['ref' => 'i1', 'name' => 'Senf', 'amount' => 1, 'unit' => 'Tube']],
            'preview' => [],
            'vocabulary' => ['Senf', 'Sauce', 'Eier'],
            'hints' => [['heard' => 'Sanft', 'candidates' => ['Senf']]],
        ])->assertOk();

        $response->assertJsonPath('operations.0.correction', ['heard' => 'Sanft', 'meant' => 'Senf', 'confidence' => 0.92])
            ->assertJsonPath('operations.1.correction', ['heard' => 'Kawia', 'meant' => 'Kaviar', 'confidence' => 0.5])
            ->assertJsonPath('operations.2.uncertain', true)
            ->assertJsonPath('operations.2.correction', null)
            ->assertJsonPath('corrections.0.free', false)
            ->assertJsonPath('corrections.1.free', true)
            ->assertJsonCount(2, 'corrections')
            ->assertJsonPath('unclear', ['Tahini']);
        Http::assertSent(function (ClientRequest $request) {
            $input = json_decode($request['input'][0]['content'][0]['text'], true);
            $schema = $request['text']['format']['schema'];

            return $input['vocabulary'] === ['Senf', 'Sauce', 'Eier']
                && $input['hints'] === [['heard' => 'Sanft', 'candidates' => ['Senf']]]
                && $schema['required'] === ['operations', 'corrections', 'unclear']
                && $schema['properties']['corrections']['items']['required'] === ['heard', 'meant', 'reason', 'confidence']
                && in_array('uncertain', $schema['properties']['operations']['items']['required'], true)
                && str_contains($request['instructions'], 'Never invent products to repair a word');
        });
    }

    public function test_the_vocabulary_and_hints_are_limited(): void
    {
        $this->fakeModel([]);
        $body = ['mode' => 'add', 'sentences' => ['Senf'], 'items' => [], 'preview' => []];
        $this->actingAs($this->user())->postJson('/voice/interpret', [...$body, 'vocabulary' => array_fill(0, 201, 'Senf')])
            ->assertUnprocessable()->assertJsonValidationErrors('vocabulary');
        $this->actingAs($this->user())->postJson('/voice/interpret', [...$body, 'hints' => [['heard' => str_repeat('a', 61), 'candidates' => []]]])
            ->assertUnprocessable()->assertJsonValidationErrors('hints.0.heard');
        $this->actingAs($this->user())->postJson('/voice/interpret', [...$body, 'hints' => [['heard' => 'Sanft']]])
            ->assertUnprocessable()->assertJsonValidationErrors('hints.0.candidates');
        // Without them it works as before.
        $this->actingAs($this->user())->postJson('/voice/interpret', $body)->assertOk();
        Http::assertSent(fn (ClientRequest $request) => ! array_key_exists('vocabulary', json_decode($request['input'][0]['content'][0]['text'], true)));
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
