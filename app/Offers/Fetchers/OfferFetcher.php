<?php

namespace App\Offers\Fetchers;

use App\Offers\FetchFailed;
use App\Offers\OfferWeek;
use App\Offers\ShopClient;

/**
 * Reads the offers of one shop for the offers pool. All requests go through the ShopClient (it
 * enforces robots.txt, the pause and the request limit); parse deterministically, no AI.
 */
interface OfferFetcher
{
    /** Shop tag (code of the standard shop, `items.stores`). */
    public function shop(): string;

    /** Name for logs and the command (lower case, e.g. `denner`). */
    public function name(): string;

    /**
     * @return list<array{name: string, brand: ?string, price: ?float, regular_price: ?float, discount: ?string, valid_from: ?string, valid_until: ?string, region: ?string}>
     *
     * @throws FetchFailed
     */
    public function fetch(ShopClient $http, OfferWeek $week): array;
}
