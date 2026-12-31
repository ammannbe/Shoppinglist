# 0028 – Look up unknown codes at Open Food Facts only opt-in, through our server, cached and rate-limited

- Status: accepted
- Date: 2026-12-13
- Source: `docs/barcode-scanning-plan.md` «Decisions» (decision 4) and section 3.10, commits `107020c` (phase 6), `d1d4fa8` (OFF limits and stale fallback), `AGENTS.md` «Barcode scanning» (Open Food Facts lookup). Reconstructed on 2026-12-31 from git history and project docs.

## Context

Benjamin wanted unknown codes looked up (decision 4). Open Food Facts allows 15 product reads per minute per IP, and all users share the server's IP.

## Decision

Setting «Unbekannte Codes bei Open Food Facts nachschlagen» (`preferences.code_lookup`), off by default. The device asks `GET /codes/lookup/{gtin}`; only the GTIN leaves our server (users' IPs, cookies and accounts stay here), with the custom User-Agent OFF requires. Answers are cached in `code_lookups` (found 30 days, not found 7 days, unavailable 5 minutes); limits 10/min server-wide and 3/min per user; an expired found row is served as `stale` when the budget is used up. The result is only a suggestion: nothing is created without the user's tap.

## Alternatives considered

- Lookups straight from the browser – rejected for privacy (users' IPs and cookies).
- Retry loops on 429/5xx – rejected; «unavailable» instead.

## Consequences

The opt-in is not enforced on the server. In-store and «other» codes are never looked up. Attribution «Daten: Open Food Facts (ODbL)» is shown with every suggestion.
