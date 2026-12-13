<?php

namespace App\Offers;

use App\Models\Offer;
use App\Models\Store;
use App\Models\User;
use App\Support\ShopRegions;
use Illuminate\Support\Collection;

/**
 * The offers a user plans with (week planner, `GET /offers/summary`): everything valid and
 * visible (`Offer::visibleTo`) of the shops of the user's country, minus the shops the user
 * switched off (`preferences.offer_shops_off`) and the single offers excluded
 * (`preferences.offers_excluded`).
 *
 * Regions (ShopRegions): a regional shop without a chosen region gives only its national offers
 * (region null), with one its national offers and that region's. The user's own offers always
 * count (they read them themselves). `#/offers` still lists all regions without a chosen one.
 */
class OfferSelection
{
    /**
     * Offers per planner search (`page`): the AI and the recipe app candidates get the same window of
     * the ranked offers (OfferSelection::ranked), the n-th «Weitere suchen» the n-th window.
     */
    public const PAGE_SIZE = 150;

    /** Excluded offer ids kept per user (the newest). */
    public const EXCLUDED_LIMIT = 500;

    /** Offers of the automatic import (`offers:fetch`) are from Swiss shops. */
    public const IMPORT_COUNTRY = 'CH';

    /** @var Collection<int, Offer>|null */
    private ?Collection $pool = null;

    public function __construct(private User $user) {}

    public static function for(User $user): self
    {
        return new self($user);
    }

    /** Country of the user's shops (existing users without one: CH). */
    public static function country(User $user): string
    {
        return $user->preferences['country'] ?? 'CH';
    }

    /** @return list<string> tags of the shops the user switched off */
    public static function shopsOff(User $user): array
    {
        return array_values(array_filter((array) ($user->preferences['offer_shops_off'] ?? []), 'is_string'));
    }

    /** @return list<string> ids of the offers the user excluded */
    public static function excluded(User $user): array
    {
        return array_values(array_filter((array) ($user->preferences['offers_excluded'] ?? []), 'is_string'));
    }

    /**
     * Excluded ids to store: only offers the user still sees (expired and deleted ones are
     * dropped), the newest `EXCLUDED_LIMIT` (ids are appended when excluded).
     *
     * @param  list<string>  $ids
     * @return list<string>
     */
    public static function pruneExcluded(User $user, array $ids): array
    {
        $ids = array_values(array_unique($ids));
        $existing = Offer::visibleTo($user)->whereIn('id', $ids)->pluck('id')->all();

        return array_slice(array_values(array_intersect($ids, $existing)), -self::EXCLUDED_LIMIT);
    }

    /**
     * Tags of the shops of the user's country: standard shops offered there and the user's own shops.
     *
     * @return list<string>
     */
    public function countryShops(): array
    {
        $country = self::country($this->user);

        return Store::query()
            ->where(fn ($q) => $q->whereNull('owner_id')->orWhere('owner_id', $this->user->id))
            ->get(['name', 'code', 'countries', 'owner_id'])
            ->filter(fn (Store $store) => $store->owner_id !== null || ! $store->countries || in_array($country, $store->countries, true))
            ->map(fn (Store $store) => $store->code ?: $store->name)
            ->values()
            ->all();
    }

    /**
     * Visible offers of the user's country, all regions (before the region rule and the user's choices).
     *
     * @return Collection<int, Offer>
     */
    private function pool(): Collection
    {
        if ($this->pool === null) {
            $country = self::country($this->user);
            $shops = $this->countryShops();
            $this->pool = Offer::visibleTo($this->user)->get()
                ->filter(fn (Offer $offer) => $offer->user_id === $this->user->id || (
                    // Shared offers: shops of the country (or without shop); imported ones are Swiss.
                    ($offer->store === null || in_array($offer->store, $shops, true))
                    && ($offer->user_id !== null || $country === self::IMPORT_COUNTRY)
                ))
                ->values();
        }

        return $this->pool;
    }

    /**
     * Whether an offer passes the region rule (own offers always do).
     */
    public function inRegion(Offer $offer): bool
    {
        if ($offer->region === null || $offer->user_id === $this->user->id || ShopRegions::of($offer->store) === []) {
            return true;
        }

        return ShopRegions::valid($offer->store, $this->user->preferences['regions'][$offer->store] ?? null) === $offer->region;
    }

    /**
     * Offers of the country passing the region rule, before shops off and exclusions.
     *
     * @return Collection<int, Offer>
     */
    public function selectable(): Collection
    {
        return $this->pool()->filter(fn (Offer $offer) => $this->inRegion($offer))->values();
    }

    /**
     * The offers the user plans with.
     *
     * @return Collection<int, Offer>
     */
    public function offers(): Collection
    {
        $off = self::shopsOff($this->user);
        $excluded = array_flip(self::excluded($this->user));

        return $this->selectable()
            ->filter(fn (Offer $offer) => ! isset($excluded[$offer->id]) && ($offer->store === null || ! in_array($offer->store, $off, true)))
            ->values();
    }

