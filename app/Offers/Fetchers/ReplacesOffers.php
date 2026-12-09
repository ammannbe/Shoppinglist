<?php

namespace App\Offers\Fetchers;

/**
 * A fetcher whose names vary between runs (read by the AI): its import replaces the imported offers
 * of the shop in the same period instead of adding near duplicates. Offers of users stay.
 */
interface ReplacesOffers {}
