# 0016 – Import shop offers only within robots.txt and with an honest user agent; leave Migros out

- Status: accepted
- Date: 2026-12-09
- Source: commits `8b12320` (`offers:fetch`), `9524de1`, `e5bb27d`, `42ac3cd`, `f68b469` ("Document the offers import and why Migros and Coop are left out"), `config/offers.php`, `AGENTS.md` «Automatic offers import (`offers:fetch`)». Reconstructed on 2026-12-31 from git history and project docs.

## Context

The planner should use the weekly offers of the Swiss discounters without users typing them in. The shops publish no API for this.

## Decision

`offers:fetch` (Thursday 05:30) reads Denner, Aldi and Lidl from the JSON their own pages load; no AI for these. Every request goes through `App\Offers\ShopClient`: user agent `offers.user_agent` (never a browser one), robots.txt per host, ≥ 5 s between requests, max. 8 requests per shop and run. 401/403/429 or a challenge page = blocked: the shop is skipped, never worked around. Imported offers are shared, read only and have no user.

## Alternatives considered

- Migros – dropped: its offers page loads `/product-display/…/promotion/search`, which robots.txt disallows; the other endpoints need its ids. Regional Migros offers stay possible by reading them by hand.
- Coop – first dropped too (`f68b469`), then imported from its PDF the same day (see [0017](0017-read-the-coop-flyer-from-the-pdf-text-layer.md)).

## Consequences

A shop with no offers or fewer than 30 % of its last run imports nothing (`offers.min_ratio`); there is no failure notification. A new shop needs its robots.txt checked for every path used.
