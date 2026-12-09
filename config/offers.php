<?php

use App\Offers\Fetchers\AldiFetcher;
use App\Offers\Fetchers\CoopFetcher;
use App\Offers\Fetchers\DennerFetcher;
use App\Offers\Fetchers\LidlFetcher;

/*
 * Automatic import of the weekly offers into the pool (`offers:fetch`, weekly on Thursday morning).
 * See AGENTS.md «Automatic offers import». The limits protect the shops: honest user agent,
 * robots.txt, a pause between requests and a small number of requests per shop and run.
 */
return [
    // One class per shop (App\Offers\Fetchers\OfferFetcher), run in this order. Migros is not
    // possible within the rules (AGENTS.md).
    'fetchers' => [
        DennerFetcher::class,
        AldiFetcher::class,
        LidlFetcher::class,
        CoopFetcher::class,
    ],

    // Never a browser user agent: shops can see and block this reader.
    'user_agent' => 'NarrenEinkauf/1.0 (+https://shoppinglist.narrenhaus.ch; offers reader)',

    // Per shop and run, robots.txt included.
    'max_requests' => 8,

    // Seconds per request.
    'timeout' => 20,

    // Downloads of large files (the Coop flyer PDF, ~45 MB): seconds and bytes at most, no retry.
    'download_timeout' => 180,
    'max_download_bytes' => 100 * 1024 * 1024,

    // memory_limit the command raises PHP to (reading the Coop PDF needs about 150 MB).
    'memory_limit' => env('OFFERS_MEMORY_LIMIT', '512M'),

    // Seconds between two requests to a shop (at least, a longer Crawl-delay of robots.txt wins).
    'pause' => 5,

    // Seconds for the whole run; shops not reached by then fail.
    'deadline' => 900,

    // Coop's flyer text goes to the AI (Assistant::readOffers) in parts of at most `chunk`
    // characters (the planner's limit), at most `max_ai_calls` requests per run. Less text than
    // `min_text` (no text layer) or fewer offers than `min_offers` (misread) import nothing.
    'coop' => [
        'chunk' => 18000,
        'max_ai_calls' => 12,
        'min_text' => 2000,
        'min_offers' => 20,
    ],

    // A shop whose offers drop below this share of its last successful run imports nothing.
    'min_ratio' => 0.3,
];
