<?php

namespace App\Offers\Fetchers;

use App\Offers\FetchFailed;
use App\Offers\OfferText;
use App\Offers\OfferWeek;
use App\Offers\ShopClient;

/**
 * Lidl: the weekly flyer "LIDL AKTUELL KWxx" (Thursday to Wednesday). Its slug comes from the PDF
 * overview (https://www.lidl.ch/c/de-CH/werbeprospekte-als-pdf/s10019683); the flyer viewer loads the
 * flyer with its products as JSON (`https://endpoints.leaflets.schwarz/v4/flyer`), so neither the PDF
 * nor the AI is needed. Only food, drinks and drugstore goods are kept. The flyer names no regular
 * prices.
 */
class LidlFetcher implements OfferFetcher
{
    public const OVERVIEW = 'https://www.lidl.ch/c/de-CH/werbeprospekte-als-pdf/s10019683';

    public const FLYER_API = 'https://endpoints.leaflets.schwarz/v4/flyer';

    public function shop(): string
    {
        return 'L';
    }

    public function name(): string
    {
        return 'lidl';
    }

    public function fetch(ShopClient $http, OfferWeek $week): array
    {
        $overview = $http->get(self::OVERVIEW, [], ['Accept' => 'text/html'])->body();
        $number = $week->number();
        if (! preg_match('#/prospekt/(lidl-aktuell-kw0?'.$number.')/#i', $overview, $match)) {
            throw FetchFailed::unexpected("no flyer LIDL AKTUELL KW{$number} on the overview");
        }

        $data = $http->get(self::FLYER_API, ['flyer_identifier' => strtolower($match[1]), 'region_id' => 0], ['Accept' => 'application/json'])->json();
        $flyer = is_array($data) ? ($data['flyer'] ?? null) : null;
        if (! is_array($flyer) || ! is_array($flyer['products'] ?? null)) {
            throw FetchFailed::unexpected("no products in the flyer {$match[1]}");
        }
        $from = is_string($flyer['offerStartDate'] ?? null) ? $flyer['offerStartDate'] : $week->from->toDateString();
        $until = is_string($flyer['offerEndDate'] ?? null) ? $flyer['offerEndDate'] : $week->until()->toDateString();

        return collect($flyer['products'])
            ->filter(fn ($product) => is_array($product) && filled($product['title'] ?? null) && $this->isGrocery($product))
            ->map(fn (array $product) => $this->offer($product, $from, $until))
            ->values()
            ->all();
    }

    /**
     * @param  array<string, mixed>  $product
     */
    private function isGrocery(array $product): bool
    {
        $category = (string) ($product['wonCategoryPrimary'] ?? '');

        return ($product['categoryPrimary'] ?? null) === 'Food'
            || str_contains($category, '/Food und Near Food/')
            || str_contains($category, '/Wein, Bier und Spirituosen/');
    }

    /**
     * @param  array<string, mixed>  $product
     * @return array<string, mixed>
     */
    private function offer(array $product, string $from, string $until): array
    {
        $title = OfferText::clean($product['title']);
        $brand = OfferText::clean($product['brand'] ?? null);
        // Titles start with the brand ("QUALITÉ SUISSE Milchdrink 1,5% UHT/Multipack").
        $name = $brand !== '' && mb_stripos($title, $brand) === 0 ? trim(mb_substr($title, mb_strlen($brand))) : $title;

        return [
            'name' => mb_substr($name !== '' ? $name : $title, 0, 255),
            'brand' => OfferText::brand($brand),
            'price' => OfferText::price(is_numeric($product['price'] ?? null) ? (float) $product['price'] : null),
            'regular_price' => null,
            'discount' => null,
            'valid_from' => $from,
            'valid_until' => $until,
            'region' => null,
        ];
    }
}
