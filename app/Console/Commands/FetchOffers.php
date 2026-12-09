<?php

namespace App\Console\Commands;

use App\Offers\Fetchers\OfferFetcher;
use App\Offers\OfferFetchService;
use App\Offers\OfferWeek;
use Illuminate\Console\Attributes\Description;
use Illuminate\Console\Attributes\Signature;
use Illuminate\Console\Command;
use InvalidArgumentException;

/**
 * Imports the weekly offers of the shops into the offers pool (weekly, Thursday morning). One line
 * per shop in the log; fails (exit code 1) if any shop failed, the others are imported anyway.
 */
#[Signature('offers:fetch {shop? : Shop name or code (denner, aldi, lidl, coop or D, A, L, C), all if empty} {--dry-run : Fetch and show, import nothing} {--week=current : current or next}')]
#[Description('Import the weekly offers of the shops into the offers pool')]
class FetchOffers extends Command
{
    public function handle(OfferFetchService $service): int
    {
        try {
            $week = OfferWeek::make((string) $this->option('week'));
        } catch (InvalidArgumentException $exception) {
            $this->error($exception->getMessage());

            return self::INVALID;
        }

        $fetchers = OfferFetchService::fetchers();
        if (filled($shop = $this->argument('shop'))) {
            $fetchers = array_values(array_filter($fetchers, fn (OfferFetcher $fetcher) => strcasecmp($fetcher->name(), $shop) === 0 || $fetcher->shop() === strtoupper($shop)));
            if ($fetchers === []) {
                $this->error("Unknown shop: {$shop}.");

                return self::INVALID;
            }
        }

        $this->raiseLimits();
        $started = microtime(true);
        $dryRun = (bool) $this->option('dry-run');
        $results = $service->run($fetchers, $week, $dryRun);

        $this->info("Offers of the week {$week->from->format('d.m.')}–{$week->until()->format('d.m.Y')}".($dryRun ? ' (dry run, nothing imported)' : '').':');
        $this->table(['Shop', 'Found', 'New', 'Updated', 'Skipped', 'Removed', 'Requests', 'Result'], array_map(fn (array $result) => [
            "{$result['name']} ({$result['shop']})", $result['found'], $result['new'], $result['updated'], $result['skipped'], $result['removed'], $result['requests'],
            $result['message'] ?? 'OK',
        ], $results));

        if ($dryRun || $this->output->isVerbose()) {
            foreach ($results as $result) {
                foreach (array_slice($result['offers'], 0, 3) as $offer) {
                    $this->line(sprintf('  %s: %s%s, %s%s%s, %s–%s%s', $result['name'], $offer['brand'] ? $offer['brand'].' ' : '', $offer['name'],
                        $offer['price'] !== null ? 'CHF '.number_format($offer['price'], 2) : 'no price',
                        $offer['regular_price'] !== null ? ' (statt '.number_format($offer['regular_price'], 2).')' : '',
                        $offer['discount'] ? ', '.$offer['discount'] : '',
                        $offer['valid_from'] ?? '?', $offer['valid_until'] ?? '?', $offer['region'] ? ', '.$offer['region'] : ''));
                }
            }
        }

        if ($dryRun || $this->output->isVerbose()) {
            $this->line(sprintf('Duration %d s, peak memory %d MB (memory_limit %s).', microtime(true) - $started, memory_get_peak_usage(true) / 1048576, ini_get('memory_limit')));
        }

        return collect($results)->every(fn (array $result) => $result['ok']) ? self::SUCCESS : self::FAILURE;
    }

    /**
     * Reading the Coop PDF needs more memory than a default PHP (about 150 MB): raise memory_limit
     * to `offers.memory_limit` (never lower it) and cap the run time at the deadline plus 5 minutes.
     */
    private function raiseLimits(): void
    {
        $wanted = (string) config('offers.memory_limit');
        $current = (string) ini_get('memory_limit');
        if ($current !== '-1' && self::bytes($current) < self::bytes($wanted) && ini_set('memory_limit', $wanted) === false) {
            $this->warn("memory_limit could not be raised to {$wanted} ({$current}).");
        }
        if (! app()->runningUnitTests()) {
            set_time_limit((int) config('offers.deadline') + 300);
        }
    }

    private static function bytes(string $value): int
    {
        $value = trim($value);
        $number = (int) $value;

        return match (strtolower(substr($value, -1))) {
            'g' => $number * 1024 ** 3,
            'm' => $number * 1024 ** 2,
            'k' => $number * 1024,
            default => $number,
        };
    }
}
