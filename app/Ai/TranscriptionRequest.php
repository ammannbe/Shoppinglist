<?php

namespace App\Ai;

/**
 * Speech to text of one clip. `language`: ISO-639-1 (e.g. "de"), null = detected. `keywords`: words the
 * clip probably contains (product names, list names: OpenAI `keywords[]`, Mistral `context_bias`).
 * `prompt`: context for the older OpenAI models that take no keywords.
 */
final class TranscriptionRequest
{
    public const MAX_KEYWORDS = 100;

    public const MAX_KEYWORD_LENGTH = 100;

    /** @var list<string> */
    public readonly array $keywords;

    /**
     * @param  list<string>  $keywords
     */
    public function __construct(
        public readonly AudioClip $clip,
        public readonly ?string $language = 'de',
        array $keywords = [],
        public readonly ?string $prompt = null,
    ) {
        $this->keywords = collect($keywords)
            ->map(fn ($keyword) => mb_substr(trim((string) $keyword), 0, self::MAX_KEYWORD_LENGTH))
            ->filter()
            ->unique(fn (string $keyword) => mb_strtolower($keyword))
            ->take(self::MAX_KEYWORDS)
            ->values()
            ->all();
    }
}
