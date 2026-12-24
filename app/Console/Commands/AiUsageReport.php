<?php

namespace App\Console\Commands;

use App\Ai\AiBudget;
use App\Models\AiUsage;
use App\Models\User;
use Illuminate\Console\Command;
use Illuminate\Support\Carbon;

/**
 * Usage of the AI per user, feature, provider and model for one month (ai_usages): requests, tokens,
 * audio and cost in USD. No content exists to show.
 */
class AiUsageReport extends Command
{
    protected $signature = 'ai:usage {--month= : YYYY-MM, default the current month} {--user= : email or id} {--feature= : e.g. planner.suggestions}';

    protected $description = 'Show the AI usage and cost per user, feature and provider';

    public function handle(): int
    {
        $timezone = (string) config('ai.budget.timezone', 'UTC');
        try {
            $from = $this->option('month')
                ? Carbon::createFromFormat('!Y-m', (string) $this->option('month'), $timezone)
                : Carbon::now($timezone)->startOfMonth();
        } catch (\Throwable) {
            $from = null;
        }
        if (! $from) {
            $this->error('--month must be YYYY-MM.');

            return self::FAILURE;
        }
        $until = $from->copy()->addMonth();

        $query = AiUsage::query()->where('created_at', '>=', $from->copy()->utc())->where('created_at', '<', $until->copy()->utc());
        if (filled($this->option('user'))) {
            $user = User::where('email', $this->option('user'))->orWhere('id', ctype_digit((string) $this->option('user')) ? (int) $this->option('user') : 0)->first();
            if (! $user) {
                $this->error('Unknown user.');

                return self::FAILURE;
            }
            $query->where('user_id', $user->id);
        }
        if (filled($this->option('feature'))) {
            $query->where('feature', $this->option('feature'));
        }

        $rows = $query->selectRaw('user_id, feature, provider, model, key_source, count(*) as requests, sum(case when status = ? then 1 else 0 end) as failed, sum(input_tokens) as input, sum(cached_input_tokens) as cached, sum(output_tokens) as output, sum(reasoning_tokens) as reasoning, sum(coalesce(audio_ms, 0)) as audio_ms, sum(cost_micros) as cost, sum(case when cost_micros is null then 1 else 0 end) as unpriced', [AiUsage::ERROR])
            ->groupBy('user_id', 'feature', 'provider', 'model', 'key_source')
            ->orderBy('user_id')->orderBy('feature')
            ->get();
        $emails = User::whereIn('id', $rows->pluck('user_id')->filter())->pluck('email', 'id');

        $this->info('AI usage '.$from->format('Y-m').' ('.$timezone.', cost in USD from config ai.prices '.config('ai.prices.version').')');
        $this->table(
            ['User', 'Feature', 'Provider', 'Model', 'Key', 'Requests', 'Failed', 'Input', 'Cached', 'Output', 'Reasoning', 'Audio min', 'Cost USD'],
            [
                ...$rows->map(fn ($row) => [
                    $row->user_id ? ($emails[$row->user_id] ?? '#'.$row->user_id) : '(system)',
                    $row->feature, $row->provider, $row->model, $row->key_source,
                    (int) $row->requests, (int) $row->failed, (int) $row->input, (int) $row->cached, (int) $row->output, (int) $row->reasoning,
                    number_format($row->audio_ms / 60000, 1),
                    number_format($row->cost / 1_000_000, 4).($row->unpriced ? ' (+'.$row->unpriced.' unpriced)' : ''),
                ])->all(),
                ['Total', '', '', '', '', (int) $rows->sum('requests'), (int) $rows->sum('failed'), (int) $rows->sum('input'), (int) $rows->sum('cached'), (int) $rows->sum('output'), (int) $rows->sum('reasoning'),
                    number_format($rows->sum('audio_ms') / 60000, 1), number_format($rows->sum('cost') / 1_000_000, 4)],
            ],
        );
        $limit = AiBudget::limitMicros();
        $this->line('Monthly budget per user (app key): '.($limit === null ? 'unlimited' : number_format($limit / 1_000_000, 2).' USD'));

        return self::SUCCESS;
    }
}
