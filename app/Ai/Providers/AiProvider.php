<?php

namespace App\Ai\Providers;

use App\Ai\AiResult;
use App\Ai\Credentials\Credentials;
use App\Ai\StructuredRequest;
use App\Ai\TranscriptionRequest;

/**
 * One API of an AI provider. Implementations send one request (no retries, no logging of content) and
 * throw ProviderError on HTTP and connection failures; App\Ai\AiGateway retries and maps the errors.
 */
interface AiProvider
{
    /**
     * JSON answer of a strict schema, optionally from images or PDFs. `safetyIdentifier`: a hashed user id
     * (only providers that take one use it).
     */
    public function structured(Credentials $credentials, string $model, StructuredRequest $request, ?string $safetyIdentifier = null): AiResult;

    public function transcribe(Credentials $credentials, string $model, TranscriptionRequest $request): AiResult;
}
