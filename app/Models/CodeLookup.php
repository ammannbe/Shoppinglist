<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\MassPrunable;
use Illuminate\Database\Eloquent\Model;

/**
 * Cached Open Food Facts answer for a GTIN (CodeLookupController): `found` with the product fields, `not_found`, or
 * `unavailable` (OFF answered 429/5xx or timed out). Expired rows are asked again and pruned daily (model:prune).
 */
#[Fillable(['gtin', 'status', 'data', 'fetched_at', 'expires_at'])]
class CodeLookup extends Model
{
    use MassPrunable;

    public const FOUND = 'found';

    public const NOT_FOUND = 'not_found';

    public const UNAVAILABLE = 'unavailable';

    /** How long an answer is kept, in minutes. */
    public const TTL = [
        self::FOUND => 30 * 24 * 60,
        self::NOT_FOUND => 7 * 24 * 60,
        self::UNAVAILABLE => 5,
    ];

    public $timestamps = false;

    protected function casts(): array
    {
        return [
            'data' => 'array',
            'fetched_at' => 'datetime',
            'expires_at' => 'datetime',
        ];
    }

    public function prunable(): Builder
    {
        return static::where('expires_at', '<', now());
    }

    /**
     * Stores the answer for the GTIN (replacing an expired one).
     *
     * @param  array<string, mixed>|null  $data
     */
    public static function remember(string $gtin, string $status, ?array $data = null): self
    {
        return self::updateOrCreate(['gtin' => $gtin], [
            'status' => $status,
            'data' => $status === self::FOUND ? $data : null,
            'fetched_at' => now(),
            'expires_at' => now()->addMinutes(self::TTL[$status]),
        ]);
    }
}
