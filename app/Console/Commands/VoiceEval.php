<?php

namespace App\Console\Commands;

use App\Ai\AiAccess;
use App\Ai\AiCapability;
use App\Ai\AiException;
use App\Ai\Assistant;
use App\Models\AiUsage;
use App\Support\VoiceVocabulary;
use Illuminate\Console\Command;

/**
 * Manual check of the voice interpretation with the REAL provider (costs money, not in the tests): runs the
 * fixtures of tests/Fixtures/voice (sentences, scope items, expected operations) through
 * Assistant::voicePantry and prints pass/fail per fixture with tokens and cost (from ai_usages, feature
 * `voice.eval`, no user). An operation matches when op, target (ref, else the name; synonyms of
 * voice-vocabulary.json count as the same name), amount, unit and used up agree, an expected note is in the
 * answer's note (the Notiz: «Bio», «ohne Zucker» …), an expected `more` (adds to an earlier mention) is `more`
 * or an `add` (the device sums both up), and the unit has the same status (known / new) against the units sent;
 * extra operations fail the fixture. Fixtures with `vocabulary` and `hints` (what the device's transcript repair
 * sends, resources/js/voice/repair.js) send them unless --no-repair; the corrections the model names are shown.
 * In the tests the same fixtures only run against a fake model (VoiceInterpretTest, VoiceEvalTest).
 */
class VoiceEval extends Command
{
    protected $signature = 'voice:eval {--only=* : fixture names} {--limit=0 : at most this many fixtures}
        {--no-repair : without the vocabulary and hints of the transcript repair (the reading before it)}';

    protected $description = 'Run the voice fixtures against the configured AI provider (real requests)';

    /** Metric units: [measure, grams or millilitres]. */
    private const METRIC = ['g' => ['mass', 1], 'kg' => ['mass', 1000], 'ml' => ['volume', 1], 'cl' => ['volume', 10], 'dl' => ['volume', 100], 'l' => ['volume', 1000]];

    /** Spoken unit forms the model may answer with, as the app's units. */
    private const UNITS = ['kilo' => 'kg', 'kilogramm' => 'kg', 'gramm' => 'g', 'liter' => 'l', 'deziliter' => 'dl', 'pck' => 'pck', 'packung' => 'pck', 'packungen' => 'pck', 'päckli' => 'pck', 'packig' => 'pck', 'stk' => null, 'stück' => null, 'gläser' => 'glas', 'becherli' => 'becher'];

    /** The units sent with every fixture (like the tests' app units) unless the fixture names its own. */
    public const APP_UNITS = ['Stk.', 'g', 'kg', 'ml', 'dl', 'l', 'Pck.', 'Bund', 'Fl.', 'Tube'];

