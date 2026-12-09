<?php

namespace App\Offers;

use App\Offers\Fetchers\OfferFetcher;
use App\Offers\Fetchers\ReplacesOffers;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Runs the shop fetchers one after the other (a failing shop does not stop the others), checks the
 * result against the last successful run and imports it into the pool.
 *
 * A shop imports nothing when it finds no offers or less than `offers.min_ratio` of its last
 * successful run (count kept in the cache, per shop and week); its offers in the pool stay
 * until they expire. Offers not published yet (NotPublished) are no failure.
 */
class OfferFetchService
{
    public function __construct(private OfferImporter $importer) {}

    /**
     * @return list<OfferFetcher>
     */
    public static function fetchers(): array
    {
        return array_map(fn (string $class) => app($class), config('offers.fetchers'));
    }

    /**
     * @param  list<OfferFetcher>  $fetchers
     * @return list<array{shop: string, name: string, ok: bool, found: int, new: int, updated: int, skipped: int, removed: int, requests: int, message: ?string, offers: list<array<string, mixed>>}>
     */
    public function run(array $fetchers, OfferWeek $week, bool $dryRun = false): array
    {
        $deadline = now()->addSeconds((int) config('offers.deadline'));

        return array_map(fn (OfferFetcher $fetcher) => $this->runShop($fetcher, $week, $dryRun, new ShopClient($deadline)), $fetchers);
    }

    /**
     * @return array{shop: string, name: string, ok: bool, found: int, new: int, updated: int, skipped: int, removed: int, requests: int, message: ?string, offers: list<array<string, mixed>>}
     */
    private function runShop(OfferFetcher $fetcher, OfferWeek $week, bool $dryRun, ShopClient $http): array
    {
        $result = ['shop' => $fetcher->shop(), 'name' => $fetcher->name(), 'ok' => false, 'found' => 0, 'new' => 0, 'updated' => 0, 'skipped' => 0, 'removed' => 0, 'requests' => 0, 'message' => null, 'offers' => []];

        try {
            $offers = OfferImporter::normalize($fetcher->shop(), $fetcher->fetch($http, $week));
            $result['found'] = count($offers);
            $result['offers'] = $offers;
            $key = "offers-fetch:{$fetcher->name()}:{$week->key()}:count";
            $previous = (int) Cache::get($key, 0);

            if ($offers === []) {
                $result['message'] = 'No offers found, nothing imported.';
            } elseif ($previous > 0 && count($offers) < $previous * (float) config('offers.min_ratio')) {
                $result['message'] = 'Only '.count($offers)." offers (last run {$previous}), nothing imported.";
            } else {
                $result['ok'] = true;
                if (! $dryRun) {
                    $result = [...$result, ...$this->importer->import($fetcher->shop(), $offers, $fetcher instanceof ReplacesOffers)];
                    Cache::forever($key, count($offers));
                }
            }
        } catch (NotPublished $exception) {
            $result['ok'] = true;
            $result['message'] = $exception->getMessage();
        } catch (FetchFailed $exception) {
            $result['message'] = $exception->getMessage();
        } catch (Throwable $exception) {
            report($exception);
            $result['message'] = 'Failed: '.$exception->getMessage();
        }
        $result['requests'] = $http->requests();

        $line = sprintf('offers:fetch %s (%s, week %s%s): found %d, new %d, updated %d, skipped %d, %s%d requests%s',
            $fetcher->name(), $fetcher->shop(), $week->from->toDateString(), $dryRun ? ', dry run' : '',
            $result['found'], $result['new'], $result['updated'], $result['skipped'], $result['removed'] ? "removed {$result['removed']}, " : '', $result['requests'],
            $result['message'] ? ' – '.$result['message'] : '');
        $result['ok'] ? Log::info($line) : Log::warning($line);

        return $result;
    }
}
