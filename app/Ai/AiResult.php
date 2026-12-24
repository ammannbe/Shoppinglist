<?php

namespace App\Ai;

/**
 * The answer of one AI request. `data`: the parsed JSON of a structured request (null: unreadable),
 * `text`: the transcript of a transcription. Never logged or stored.
 */
final class AiResult
{
    /**
     * @param  array<string, mixed>|null  $data
     */
    public function __construct(
        public readonly string $provider,
        public readonly string $model,
        public readonly Usage $usage,
        public readonly ?array $data = null,
        public readonly ?string $text = null,
        public readonly ?string $requestId = null,
    ) {}
}
