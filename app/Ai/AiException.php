<?php

namespace App\Ai;

use RuntimeException;
use Throwable;

/**
 * The AI assistant is not available or its answer is unusable; the message is shown to the user.
 * `status`: the HTTP status of the answer (503 unless said otherwise), `reason`: a short machine
 * readable cause for the client (null: the usual failure), `context`: extra fields of the answer.
 */
class AiException extends RuntimeException
{
    public const SPEND_LIMIT = 'spend_limit';

    public const RATE_LIMITED = 'rate_limited';

    /** The user's monthly budget of the app's key is used up (429, `context.resets_at`). */
    public const BUDGET = 'budget';

    /**
     * @param  array<string, mixed>  $context  extra fields of the JSON answer (no secrets)
     */
    public function __construct(string $message = '', public readonly int $status = 503, public readonly ?string $reason = null, ?Throwable $previous = null, public readonly array $context = [])
    {
        parent::__construct($message, 0, $previous);
    }
}
