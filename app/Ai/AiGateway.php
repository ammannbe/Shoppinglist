<?php

namespace App\Ai;

use App\Ai\Credentials\CredentialResolver;
use App\Ai\Credentials\Credentials;
use App\Ai\Providers\AiProvider;
use App\Ai\Providers\ProviderError;
use App\Ai\Providers\ResponsesApiProvider;
use App\Models\AiUsage;
use App\Models\User;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Sleep;
use RuntimeException;

/**
 * Every AI request goes through here: finds the key (CredentialResolver), calls the provider of the
 * capability, retries 429/5xx/connection errors (config ai.retry, Retry-After honoured; never 400, 401,
 * 402, 403), turns failures into AiException (shown to the user, 503) and logs one line per request
 * without content (feature, provider, model, usage, duration). Requests on the app's key check the
 * user's monthly budget first (AiBudget, 429); every request, also a failed or refused one, gets an
 * ai_usages row (AiMeter).
 *
 * `feature`: what the request is for, e.g. planner.suggestions, pantry.photo, offers.import (metering).
 * `user`: null for system requests (the offers import).
 */
class AiGateway
{
    public function __construct(private CredentialResolver $credentials, private AiMeter $meter) {}

    /**
     * @throws AiException
     */
    public function run(string $feature, ?User $user, string $capability, StructuredRequest|TranscriptionRequest $request): AiResult
    {
        $credentials = $this->credentials->resolve($user, $capability);
        $model = $credentials ? AiConfig::model($credentials->provider, $capability) : null;
        if ($credentials === null || $model === null) {
            throw new AiException('The AI assistant is not configured.');
        }
        $provider = $this->provider($credentials);
        if ($user !== null && $credentials->source === Credentials::GLOBAL) {
            try {
                AiBudget::check($user, $capability);
            } catch (AiException $e) {
                $this->meter->record($feature, $user, $capability, $credentials, $model, AiUsage::BUDGET, 0);

                throw $e;
            }
        }

        $started = hrtime(true);
        $attempts = 0;
        while (true) {
            $attempts++;
            try {
                $result = $request instanceof TranscriptionRequest
                    ? $provider->transcribe($credentials, $model, $request)
                    : $provider->structured($credentials, $model, $request, $this->safetyIdentifier($user));
                break;
            } catch (ProviderError $error) {
                $wait = $this->retryWait($error, $attempts);
                if ($wait === null) {
                    $this->log('warning', $feature, $capability, $credentials, $model, $started, $attempts, $error->status ?? 'connection');
                    $status = $error->status === 429 && ! $error->spendLimit() ? AiUsage::RATE_LIMITED : AiUsage::ERROR;
                    $this->meter->record($feature, $user, $capability, $credentials, $model, $status, $this->elapsed($started));

                    throw $this->failure($error);
                }
                Sleep::for($wait)->milliseconds();
            }
        }

        $this->log('info', $feature, $capability, $credentials, $result->model, $started, $attempts, 'ok', $result->usage);
        $unreadable = $request instanceof StructuredRequest && $result->data === null;
        // Priced by the requested model (providers may answer with a dated snapshot name).
        $this->meter->record($feature, $user, $capability, $credentials, $model, $unreadable ? AiUsage::ERROR : AiUsage::OK, $this->elapsed($started), $result->usage, $result->requestId);
        if ($unreadable) {
            // Only the shape of the answer, never its text (it may quote the user's input).
            report(new RuntimeException("Unreadable AI answer ({$credentials->provider}, {$result->model}, {$feature})."));

            throw new AiException('The AI answer could not be read.');
        }

        return $result;
    }

    /**
     * Shortcut for a structured request: the parsed JSON answer.
     *
     * @return array<string, mixed>
     *
     * @throws AiException
     */
    public function structured(string $feature, ?User $user, StructuredRequest $request, ?string $capability = null): array
    {
        $capability ??= $request->hasFiles() ? AiCapability::VISION : AiCapability::TEXT;

        return $this->run($feature, $user, $capability, $request)->data ?? [];
    }

    /**
     * Shortcut for speech to text: the result with the transcript in `text`.
     *
     * @throws AiException
     */
    public function transcribe(string $feature, ?User $user, TranscriptionRequest $request): AiResult
    {
        return $this->run($feature, $user, AiCapability::TRANSCRIBE, $request);
    }

    protected function provider(Credentials $credentials): AiProvider
    {
        return match (AiConfig::get($credentials->provider, 'driver', 'responses')) {
            'responses' => app(ResponsesApiProvider::class),
            default => throw new AiException('The AI assistant is not configured.'),
        };
    }

    /**
     * Milliseconds to wait before the next attempt, null = give up.
     */
    private function retryWait(ProviderError $error, int $attempts): ?int
    {
        if (! $error->retryable() || $attempts > (int) config('ai.retry.times', 2)) {
            return null;
        }
        $wait = $error->retryAfterMs ?? (int) config('ai.retry.base_ms', 1000) * 2 ** ($attempts - 1);

        return $wait > (int) config('ai.retry.max_wait_ms', 20000) ? null : $wait;
    }

    private function failure(ProviderError $error): AiException
    {
        if ($error->spendLimit()) {
            // The app's credit or monthly limit at the provider is used up: nothing the user can do.
            Log::error("AI provider {$error->provider} refuses for its spend limit ({$error->status}).");

            return new AiException('The AI credit of this app is used up. Please try again later.', 503, AiException::SPEND_LIMIT, $error);
        }
        if ($error->status === 429) {
            return new AiException('The AI is busy right now. Please try again in a moment.', 503, AiException::RATE_LIMITED, $error);
        }
        // Wrong key, refused or unknown input, provider down, no connection: the usual message.
        report($error);

        return new AiException('The AI request failed.', previous: $error);
    }

    /**
     * Hashed user id for OpenAI's safety_identifier (config ai.providers.openai.safety_identifier).
     */
    private function safetyIdentifier(?User $user): ?string
    {
        return $user ? substr(hash_hmac('sha256', 'ai-safety:'.$user->id, (string) config('app.key')), 0, 32) : null;
    }

    private function elapsed(int|float $started): int
    {
        return (int) ((hrtime(true) - $started) / 1e6);
    }

    private function log(string $level, string $feature, string $capability, Credentials $credentials, string $model, int|float $started, int $attempts, string|int $status, ?Usage $usage = null): void
    {
        // Cost control of the shared key, no content and no user.
        Log::{$level}('AI request', [
            'feature' => $feature,
            'capability' => $capability,
            'provider' => $credentials->provider,
            'region' => $credentials->region,
            'model' => $model,
            'key_source' => $credentials->source,
            'status' => $status,
            'attempts' => $attempts,
            'duration_ms' => $this->elapsed($started),
            'usage' => $usage?->toArray(),
        ]);
    }
}
