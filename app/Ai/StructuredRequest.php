<?php

namespace App\Ai;

/**
 * A request for a JSON answer of a strict JSON schema. `content`: input parts (AiInput::text(),
 * AiInput::file()).
 */
final class StructuredRequest
{
    /**
     * @param  list<array<string, mixed>>  $content
     * @param  array<string, mixed>  $schema
     */
    public function __construct(
        public readonly string $instructions,
        public readonly array $content,
        public readonly string $name,
        public readonly array $schema,
    ) {}

    /** Number of photos and files in the input (metered). */
    public function images(): int
    {
        return count(array_filter($this->content, fn (array $part) => in_array($part['type'] ?? null, ['input_image', 'input_file'], true)));
    }

    /** Whether the input has photos or files (capability vision). */
    public function hasFiles(): bool
    {
        return $this->images() > 0;
    }
}
