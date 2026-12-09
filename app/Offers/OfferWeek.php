<?php

namespace App\Offers;

use Illuminate\Support\Carbon;
use InvalidArgumentException;

/**
 * The offers week: Thursday to Wednesday (Swiss time), like the weekly offers of Denner, Lidl
 * and Migros, which change on Thursday. `current` is the week of today, `next` the one after.
 */
class OfferWeek
{
    public function __construct(public readonly Carbon $from, public readonly bool $next = false) {}

    public static function make(string $week = 'current', ?Carbon $today = null): self
    {
        if (! in_array($week, ['current', 'next'], true)) {
            throw new InvalidArgumentException("Unknown week: {$week} (current or next).");
        }
        $today = ($today ?? now())->copy()->setTimezone('Europe/Zurich')->startOfDay();
        $from = $today->copy()->subDays(($today->dayOfWeekIso - 4 + 7) % 7);

        return new self($week === 'next' ? $from->addWeek() : $from, $week === 'next');
    }

    public function until(): Carbon
    {
        return $this->from->copy()->addDays(6);
    }

    /** ISO week number of the week's Thursday (the week of a Thursday-to-Wednesday flyer). */
    public function number(): int
    {
        return $this->from->isoWeek;
    }

    public function key(): string
    {
        return $this->next ? 'next' : 'current';
    }
}
