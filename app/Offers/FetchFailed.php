<?php

namespace App\Offers;

use RuntimeException;

/**
 * A shop could not be read this run (blocked, robots.txt, limits, unexpected answer). The shop
 * is skipped, its offers in the pool stay until they expire.
 */
class FetchFailed extends RuntimeException
{
    public static function blocked(string $url, int $status): self
    {
        return new self("Blocked by the shop ({$status} for {$url}), skipped.");
    }

    public static function unexpected(string $what): self
    {
        return new self("Unexpected answer: {$what}.");
    }
}
