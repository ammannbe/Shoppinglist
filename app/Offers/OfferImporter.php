<?php

namespace App\Offers;

use App\Models\Offer;
use App\Support\ShopRegions;
use Illuminate\Support\Facades\DB;

/**
 * Saves fetched offers of one shop in the pool as offers without user (shared, read only).
 * The same offer (Offer::sameAs) is not added twice: an imported one is updated, one a user
 * shared already is left alone.
 */
class OfferImporter
{
    /**
     * With `$replace` (ReplacesOffers), imported offers of the shop in the same period (the earliest
     * start to the latest end of `$offers`) that are not in `$offers` are deleted.
     *
     * @param  list<array<string, mixed>>  $offers  normalized offers (OfferImporter::normalize)
     * @return array{new: int, updated: int, skipped: int, removed: int}
     */
    public function import(string $shop, array $offers, bool $replace = false): array
    {
        $counts = ['new' => 0, 'updated' => 0, 'skipped' => 0, 'removed' => 0];

        DB::transaction(function () use ($shop, $offers, $replace, &$counts) {
            $kept = [];
            foreach ($offers as $data) {
                $data = [...$data, 'store' => $shop, 'shared' => true];
                $same = Offer::sameAs($data)
                    ->where(fn ($q) => $q->whereNull('user_id')->orWhere('shared', true))
                    ->orderByRaw('user_id is null desc')
                    ->first();
                if ($same === null) {
                    $kept[] = Offer::create($data)->id;
                    $counts['new']++;
                } elseif ($same->isSystem()) {
                    $same->fill($data);
                    $same->isDirty() ? $same->save() : $same->touch();
                    $kept[] = $same->id;
                    $counts['updated']++;
                } else {
                    $counts['skipped']++;
                }
            }

            $from = collect($offers)->pluck('valid_from')->filter()->min();
            $until = collect($offers)->pluck('valid_until')->filter()->max();
            if ($replace && $from !== null && $until !== null) {
                $counts['removed'] = Offer::query()->whereNull('user_id')->where('store', $shop)
                    ->whereDate('valid_from', '>=', $from)->whereDate('valid_until', '<=', $until)
                    ->whereNotIn('id', $kept)->delete();
            }
        });

        return $counts;
    }

    /**
     * Valid offers of a shop, in the pool's format: name required, dates as Y-m-d, the region
     * only if it belongs to the shop, duplicates (same key) once.
     *
     * @param  list<array<string, mixed>>  $offers
     * @return list<array<string, mixed>>
     */
    public static function normalize(string $shop, array $offers): array
    {
        return collect($offers)
            ->filter(fn ($offer) => is_array($offer) && is_string($offer['name'] ?? null) && trim($offer['name']) !== '')
            ->map(function (array $offer) use ($shop) {
                $from = Offer::date($offer['valid_from'] ?? null);
                $until = Offer::date($offer['valid_until'] ?? null);

                return [
                    'name' => mb_substr(trim($offer['name']), 0, 255),
                    'brand' => filled($offer['brand'] ?? null) ? mb_substr(trim($offer['brand']), 0, 255) : null,
                    'price' => is_numeric($offer['price'] ?? null) ? (float) $offer['price'] : null,
                    'regular_price' => is_numeric($offer['regular_price'] ?? null) ? (float) $offer['regular_price'] : null,
                    'discount' => filled($offer['discount'] ?? null) ? mb_substr(trim($offer['discount']), 0, 100) : null,
                    'valid_from' => $from !== null && $until !== null && $from > $until ? null : $from,
                    'valid_until' => $until,
                    'region' => ShopRegions::valid($shop, $offer['region'] ?? null),
                ];
            })
            ->unique(fn (array $offer) => implode("\0", [mb_strtolower($offer['name']), $offer['brand'], $offer['region'], $offer['valid_until']]))
            ->values()
            ->all();
    }
}
