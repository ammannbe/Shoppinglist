<?php

namespace App\Ai\Providers;

use App\Ai\AiConfig;
use App\Ai\AiResult;
use App\Ai\Credentials\Credentials;
use App\Ai\StructuredRequest;
use App\Ai\TranscriptionRequest;
use App\Ai\Usage;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;
use Throwable;

/**
 * The Responses API (`POST /responses`, structured JSON output) and `POST /audio/transcriptions`, used by
 * OpenAI and Mistral alike. Differences: base URL and key (Credentials), model and reasoning effort
 * (config/ai.php, the effort only for models that take it), `store`/`safety_identifier` only for OpenAI,
 * and the transcription fields (OpenAI `languages[]`/`keywords[]`/`prompt`, its older models `language`/`prompt`,
 * Mistral `language`/`context_bias`, the prompt as a free-form entry of it). No SDK: Http::fake() keeps the tests simple.
 */
class ResponsesApiProvider implements AiProvider
{
    /** OpenAI transcription models that take `language` and `prompt` instead of `languages[]` and `keywords[]`. */
    private const OPENAI_LEGACY_TRANSCRIBE = '/^(whisper-|gpt-4o-)/';

    public function structured(Credentials $credentials, string $model, StructuredRequest $request, ?string $safetyIdentifier = null): AiResult
    {
        $payload = [
            'model' => $model,
            'instructions' => $request->instructions,
            'input' => [['role' => 'user', 'content' => $request->content]],
            'text' => ['format' => ['type' => 'json_schema', 'name' => $request->name, 'schema' => $request->schema, 'strict' => true]],
        ];
        if ($credentials->provider === 'openai') {
            $payload['store'] = (bool) AiConfig::get('openai', 'store', false);
            if ($safetyIdentifier !== null && AiConfig::get('openai', 'safety_identifier')) {
                $payload['safety_identifier'] = $safetyIdentifier;
            }
        }
        if (($effort = AiConfig::reasoningEffort($credentials->provider, $model)) !== null) {
            $payload['reasoning'] = ['effort' => $effort];
        }

        $response = $this->send($credentials, fn (PendingRequest $http) => $http->post($credentials->baseUrl.'/responses', $payload));
        $json = (array) $response->json();

        $text = collect($json['output'] ?? [])
            ->where('type', 'message')
            ->flatMap(fn (array $message) => $message['content'] ?? [])
            ->where('type', 'output_text')
            ->pluck('text')
            ->implode('');
        $data = json_decode($text, true);

        return new AiResult(
            provider: $credentials->provider,
            model: (string) ($json['model'] ?? $model),
            usage: Usage::fromResponses(is_array($json['usage'] ?? null) ? $json['usage'] : null, $request->images()),
            data: is_array($data) ? $data : null,
            requestId: $this->requestId($response, $json),
        );
    }

    public function transcribe(Credentials $credentials, string $model, TranscriptionRequest $request): AiResult
    {
        $parts = [['name' => 'model', 'contents' => $model]];
        $language = filled($request->language) ? strtolower(substr((string) $request->language, 0, 2)) : null;

        if ($credentials->provider === 'openai' && ! preg_match(self::OPENAI_LEGACY_TRANSCRIBE, $model)) {
            $parts[] = ['name' => 'response_format', 'contents' => 'json'];
            if ($language !== null) {
                $parts[] = ['name' => 'languages[]', 'contents' => $language];
            }
            foreach ($request->keywords as $keyword) {
                $parts[] = ['name' => 'keywords[]', 'contents' => $keyword];
            }
            if (filled($request->prompt)) {
                $parts[] = ['name' => 'prompt', 'contents' => (string) $request->prompt];
            }
        } elseif ($credentials->provider === 'openai') {
            $parts[] = ['name' => 'response_format', 'contents' => 'json'];
            if ($language !== null) {
                $parts[] = ['name' => 'language', 'contents' => $language];
            }
            $prompt = trim(implode(' ', array_filter([$request->prompt, $request->keywords === [] ? null : implode(', ', $request->keywords)])));
            if ($prompt !== '') {
                $parts[] = ['name' => 'prompt', 'contents' => mb_substr($prompt, 0, 2000)];
            }
        } else {
            if ($language !== null) {
                $parts[] = ['name' => 'language', 'contents' => $language];
            }
            // Mistral: a list of strings, as repeated fields (accepted by the real API, 2026-12-24). An entry may also be
            // free-form text about the recording (docs.mistral.ai/studio/audio/speech-to-text/bias-context-and-vocabulary,
            // read 2026-12-25): the prompt goes there.
            foreach ($request->keywords as $keyword) {
                $parts[] = ['name' => 'context_bias', 'contents' => $keyword];
            }
            if (filled($request->prompt)) {
                $parts[] = ['name' => 'context_bias', 'contents' => mb_substr((string) $request->prompt, 0, 1000)];
            }
        }

        $clip = $request->clip;
        $response = $this->send($credentials, fn (PendingRequest $http) => $http
            ->attach('file', $clip->contents, $clip->filename, ['Content-Type' => $clip->mime])
            ->post($credentials->baseUrl.'/audio/transcriptions', $parts));
        $json = (array) $response->json();

        return new AiResult(
            provider: $credentials->provider,
            model: (string) ($json['model'] ?? $model),
            usage: Usage::fromTranscription(is_array($json['usage'] ?? null) ? $json['usage'] : null, $clip->durationMs),
            data: ['text' => (string) ($json['text'] ?? ''), 'language' => $json['language'] ?? $language],
            text: trim((string) ($json['text'] ?? '')),
            requestId: $this->requestId($response, $json),
        );
    }

    /**
     * @param  callable(PendingRequest): Response  $request
     *
     * @throws ProviderError
     */
    private function send(Credentials $credentials, callable $request): Response
    {
        try {
            $response = $request(Http::withToken($credentials->key)->timeout(AiConfig::timeout($credentials->provider)));
        } catch (ConnectionException $e) {
            throw ProviderError::connection($credentials->provider, $e);
        } catch (Throwable $e) {
            // Anything else of the HTTP layer: the usual failure, not an error page (never retried).
            throw new ProviderError($credentials->provider, 0, previous: $e);
        }
        if ($response->failed()) {
            throw ProviderError::fromResponse($credentials->provider, $response);
        }

        return $response;
    }

    /**
     * @param  array<string, mixed>  $json
     */
    private function requestId(Response $response, array $json): ?string
    {
        $id = $response->header('x-request-id') ?: $response->header('mistral-correlation-id') ?: ($json['id'] ?? null);

        return filled($id) ? mb_substr((string) $id, 0, 100) : null;
    }
}