    public function handle(Assistant $assistant): int
    {
        if (! AiAccess::configured(AiCapability::TEXT)) {
            $this->error('No AI provider is configured for text.');

            return self::FAILURE;
        }
        $fixtures = collect(glob(base_path('tests/Fixtures/voice/*.json')))
            ->map(fn (string $file) => json_decode((string) file_get_contents($file), true, flags: JSON_THROW_ON_ERROR))
            ->when($this->option('only'), fn ($all) => $all->whereIn('name', $this->option('only')))
            ->when((int) $this->option('limit') > 0, fn ($all) => $all->take((int) $this->option('limit')))
            ->values();
        $rows = [];
        $passed = 0;
        $totals = ['input' => 0, 'output' => 0, 'micros' => 0];
        foreach ($fixtures as $fixture) {
            $started = microtime(true);
            try {
                $repair = ! $this->option('no-repair');
                $units = $fixture['units'] ?? self::APP_UNITS;
                $result = $assistant->for(null, 'voice.eval')->voicePantry(
                    $fixture['sentences'], $fixture['items'], $fixture['preview'], ['Kühlschrank'], $units,
                    $fixture['mode'], Assistant::SWISS_GERMAN, $repair ? ($fixture['vocabulary'] ?? []) : [], $repair ? ($fixture['hints'] ?? []) : [],
                );
                $operations = $result['operations'];
                $problems = self::compare($fixture['expected'], $operations, array_column($fixture['items'], 'unit', 'ref'), $units);
                $repairs = collect($result['corrections'])->map(fn (array $each) => "{$each['heard']} → {$each['meant']} ({$each['confidence']})")
                    ->merge(collect($result['unclear'])->map(fn (string $word) => "unclear: {$word}"))->implode(', ');
            } catch (AiException $e) {
                $operations = [];
                $repairs = '';
                $problems = ['request failed: '.$e->getMessage()];
            }
            $usage = AiUsage::where('feature', 'voice.eval')->orderByDesc('created_at')->orderByDesc('id')->first();
            $totals['input'] += $usage?->input_tokens ?? 0;
            $totals['output'] += $usage?->output_tokens ?? 0;
            $totals['micros'] += $usage?->cost_micros ?? 0;
            $passed += $problems === [] ? 1 : 0;
            $rows[] = [
                $fixture['name'],
                $problems === [] ? 'pass' : 'FAIL',
                (int) ((microtime(true) - $started) * 1000).' ms',
                ($usage?->input_tokens ?? 0).' / '.($usage?->output_tokens ?? 0),
                $usage?->cost_micros !== null ? sprintf('$%.6f', $usage->cost_micros / 1e6) : '?',
                (implode('; ', $problems) ?: self::short($operations)).($repairs !== '' ? " [{$repairs}]" : ''),
            ];
        }
        $this->table(['Fixture', 'Result', 'Time', 'Tokens in/out', 'Cost', 'Details'], $rows);
        $this->line(sprintf('%d/%d passed · %d input + %d output tokens · $%.6f', $passed, count($rows), $totals['input'], $totals['output'], $totals['micros'] / 1e6));

        return $passed === count($rows) ? self::SUCCESS : self::FAILURE;
    }

    /**
     * Problems of an answer against the expected operations (empty = pass). Public and static for VoiceEvalTest (fakes).
     *
     * @param  list<array<string, mixed>>  $expected
     * @param  list<array<string, mixed>>  $actual
     * @param  array<string, ?string>  $items  ref => unit of the fixture's items
     * @param  list<string>  $units  the units sent
     * @return list<string>
     */
    public static function compare(array $expected, array $actual, array $items = [], array $units = self::APP_UNITS): array
    {
        $problems = [];
        $left = $actual;
        foreach ($expected as $position => $want) {
            $index = collect($left)->search(fn (array $got) => self::matches($want, $got, $items, $units));
            if ($index === false) {
                // A mention a later retract withdraws («Vier Eier, nein, fünf Eier»: set 4, retract, set 5) may be left
                // out: the device ends with the same entry (the retract removes it, the new operation follows).
                if (! self::withdrawn($expected, $position)) {
                    $problems[] = 'missing '.self::short([$want]);
                }

                continue;
            }
            unset($left[$index]);
        }
        foreach ($left as $extra) {
            $problems[] = 'extra '.self::short([$extra]);
        }

        return $problems;
    }

    /** Whether an expected operation is withdrawn by a later expected retract of the same target. */
    private static function withdrawn(array $expected, int $position): bool
    {
        $want = $expected[$position];
        if ($want['op'] === 'retract') {
            return false;
        }

        return collect(array_slice($expected, $position + 1))->contains(fn (array $later) => $later['op'] === 'retract'
            && ($want['ref'] !== null ? $later['ref'] === $want['ref'] : $later['ref'] === null && self::sameProduct((string) $want['name'], (string) $later['name'])));
    }

