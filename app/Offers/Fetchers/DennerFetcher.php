<?php

namespace App\Offers\Fetchers;

use App\Offers\FetchFailed;
use App\Offers\OfferText;
use App\Offers\OfferWeek;
use App\Offers\ShopClient;

/**
 * Denner: the JSON the offers page itself loads for its pages (https://www.denner.ch/de/aktionen/aktuelle-aktionen,
 * `POST /nuxt-api/promotions`, 100 per page, about 240 offers = 3 requests).
 */
class DennerFetcher implements OfferFetcher
{
    public const URL = 'https://www.denner.ch/nuxt-api/promotions';

    private const PER_PAGE = 100;

    private const MAX_PAGES = 5;

    public function shop(): string
    {
        return 'D';
    }

    public function name(): string
    {
        return 'denner';
    }

    public function fetch(ShopClient $http, OfferWeek $week): array
    {
        $items = [];
        $page = 1;
        do {
            $data = $http->postJson(self::URL, [
                'lang' => 'de',
                'promoFlag' => $week->next ? 'promo_next_week' : 'promo_current_week',
                'facetName' => null,
                'facetValue' => null,
                'page' => $page,
                'hitsPerPage' => self::PER_PAGE,
                'sort' => null,
                'includeHighlights' => false,
            ], ['Accept' => 'application/json'])->json();
            if (! is_array($data) || ! is_array($data['items'] ?? null)) {
                throw FetchFailed::unexpected('no items in the Denner promotions');
            }
            $items = [...$items, ...$data['items']];
            $pages = (int) ($data['stats']['totalPages'] ?? 1);
        } while (++$page <= min($pages, self::MAX_PAGES));

        return collect($items)
            ->filter(fn ($item) => is_array($item) && ($item['kind'] ?? 'product') === 'product' && filled($item['name'] ?? null))
            ->map(fn (array $item) => $this->offer($item, $week))
            ->values()
            ->all();
    }

    /**
     * @param  array<string, mixed>  $item
     * @return array<string, mixed>
     */
    private function offer(array $item, OfferWeek $week): array
    {
        $name = rtrim(OfferText::clean($item['name']), '* ');
        $price = OfferText::price($item['price'] ?? null);
        $discount = OfferText::discount($item['discount_text'] ?? null);
        // Assortment offers ("30% ab 2 Stück auf das ganze L'Oreal Sortiment") have no price: the discount is the name's start.
        if ($price === null && preg_match('/^(\d+\s*%(?:\s+ab\s+\d+\s+Stück)?|½\s*Preis)\s+auf\s+(?:alle[sn]?|das\s+ganze|den\s+ganzen|die\s+ganze)?\s*(.+)$/iu', $name, $match)) {
            $discount = OfferText::discount($match[1]);
            $name = trim($match[2]);
        }
        [$from, $until] = $this->dates((string) ($item['promotionLabel'] ?? ''), $week);

        return [
            'name' => mb_substr($name, 0, 255),
            // The names start with the brand; the tracking brand is often the wine region.
            'brand' => null,
            'price' => $price,
            'regular_price' => $price !== null ? OfferText::price($item['insteadPriceText'] ?? null) : null,
            'discount' => $discount,
            'valid_from' => $from,
            'valid_until' => $until,
            'region' => null,
        ];
    }

    /**
     * "03.12.–09.12.2026" (also across the new year: "29.12.–04.01.2027"); otherwise the offers week.
     *
     * @return array{0: string, 1: string}
     */
    private function dates(string $label, OfferWeek $week): array
    {
        if (preg_match('/(\d{1,2})\.(\d{1,2})\.(\d{4})?\s*[–-]\s*(\d{1,2})\.(\d{1,2})\.(\d{4})/u', $label, $m)) {
            $untilYear = (int) $m[6];
            $fromYear = $m[3] !== '' ? (int) $m[3] : ((int) $m[2] > (int) $m[5] ? $untilYear - 1 : $untilYear);

            return [sprintf('%04d-%02d-%02d', $fromYear, $m[2], $m[1]), sprintf('%04d-%02d-%02d', $untilYear, $m[5], $m[4])];
        }

        return [$week->from->toDateString(), $week->until()->toDateString()];
    }
}
