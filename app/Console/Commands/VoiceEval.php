<?php

namespace App\Console\Commands;

use App\Ai\AiAccess;
use App\Ai\AiCapability;
use App\Ai\AiException;
use App\Ai\Assistant;
use App\Models\AiUsage;
use Illuminate\Console\Command;

/**
 * Manual check of the voice interpretation with the REAL provider (costs money, not in the tests): runs the
 * fixtures of tests/Fixtures/voice (sentences, scope items, expected operations) through
 * Assistant::voicePantry and prints pass/fail per fixture with tokens and cost (from ai_usages, feature
 * `voice.eval`, no user). An operation matches when op, target (ref, else the name), amount, unit and
 * used up agree; extra operations fail the fixture. Fixtures with `vocabulary` and `hints` (what the device's
 * transcript repair sends, resources/js/voice/repair.js) send them unless --no-repair; the corrections the model
 * names are shown.
 */
class VoiceEval extends Command
{
    protected $signature = 'voice:eval {--only=* : fixture names} {--limit=0 : at most this many fixtures}
        {--no-repair : without the vocabulary and hints of the transcript repair (the reading before it)}';

    protected $description = 'Run the voice fixtures against the configured AI provider (real requests)';

    /** Metric units: [measure, grams or millilitres]. */
    private const METRIC = ['g' => ['mass', 1], 'kg' => ['mass', 1000], 'ml' => ['volume', 1], 'cl' => ['volume', 10], 'dl' => ['volume', 100], 'l' => ['volume', 1000]];

    /** Spoken unit forms the model may answer with, as the app's units. */
    private const UNITS = ['kilo' => 'kg', 'kilogramm' => 'kg', 'gramm' => 'g', 'liter' => 'l', 'deziliter' => 'dl', 'pck' => 'pck', 'packung' => 'pck', 'packungen' => 'pck', 'päckli' => 'pck', 'stk' => null, 'stück' => null];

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
                $result = $assistant->for(null, 'voice.eval')->voicePantry(
                    $fixture['sentences'], $fixture['items'], $fixture['preview'], ['Kühlschrank'], ['Stk.', 'g', 'kg', 'ml', 'dl', 'l', 'Pck.', 'Bund', 'Fl.', 'Tube'],
                    $fixture['mode'], Assistant::SWISS_GERMAN, $repair ? ($fixture['vocabulary'] ?? []) : [], $repair ? ($fixture['hints'] ?? []) : [],
                );
                $operations = $result['operations'];
                $problems = $this->compare($fixture['expected'], $operations, array_column($fixture['items'], 'unit', 'ref'));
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
                (implode('; ', $problems) ?: $this->short($operations)).($repairs !== '' ? " [{$repairs}]" : ''),
            ];
        }
        $this->table(['Fixture', 'Result', 'Time', 'Tokens in/out', 'Cost', 'Details'], $rows);
        $this->line(sprintf('%d/%d passed · %d input + %d output tokens · $%.6f', $passed, count($rows), $totals['input'], $totals['output'], $totals['micros'] / 1e6));

        return $passed === count($rows) ? self::SUCCESS : self::FAILURE;
    }

    /**
     * @param  list<array<string, mixed>>  $expected
     * @param  list<array<string, mixed>>  $actual
     * @return list<string>
     */
    private function compare(array $expected, array $actual, array $items = []): array
    {
        $problems = [];
        $left = $actual;
        foreach ($expected as $want) {
            $index = collect($left)->search(fn (array $got) => $this->matches($want, $got, $items));
            if ($index === false) {
                $problems[] = 'missing '.$this->short([$want]);

                continue;
            }
            unset($left[$index]);
        }
        foreach ($left as $extra) {
            $problems[] = 'extra '.$this->short([$extra]);
        }

        return $problems;
    }

    /**
     * @param  array<string, mixed>  $want
     * @param  array<string, mixed>  $got
     * @param  array<string, ?string>  $items  ref => unit of the fixture's items
     */
    private function matches(array $want, array $got, array $items = []): bool
    {
        if ($want['op'] !== $got['op']) {
            return false;
        }
        $target = $want['ref'] !== null ? $got['ref'] === $want['ref'] : ($got['ref'] === null && mb_strtolower($got['name']) === mb_strtolower($want['name']));
        if (! $target || $want['op'] === 'retract') {
            return $target;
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
        [$wantUnit, $gotUnit] = [$this->unit($want['unit']), $this->unit($got['unit'])];
        $itemUnit = $this->unit($items[$want['ref'] ?? ''] ?? null);
        if ($wantUnit === null && $gotUnit === $itemUnit) {
            $gotUnit = null;
        }
        [$wantBase, $gotBase] = [self::METRIC[$wantUnit] ?? null, self::METRIC[$gotUnit] ?? null];
        if ($wantBase && $gotBase && $wantBase[0] === $gotBase[0]) {
            return abs($got['amount'] * $gotBase[1] - $want['amount'] * $wantBase[1]) < 0.001;
        }

        return $wantUnit === $gotUnit && abs($got['amount'] - $want['amount']) < 0.001;
    }

    private function unit(?string $unit): ?string
    {
        $key = rtrim(mb_strtolower(trim((string) $unit)), '.');

        return $key === '' ? null : (array_key_exists($key, self::UNITS) ? self::UNITS[$key] : $key);
    }

    /** @param  list<array<string, mixed>>  $operations */
    private function short(array $operations): string
    {
        return collect($operations)->map(fn (array $op) => trim("{$op['op']} ".($op['ref'] ?? '–')." {$op['name']} ".($op['amount'] ?? '').' '.($op['unit'] ?? '').(! empty($op['used_up']) ? ' (used up)' : '')))->implode(', ');
    }
}
