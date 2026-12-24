<?php

namespace App\Ai;

/**
 * What an AI request needs from the provider; each capability can use its own provider and model
 * (config/ai.php).
 */
final class AiCapability
{
    /** JSON answers from text. */
    public const TEXT = 'text';

    /** JSON answers from photos or PDFs (and text). */
    public const VISION = 'vision';

    /** Speech to text. */
    public const TRANSCRIBE = 'transcribe';

    public const ALL = [self::TEXT, self::VISION, self::TRANSCRIBE];
}
