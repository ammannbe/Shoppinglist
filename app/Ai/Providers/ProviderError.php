<?php

namespace App\Ai\Providers;

use Illuminate\Http\Client\Response;
use Illuminate\Support\Carbon;
use RuntimeException;
use Throwable;

/**
 * A failed provider request: HTTP status (null: no answer), Retry-After in milliseconds and the
 * provider's error code (no message bodies: they could quote the input).
 */
class ProviderError extends RuntimeException
{
    public function __construct(
        public readonly string $provider,
        public readonly ?int $status,
        public readonly ?int $retryAfterMs = null,
        public readonly ?string $errorCode = null,
        ?Throwable $previous = null,
    ) {
        parent::__construct(sprintf('AI request to %s failed: %s%s', $provider, $status ?? 'no connection', $errorCode ? " ({$errorCode})" : ''), 0, $previous);
    }

    public static function fromResponse(string $provider, Response $response): self
    {
        $error = $response->json('error');
        $code = is_array($error) ? ($error['code'] ?? $error['type'] ?? null) : null;
        $code ??= $response->json('code') ?? $response->json('type');

        return new self($provider, $response->status(), self::retryAfter($response), is_scalar($code) ? mb_substr((string) $code, 0, 60) : null);
    }

    public static function connection(string $provider, Throwable $previous): self
    {
        return new self($provider, null, previous: $previous);
    }

    /** Rate limits, provider errors and lost connections may pass on a retry; quota and spend limits not. */
    public function retryable(): bool
    {
        if ($this->spendLimit()) {
            return false;
        }

        return $this->status === null || $this->status === 429 || $this->status >= 500;
    }

    /**
     * The provider refuses for money: 402, or OpenAI's 429 `insufficient_quota` (billing limit reached).
     */
    public function spendLimit(): bool
    {
        return $this->status === 402 || ($this->status === 429 && $this->errorCode === 'insufficient_quota');
    }

    private static function retryAfter(Response $response): ?int
    {
        $ms = $response->header('retry-after-ms');
        if (is_numeric($ms)) {
            return max(0, (int) $ms);
        }
        $value = trim($response->header('Retry-After'));
        if ($value === '') {
            return null;
        }
        if (is_numeric($value)) {
            return max(0, (int) round((float) $value * 1000));
        }
        try {
            return max(0, (int) Carbon::now()->diffInMilliseconds(Carbon::parse($value), false));
        } catch (Throwable) {
            return null;
        }
    }
}
