<?php

namespace Tests\Feature;

use App\Console\Commands\VoiceEval;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Sleep;
use Tests\TestCase;

/**
 * `voice:eval` against a FAKE model only (the real provider stays a manual command): the comparison of the
 * fixtures of tests/Fixtures/voice (product match, Notiz, unit status, mentions that add up; 2026-12-27) and one
 * run of the command.
 */
class VoiceEvalTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        config(['services.openai.key' => 'openai-key', 'services.openai.url' => 'https://openai.test/v1']);
        Sleep::fake();
    }

    /** @return array<string, mixed> */
    private function fixture(string $name): array
    {
        return json_decode((string) file_get_contents(base_path("tests/Fixtures/voice/{$name}.json")), true, flags: JSON_THROW_ON_ERROR);
    }

    public function test_the_fixture_set_covers_matching_notes_units_and_adding_up(): void
    {
        $fixtures = collect(glob(base_path('tests/Fixtures/voice/*.json')))->map(fn (string $file) => json_decode((string) file_get_contents($file), true));
        $checked = $fixtures->filter(fn (array $fixture) => isset($fixture['checks']));

        $this->assertGreaterThanOrEqual(25, $checked->count());
        $checks = $checked->flatMap(fn (array $fixture) => $fixture['checks']);
        foreach (['match', 'note', 'unit_status', 'parts'] as $key) {
            $this->assertTrue($checks->contains(fn (array $check) => array_key_exists($key, $check)), $key);
        }
        $this->assertTrue($checks->contains(fn (array $check) => ($check['unit_status'] ?? null) === 'new'));
        $this->assertTrue($checks->contains(fn (array $check) => ($check['match'] ?? null) === 'related'));
        // Every fixture passes against its own expected operations.
        foreach ($fixtures as $fixture) {
            $this->assertSame([], VoiceEval::compare($fixture['expected'], $fixture['expected'], array_column($fixture['items'], 'unit', 'ref'), $fixture['units'] ?? VoiceEval::APP_UNITS), $fixture['name']);
        }
    }

    public function test_answers_are_compared_by_product_note_unit_status_and_adding_up(): void
    {
        $fixture = $this->fixture('sum-pasta-teigwaren');
        $items = array_column($fixture['items'], 'unit', 'ref');
        $expected = $fixture['expected'];

        // «noch eine Packung» as an «add» instead of «set» + more: the device sums up both.
        $add = $expected;
        $add[3] = [...$add[3], 'op' => 'add', 'more' => false];
        $this->assertSame([], VoiceEval::compare($expected, $add, $items));
        // Without «more» and as a plain set it would replace: a failure.
        $plain = $expected;
        $plain[3] = [...$plain[3], 'more' => false];
        $this->assertNotSame([], VoiceEval::compare($expected, $plain, $items));

        // The Notiz must be there; a new unit is not a known one; synonyms are the same product.
        $note = $this->fixture('note-ohne-zucker');
        $this->assertNotSame([], VoiceEval::compare($note['expected'], [[...$note['expected'][0], 'note' => null]], ['i1' => null]));
        $this->assertSame([], VoiceEval::compare($note['expected'], [[...$note['expected'][0], 'note' => 'Ohne Zucker, offen']], ['i1' => null]));
        $unit = $this->fixture('unit-new-becher');
        $this->assertNotSame([], VoiceEval::compare($unit['expected'], [[...$unit['expected'][0], 'unit' => 'Stk.']], ['i1' => null]));
        $konfi = $this->fixture('unit-new-glas-konfi');
        $this->assertSame([], VoiceEval::compare($konfi['expected'], [[...$konfi['expected'][0], 'name' => 'Konfi', 'unit' => 'Gläser']], []));
        $this->assertSame('known', VoiceEval::unitStatus('Tube', ['Stk.'], 'Tube'));
        $this->assertSame('new', VoiceEval::unitStatus('Becher', VoiceEval::APP_UNITS));
        $this->assertNull(VoiceEval::unitStatus(null, VoiceEval::APP_UNITS));
    }

    public function test_a_mention_withdrawn_by_a_correction_may_be_left_out(): void
    {
        $fixture = $this->fixture('correction-eggs-local');
        $items = array_column($fixture['items'], 'unit', 'ref');
        [$four, $retract, $five] = $fixture['expected'];

        // «Vier Eier, nein, fünf Eier» as retract + set 5: the device ends with 5 Eier as well.
        $this->assertSame([], VoiceEval::compare($fixture['expected'], [$retract, $five], $items));
        $this->assertSame([], VoiceEval::compare($fixture['expected'], [$four, $retract, $five], $items));
        // The retract and the corrected operation stay required.
        $this->assertNotSame([], VoiceEval::compare($fixture['expected'], [$five], $items));
        $this->assertNotSame([], VoiceEval::compare($fixture['expected'], [$four, $retract], $items));
    }

    public function test_the_command_runs_a_fixture_against_the_fake_model(): void
    {
        $fixture = $this->fixture('sum-pasta-teigwaren');
        Http::fake(['openai.test/*' => Http::response([
            'id' => 'resp_1',
            'model' => 'gpt-6-luna',
            'output' => [['type' => 'message', 'content' => [['type' => 'output_text', 'text' => json_encode(['operations' => array_map(
                fn (array $op) => [...$op, 'uncertain' => false, 'more' => $op['more'] ?? false, 'is_new' => false],
                $fixture['expected'],
            ), 'corrections' => [], 'unclear' => []])]]]],
            'usage' => ['input_tokens' => 900, 'output_tokens' => 80],
        ])]);

        $this->artisan('voice:eval', ['--only' => ['sum-pasta-teigwaren']])
            ->expectsOutputToContain('1/1 passed')
            ->assertSuccessful();
        Http::assertSentCount(1);
    }
}