    /**
     * @param  array<string, mixed>  $want
     * @param  array<string, mixed>  $got
     * @param  array<string, ?string>  $items  ref => unit of the fixture's items
     * @param  list<string>  $units
     */
    private static function matches(array $want, array $got, array $items = [], array $units = self::APP_UNITS): bool
    {
        // A mention that adds to an earlier one: «more» or an «add» (the device sums up both).
        $more = ! empty($want['more']) && $want['op'] === 'set' && $got['op'] === 'add';
        if ($want['op'] !== $got['op'] && ! $more) {
            return false;
        }
        if (! empty($want['more']) && empty($got['more']) && $got['op'] !== 'add') {
            return false;
        }
        $target = $want['ref'] !== null ? $got['ref'] === $want['ref'] : ($got['ref'] === null && self::sameProduct((string) $want['name'], (string) $got['name']));
        if (! $target || $want['op'] === 'retract') {
            return $target;
        }
        // The Notiz: an expected note must be in the answer's note (case ignored, parts joined with «,»).
        if (filled($want['note'] ?? null) && ! str_contains(mb_strtolower((string) ($got['note'] ?? '')), mb_strtolower((string) $want['note']))) {
            return false;
        }
        if (self::unitStatus($want['unit'] ?? null, $units, $items[$want['ref'] ?? ''] ?? null) !== self::unitStatus($got['unit'] ?? null, $units, $items[$want['ref'] ?? ''] ?? null)) {
            return false;
        }
        if ($want['op'] === 'consume' && $want['used_up']) {
            return $got['used_up'] || $got['amount'] === null;
        }
        if ($want['amount'] === null) {
            return $got['amount'] === null;
        }
        if ($got['amount'] === null) {
            return false;
        }
        // The app converts metric units into the item's unit and reads no unit as the item's own unit, so
        // «500 g» for «0.5 kg» and «2 Becher» for «2» (item in Becher) are the same result.
        [$wantUnit, $gotUnit] = [self::unit($want['unit']), self::unit($got['unit'])];
        $itemUnit = self::unit($items[$want['ref'] ?? ''] ?? null);
        if ($wantUnit === null && $gotUnit === $itemUnit) {
            $gotUnit = null;
        }
        [$wantBase, $gotBase] = [self::METRIC[$wantUnit] ?? null, self::METRIC[$gotUnit] ?? null];
        if ($wantBase && $gotBase && $wantBase[0] === $gotBase[0]) {
            return abs($got['amount'] * $gotBase[1] - $want['amount'] * $wantBase[1]) < 0.001;
        }

        return $wantUnit === $gotUnit && abs($got['amount'] - $want['amount']) < 0.001;
    }

    private static function unit(?string $unit): ?string
    {
        $key = rtrim(mb_strtolower(trim((string) $unit)), '.');

        return $key === '' ? null : (array_key_exists($key, self::UNITS) ? self::UNITS[$key] : $key);
    }

    /** 'known' (sent or used by the item), 'new' or null (no unit), like the device's preview (classify.js unitStatus). */
    public static function unitStatus(?string $unit, array $units, ?string $itemUnit = null): ?string
    {
        $key = self::unit($unit);
        if ($key === null) {
            return null;
        }
        $known = array_map(fn (?string $each) => self::unit($each), [...$units, $itemUnit]);

        return in_array($key, $known, true) ? 'known' : 'new';
    }

    /** The same product: equal names (case ignored) or names of one synonym group of voice-vocabulary.json. */
    public static function sameProduct(string $a, string $b): bool
    {
        [$a, $b] = [VoiceVocabulary::fold($a), VoiceVocabulary::fold($b)];
        if ($a === $b) {
            return true;
        }
        foreach (VoiceVocabulary::groups() as $group) {
            $names = array_map(VoiceVocabulary::fold(...), $group);
            if (in_array($a, $names, true) && in_array($b, $names, true)) {
                return true;
            }
        }

        return false;
    }

    /** @param  list<array<string, mixed>>  $operations */
    private static function short(array $operations): string
    {
        return collect($operations)->map(fn (array $op) => trim("{$op['op']} ".($op['ref'] ?? '–')." {$op['name']} ".($op['amount'] ?? '').' '.($op['unit'] ?? '').(! empty($op['used_up']) ? ' (used up)' : '')))->implode(', ');
    }
}
