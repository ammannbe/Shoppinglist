<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\MassPrunable;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\UniqueConstraintViolationException;

/**
 * Cached Open Food Facts answer for a GTIN (CodeLookupController): `found` with the product fields, `not_found`, or
 * `unavailable` (OFF answered 429/5xx or timed out). Expired rows are asked again and pruned daily (model:prune); an
 * expired «found» row is kept `STALE_DAYS` longer as the fallback while OFF cannot be asked (served as stale).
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

    /** Days an expired «found» answer is kept as the fallback before it is pruned. */
    public const STALE_DAYS = 60;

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
        return static::where(fn (Builder $query) => $query->where('status', '!=', self::FOUND)->where('expires_at', '<', now()))
            ->orWhere(fn (Builder $query) => $query->where('status', self::FOUND)->where('expires_at', '<', now()->subDays(self::STALE_DAYS)));
    }

    /** A «found» answer older than its time to live (served only because OFF could not be asked again). */
    public function isStale(): bool
    {
        return $this->status === self::FOUND && $this->fetched_at !== null
            && $this->fetched_at->lt(now()->subMinutes(self::TTL[self::FOUND]));
    }

    /**
     * Stores the answer for the GTIN (replacing an expired one).
     *
     * @param  array<string, mixed>|null  $data
     */
    public static function remember(string $gtin, string $status, ?array $data = null): self
    {
        $values = [
            'status' => $status,
            'data' => $status === self::FOUND ? $data : null,
            'fetched_at' => now(),
            'expires_at' => now()->addMinutes(self::TTL[$status]),
        ];
        try {
            return self::updateOrCreate(['gtin' => $gtin], $values);
        } catch (UniqueConstraintViolationException) {
            // A parallel lookup of the same code inserted it first: the row is there now, update it.
            $lookup = self::where('gtin', $gtin)->firstOrFail();
            $lookup->fill($values)->save();

            return $lookup;
        }
    }

    /**
     * OFF could not answer (429, 5xx, timeout): asked again after 5 minutes. An expired «found» row keeps its data and
     * is served meanwhile (stale); otherwise «unavailable» is stored.
     */
    public static function unavailable(string $gtin): self
    {
        $found = self::where('gtin', $gtin)->where('status', self::FOUND)->first();
        if ($found === null) {
            return self::remember($gtin, self::UNAVAILABLE);
        }
        $found->expires_at = now()->addMinutes(self::TTL[self::UNAVAILABLE]);
        $found->save();

        return $found;
    }
}
