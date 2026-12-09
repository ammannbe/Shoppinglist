<?php

namespace App\Offers\Fetchers;

use App\Offers\FetchFailed;
use App\Offers\NuxtData;
use App\Offers\OfferText;
use App\Offers\OfferWeek;
use App\Offers\ShopClient;

/**
 * Aldi Suisse: the offers start on Monday and Thursday, one server-rendered page per start date
 * (https://www.aldi-suisse.ch/de/aktionen-und-angebote/2026-12-03, products in its `__NUXT_DATA__`).
 * The start dates come from the links of the home page. The week takes the dates from its
 * Monday before to its Sunday (Monday + Thursday). Many offers are non-food special buys: only
 * food, drinks, drugstore and household goods are kept. Aldi names no end date ("while stocks
 * last"), so the offers have none (removed after Offer::UNDATED_DAYS).
 */
class AldiFetcher implements OfferFetcher
{
    public const BASE = 'https://www.aldi-suisse.ch';

    private const MAX_PAGES_PER_DATE = 2;

    /** Subcategories of "Aktionen" that are not groceries (slugs). */
    private const NON_FOOD = [
        'auto-toeff-velo', 'basteln', 'batterien-akkus', 'bekleidung-accessoires', 'beleuchtung', 'buecher-zeitungen-zeitschriften',
        'bueroartikel', 'damenbekleidung', 'deko-artikel', 'elektronik', 'feuerwerk', 'haushalt', 'heimtextilien', 'heimwerken',
        'herrenbekleidung', 'kinderbekleidung', 'kueche', 'outdoor-sport-freizeit', 'pflanzen-blumen', 'spielwaren',
    ];

    public function shop(): string
    {
        return 'A';
    }

    public function name(): string
    {
        return 'aldi';
    }

    public function fetch(ShopClient $http, OfferWeek $week): array
    {
        $home = $http->get(self::BASE.'/de', [], ['Accept' => 'text/html'])->body();
        preg_match_all('#/de/aktionen-und-angebote/(\d{4}-\d{2}-\d{2})["?]#', $home, $matches);
        $first = $week->from->copy()->subDays(3)->toDateString();
        $last = $week->from->copy()->addDays(3)->toDateString();
        $dates = collect($matches[1])->unique()->filter(fn (string $date) => $date >= $first && $date <= $last)->sort()->values();
        if ($dates->isEmpty()) {
            throw FetchFailed::unexpected("no Aldi offer dates between {$first} and {$last}");
        }

        $offers = [];
        foreach ($dates as $date) {
            $page = 1;
            do {
                $html = $http->get(self::BASE.'/de/aktionen-und-angebote/'.$date, $page > 1 ? ['page' => $page] : [], ['Accept' => 'text/html'])->body();
                $result = NuxtData::fromHtml($html)['pinia']['search']['searchResult'] ?? null;
                if (! is_array($result) || ! is_array($result['data'] ?? null)) {
                    throw FetchFailed::unexpected("no products on the Aldi page of {$date}");
                }
                foreach ($result['data'] as $product) {
                    if (is_array($product) && $this->isGrocery($product)) {
                        $offers[] = $this->offer($product, $date);
                    }
                }
                $pagination = $result['meta']['pagination'] ?? [];
                $more = (int) ($pagination['offset'] ?? 0) + (int) ($pagination['limit'] ?? 0) < (int) ($pagination['totalCount'] ?? 0);
            } while ($more && ++$page <= self::MAX_PAGES_PER_DATE);
        }

        return $offers;
    }

    /**
     * @param  array<string, mixed>  $product
     */
    private function isGrocery(array $product): bool
    {
        // Slugs are paths: "aktionen", "aktionen/haushalt", "alkoholfreie-getraenke/kaffee".
        $slugs = collect($product['categories'] ?? [])->map(fn ($category) => is_array($category) ? (string) ($category['urlSlugText'] ?? '') : '')->filter();
        if ($slugs->contains(fn (string $slug) => str_starts_with($slug, 'aktionen/') && in_array(basename($slug), self::NON_FOOD, true))) {
            return false;
        }

        // Groceries have a content unit (g, l, pieces) or a category of the assortment (not "Aktionen");
        // non-food special buys have neither. A real reduction counts too.
        return filled($product['contentUnit'] ?? null)
            || $slugs->contains(fn (string $slug) => $slug !== 'aktionen' && ! str_starts_with($slug, 'aktionen/'))
            || filled($product['price']['wasPriceDisplay'] ?? null);
    }

    /**
     * @param  array<string, mixed>  $product
     * @return array<string, mixed>
     */
    private function offer(array $product, string $date): array
    {
        $price = isset($product['price']['amount']) && is_numeric($product['price']['amount']) ? OfferText::price($product['price']['amount'] / 100) : null;
        $regular = OfferText::price($product['price']['wasPriceDisplay'] ?? null);

        return [
            'name' => mb_substr(OfferText::clean($product['name'] ?? ''), 0, 255),
            'brand' => OfferText::brand($product['brandName'] ?? null),
            'price' => $price,
            'regular_price' => $regular,
            'discount' => OfferText::percentOff($price, $regular),
            'valid_from' => is_string($product['onSaleDate'] ?? null) ? $product['onSaleDate'] : $date,
            'valid_until' => null,
            'region' => null,
        ];
    }
}
