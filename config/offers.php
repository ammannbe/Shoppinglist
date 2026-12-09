<?php

use App\Offers\Fetchers\AldiFetcher;
use App\Offers\Fetchers\DennerFetcher;
use App\Offers\Fetchers\LidlFetcher;

/*
 * Automatic import of the weekly offers into the pool (`offers:fetch`, weekly on Thursday morning).
 * See AGENTS.md «Automatic offers import». The limits protect the shops: honest user agent,
 * robots.txt, a pause between requests and a small number of requests per shop and run.
 */
return [
    // One class per shop (App\Offers\Fetchers\OfferFetcher), run in this order. Migros and Coop are
    // not possible within the rules (AGENTS.md).
    'fetchers' => [
        DennerFetcher::class,
        AldiFetcher::class,
        LidlFetcher::class,
    ],

    // Never a browser user agent: shops can see and block this reader.
    'user_agent' => 'NarrenEinkauf/1.0 (+https://shoppinglist.narrenhaus.ch; offers reader)',

    // Per shop and run, robots.txt included.
    'max_requests' => 8,

    // Seconds per request.
    'timeout' => 20,

    // Seconds between two requests to a shop (at least, a longer Crawl-delay of robots.txt wins).
    'pause' => 5,

    // Seconds for the whole run; shops not reached by then fail.
    'deadline' => 900,

    // A shop whose offers drop below this share of its last successful run imports nothing.
    'min_ratio' => 0.3,
];
