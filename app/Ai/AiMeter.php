<?php

namespace App\Ai;

use App\Ai\Credentials\Credentials;
use App\Models\AiUsage;
use App\Models\User;
use Throwable;

/**
 * Writes one ai_usages row per AI request (also failed and refused ones): no content, only what it was for,
 * who, which provider/model/key and what it used and cost. A failure to write never breaks the request.
 */
class AiMeter
{
    public function record(string $feature, ?User $user, string $capability, Credentials $credentials, string $model, string $status, int $durationMs, ?Usage $usage = null, ?string $requestId = null): ?AiUsage
    {
        try {
            $usage ??= new Usage;
            $cost = $status === AiUsage::BUDGET ? 0 : AiPrices::cost($credentials->provider, $model, $credentials->region, $usage);
            $row = AiUsage::create([
                'user_id' => $user?->id,
                'feature' => mb_substr($feature, 0, 60),
                'capability' => $capability,
                'provider' => $credentials->provider,
                'model' => mb_substr($model, 0, 100),
                'key_source' => $credentials->source,
                'status' => $status,
                'input_tokens' => $usage->inputTokens,
                'cached_input_tokens' => $usage->cachedInputTokens,
                'output_tokens' => $usage->outputTokens,
                'reasoning_tokens' => $usage->reasoningTokens,
                'audio_ms' => $usage->audioMs,
                'images' => min($usage->images, 65535),
                'cost_micros' => $cost,
                'price_version' => $cost === null ? null : AiPrices::version(),
                'provider_request_id' => $requestId,
                'duration_ms' => max(0, $durationMs),
            ]);
            AiBudget::added($row);

            return $row;
        } catch (Throwable $e) {
            report($e);

            return null;
        }
    }
}
