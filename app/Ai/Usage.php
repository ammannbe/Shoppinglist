<?php

namespace App\Ai;

/**
 * What one AI request used, the same fields for every provider (no content).
 */
final class Usage
{
    public function __construct(
        public readonly int $inputTokens = 0,
        public readonly int $cachedInputTokens = 0,
        public readonly int $outputTokens = 0,
        public readonly int $reasoningTokens = 0,
        public readonly ?int $audioMs = null,
        public readonly int $images = 0,
    ) {}

    /**
     * `usage` of the Responses API (OpenAI and Mistral).
     *
     * @param  array<string, mixed>|null  $usage
     */
    public static function fromResponses(?array $usage, int $images = 0): self
    {
        return new self(
            inputTokens: (int) ($usage['input_tokens'] ?? 0),
            cachedInputTokens: (int) ($usage['input_tokens_details']['cached_tokens'] ?? 0),
            outputTokens: (int) ($usage['output_tokens'] ?? 0),
            reasoningTokens: (int) ($usage['output_tokens_details']['reasoning_tokens'] ?? 0),
            images: $images,
        );
    }

    /**
     * `usage` of /audio/transcriptions: OpenAI tokens (`input_tokens`, `output_tokens`) or `seconds`
     * (type duration), Mistral `prompt_audio_seconds`, `prompt_tokens`, `completion_tokens`. Without
     * seconds the clip's measured length is used.
     *
     * @param  array<string, mixed>|null  $usage
     */
    public static function fromTranscription(?array $usage, ?int $clipMs = null): self
    {
        $seconds = $usage['prompt_audio_seconds'] ?? $usage['seconds'] ?? null;

        return new self(
            inputTokens: (int) ($usage['input_tokens'] ?? $usage['prompt_tokens'] ?? 0),
            cachedInputTokens: (int) ($usage['prompt_tokens_details']['cached_tokens'] ?? 0),
            outputTokens: (int) ($usage['output_tokens'] ?? $usage['completion_tokens'] ?? 0),
            audioMs: is_numeric($seconds) ? (int) round($seconds * 1000) : $clipMs,
        );
    }

    /**
     * @return array<string, int|null>
     */
    public function toArray(): array
    {
        return [
            'input_tokens' => $this->inputTokens,
            'cached_input_tokens' => $this->cachedInputTokens,
            'output_tokens' => $this->outputTokens,
            'reasoning_tokens' => $this->reasoningTokens,
            'audio_ms' => $this->audioMs,
            'images' => $this->images,
        ];
    }
}
