# 0029 – Derive standard product codes once from the Open Food Facts export into a pull-only collection

- Status: accepted
- Date: 2026-12-13
- Source: `docs/barcode-scanning-plan.md` «Decisions» (decision 4) and section 3.9 (superseded text kept), «Phase 6 notes», `docs/standard-product-codes-report.md`, `scripts/README.md`, `database/data/README.md`, commits `107020c`, `d1d4fa8`. Reconstructed on 2026-12-31 from git history and project docs.

## Context

Plan v1 had no central code database (generic names vs. brand-specific GTINs, mapping is guesswork). Benjamin wanted the standard products to have codes from the start (decision 4).

## Decision

`scripts/standard-product-codes.py` builds `database/data/standard-product-codes.csv` offline from the OFF CSV export (Swiss subset, mapped by reviewed category tags and German names, top 5 per standard product by Swiss popularity; 1 237 codes for 274 standard products, estimated precision 93–96 %). `shoppinglist:standard-codes` loads it (data migration). Synced as the separate public, pull-only collection `standardcodes`, not mixed into `productcodes`.

## Alternatives considered

- Per-product API calls – rejected (rate limits). JSONL and Parquet exports – over the 4 GB limit.
- Mixing them into `productcodes` – rejected: its dedupe, limits, tombstones and pruning stay untouched.

## Consequences

The CSV is ODbL (keep the `source` column, attribution, share-alike); the code stays AGPL. A changed CSV needs a new migration. Own and household codes always beat standard codes.
