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
#[Signature('offers:fetch {shop? : Shop name or code (denner, aldi, lidl or D, A, L), all if empty} {--dry-run : Fetch and show, import nothing} {--week=current : current or next}')]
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

        $dryRun = (bool) $this->option('dry-run');
        $results = $service->run($fetchers, $week, $dryRun);

        $this->info("Offers of the week {$week->from->format('d.m.')}–{$week->until()->format('d.m.Y')}".($dryRun ? ' (dry run, nothing imported)' : '').':');
        $this->table(['Shop', 'Found', 'New', 'Updated', 'Skipped', 'Requests', 'Result'], array_map(fn (array $result) => [
            "{$result['name']} ({$result['shop']})", $result['found'], $result['new'], $result['updated'], $result['skipped'], $result['requests'],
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

        return collect($results)->every(fn (array $result) => $result['ok']) ? self::SUCCESS : self::FAILURE;
    }
}