    /**
     * Offers for the AI: the first page (the best PAGE_SIZE deals) in the shape the planner clients send.
     *
     * @return list<array<string, mixed>>
     */
    public function forAi(): array
    {
        return $this->page(0)['offers'];
    }

    /**
     * One window of PAGE_SIZE ranked offers for a planner search (AI and recipe app candidates). Pages
     * past the last start at the top again (page modulo the number of pages); `wrapped` tells the user
     * so when there are several pages (with one page every search uses all offers, as before).
     *
     * @return array{offers: list<array<string, mixed>>, page: int, pages: int, wrapped: bool}
     */
    public function page(int $page): array
    {
        $ranked = self::ranked($this->offers());
        $pages = max(1, (int) ceil($ranked->count() / self::PAGE_SIZE));
        $page = max(0, $page);
        $used = $page % $pages;

        return [
            'offers' => self::payloads($ranked->slice($used * self::PAGE_SIZE, self::PAGE_SIZE)),
            'page' => $used,
            'pages' => $pages,
            'wrapped' => $pages > 1 && $page >= $pages && $used === 0,
        ];
    }

    /**
     * Summary for the planner chip and the settings: offers planned with, per shop with offers
     * (switched off ones too, with their count), and the regional shops that need a region.
     *
     * @return array{count: int, shops: list<array{tag: ?string, count: int, off: bool}>, needs_region: list<string>}
     */
    public function summary(): array
    {
        $off = self::shopsOff($this->user);
        $excluded = array_flip(self::excluded($this->user));
        $chosen = (array) ($this->user->preferences['regions'] ?? []);

        // Shops with offers in the user's country; a regional shop is listed also when only offers
        // of regions are there (count 0 until a region is chosen).
        $shops = $this->pool()
            ->filter(fn (Offer $offer) => ! isset($excluded[$offer->id]))
            ->groupBy(fn (Offer $offer) => $offer->store ?? '')
            ->map(fn (Collection $offers, string $tag) => [
                'tag' => $tag === '' ? null : $tag,
                'count' => $offers->filter(fn (Offer $offer) => $this->inRegion($offer))->count(),
                'off' => $tag !== '' && in_array($tag, $off, true),
            ])
            ->sortBy(fn (array $shop) => [$shop['tag'] === null ? 1 : 0, mb_strtolower($shop['tag'] ?? '')])
            ->values();

        $needsRegion = $this->pool()
            ->filter(fn (Offer $offer) => $offer->region !== null && $offer->user_id !== $this->user->id
                && ShopRegions::valid($offer->store, $chosen[$offer->store] ?? null) === null
                && ! in_array($offer->store, $off, true))
            ->pluck('store')->unique()->sort()->values()->all();

        return [
            'count' => $shops->where('off', false)->sum('count'),
            'shops' => $shops->all(),
            'needs_region' => $needsRegion,
        ];
    }

    /**
     * Best deals first: highest discount (percent), then cheapest, then by name and id (deterministic).
     *
     * @param  Collection<int, Offer>  $offers
     * @return Collection<int, Offer>
     */
    public static function ranked(Collection $offers): Collection
    {
        return $offers->sort(fn (Offer $a, Offer $b) => self::discountPercent($b) <=> self::discountPercent($a)
            ?: ($a->price ?? PHP_FLOAT_MAX) <=> ($b->price ?? PHP_FLOAT_MAX)
            ?: strcmp(mb_strtolower($a->name), mb_strtolower($b->name))
            ?: strcmp($a->id, $b->id))->values();
    }

    /**
     * Discount in percent: from price and regular price, otherwise a percentage in the discount
     * text ("−30 %", "50% Rabatt"), otherwise 0 ("2 für 1" counts as nothing known).
     */
    public static function discountPercent(Offer $offer): float
    {
        if ($offer->price !== null && $offer->regular_price !== null && $offer->regular_price > 0 && $offer->price < $offer->regular_price) {
            return round((1 - $offer->price / $offer->regular_price) * 100, 2);
        }
        if ($offer->discount !== null && preg_match('/(\d+(?:[.,]\d+)?)\s*%/u', $offer->discount, $match)) {
            return min(100.0, (float) str_replace(',', '.', $match[1]));
        }

        return 0.0;
    }

    /**
     * @param  Collection<int, Offer>  $offers
     * @return list<array<string, mixed>>
     */
    private static function payloads(Collection $offers): array
    {
        return $offers->map(fn (Offer $offer) => [
            'name' => $offer->name,
            'brand' => $offer->brand,
            'price' => $offer->price,
            'regular_price' => $offer->regular_price,
            'discount' => $offer->discount,
            'valid_from' => $offer->valid_from?->format('Y-m-d'),
            'valid_until' => $offer->valid_until?->format('Y-m-d'),
            'store' => $offer->store,
        ])->values()->all();
    }
}
