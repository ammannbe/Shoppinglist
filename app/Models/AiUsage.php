<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * One AI request (written by App\Ai\AiMeter for every request, also failed ones): feature, provider,
 * model, whose key, tokens, audio, cost in USD micros. Never prompts, answers, transcripts, images or audio.
 */
class AiUsage extends Model
{
    use HasUuids;

    public const UPDATED_AT = null;

    public const OK = 'ok';

    public const ERROR = 'error';

    public const RATE_LIMITED = 'rate_limited';

    public const BUDGET = 'budget';

    protected $guarded = [];

    protected function casts(): array
    {
        return [
            'input_tokens' => 'integer',
            'cached_input_tokens' => 'integer',
            'output_tokens' => 'integer',
            'reasoning_tokens' => 'integer',
            'audio_ms' => 'integer',
            'images' => 'integer',
            'cost_micros' => 'integer',
            'duration_ms' => 'integer',
            'created_at' => 'datetime',
        ];
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }
}
