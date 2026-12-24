<?php

namespace App\Ai;

use Illuminate\Support\Facades\Log;

/**
 * Cost of one request in USD micros from config('ai.prices'): per 1M tokens (input, cached_input, output)
 * or per audio minute, times the region's surcharge. Unknown model: null and a warning.
 */
class AiPrices
{
    public static function version(): string
    {
        return (string) config('ai.prices.version', 'unknown');
    }

    public static function cost(string $provider, string $model, ?string $region, Usage $usage): ?int
    {
        $price = self::price($provider, $model);
        if ($price === null) {
            Log::warning("AI price unknown: {$provider} {$model} (config ai.prices), the cost is not counted.");

            return null;
        }

        // USD per 1M tokens = USD micros per token.
        $uncached = max(0, $usage->inputTokens - $usage->cachedInputTokens);
        $micros = $uncached * (float) ($price['input'] ?? 0)
            + $usage->cachedInputTokens * (float) ($price['cached_input'] ?? $price['input'] ?? 0)
            + $usage->outputTokens * (float) ($price['output'] ?? 0);
        if (isset($price['audio_minute'])) {
            if ($usage->audioMs === null) {
                Log::warning("AI audio length unknown: {$provider} {$model}, the cost is not counted.");

                return null;
            }
            $micros += $usage->audioMs / 60000 * (float) $price['audio_minute'] * 1_000_000;
        }
        $surcharge = (float) config("ai.prices.{$provider}.region_surcharge.{$region}", 1);

        return (int) ceil(round($micros * $surcharge, 6));
    }

    /**
     * Prices of the model, else of the longest listed model it starts with (dated snapshots like
     * gpt-6-luna-2026-11-01).
     *
     * @return array<string, float>|null
     */
    private static function price(string $provider, string $model): ?array
    {
        $prices = (array) config("ai.prices.{$provider}", []);
        if (is_array($prices[$model] ?? null)) {
            return $prices[$model];
        }
        $prefixes = array_filter(array_keys($prices), fn ($name) => is_string($name) && is_array($prices[$name]) && str_starts_with($model, $name.'-'));
        usort($prefixes, fn ($a, $b) => strlen($b) <=> strlen($a));

        return $prefixes === [] ? null : $prices[$prefixes[0]];
    }
}
