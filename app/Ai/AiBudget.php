<?php

namespace App\Ai;

use App\Ai\Credentials\Credentials;
use App\Models\AiUsage;
use App\Models\User;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;

/**
 * Monthly budget per user of the app's shared key (AI_USER_MONTHLY_BUDGET, USD; empty = unlimited). Counts
 * the cost of the user's requests with key source `global` in the current month (config ai.budget.timezone);
 * the sum is cached and increased with every new row. Requests with the user's own key are metered, not capped.
 */
class AiBudget
{
    public static function limitMicros(): ?int
    {
        $usd = config('ai.budget.monthly_usd');

        return is_numeric($usd) ? max(0, (int) round($usd * 1_000_000)) : null;
    }

    /**
     * Cost of the user's requests on the app's key this month.
     */
    public static function usedMicros(User $user): int
    {
        [$from] = self::month();

        return (int) Cache::remember(self::key($user), self::resetsAt(), fn () => (int) AiUsage::query()
            ->where('user_id', $user->id)
            ->where('key_source', Credentials::GLOBAL)
            ->where('created_at', '>=', $from->copy()->utc())
            ->sum('cost_micros'));
    }

    /**
     * Refuses a request on the app's key when the month's cost plus a small estimate passes the limit.
     *
     * @throws AiException 429 with reason `budget`
     */
    public static function check(User $user, string $capability): void
    {
        $limit = self::limitMicros();
        if ($limit === null) {
            return;
        }
        $estimate = (int) config("ai.budget.estimate_micros.{$capability}", 0);
        if (self::usedMicros($user) + $estimate > $limit) {
            $resets = self::resetsAt();

            throw new AiException(
                __('Your AI quota for this month is used up. It is available again from :date.', ['date' => $resets->format('d.m.Y')]),
                429,
                AiException::BUDGET,
                context: ['resets_at' => $resets->toIso8601String()],
            );
        }
    }

    /**
     * A new usage row: adds its cost to the cached sum (the next read sums the rows if nothing is cached).
     */
    public static function added(AiUsage $usage): void
    {
        if ($usage->user_id === null || $usage->key_source !== Credentials::GLOBAL || ! $usage->cost_micros) {
            return;
        }
        $key = 'ai-budget:'.$usage->user_id.':'.self::month()[0]->format('Y-m');
        if (Cache::has($key)) {
            Cache::increment($key, $usage->cost_micros);
        }
    }

    /**
     * For a hint in the app: used and limit in USD micros (limit null = unlimited) and the next reset.
     *
     * @return array{used_micros: int, limit_micros: ?int, remaining_micros: ?int, exceeded: bool, resets_at: string}
     */
    public static function status(User $user): array
    {
        $limit = self::limitMicros();
        $used = self::usedMicros($user);

        return [
            'used_micros' => $used,
            'limit_micros' => $limit,
            'remaining_micros' => $limit === null ? null : max(0, $limit - $used),
            'exceeded' => $limit !== null && $used >= $limit,
            'resets_at' => self::resetsAt()->toIso8601String(),
        ];
    }

    /** Start of the next month in the budget's time zone. */
    public static function resetsAt(): Carbon
    {
        return self::month()[1];
    }

    /**
     * @return array{0: Carbon, 1: Carbon} start of this month and of the next one
     */
    private static function month(): array
    {
        $from = Carbon::now((string) config('ai.budget.timezone', 'UTC'))->startOfMonth();

        return [$from, $from->copy()->addMonth()];
    }

    private static function key(User $user): string
    {
        return 'ai-budget:'.$user->id.':'.self::month()[0]->format('Y-m');
    }
}
