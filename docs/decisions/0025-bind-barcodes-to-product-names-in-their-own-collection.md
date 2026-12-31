# 0025 – Bind barcodes to product names in their own synced collection

- Status: accepted
- Date: 2026-12-13
- Source: `docs/barcode-scanning-plan.md` sections 0, 3.2 and 3.3, commit `8676d6e` ("Barcode scanning phase 1 …"), `AGENTS.md` «Barcode scanning» (Data). Reconstructed on 2026-12-31 from git history and project docs.

## Context

Products are per user and not shared with households; items, products, categories and photos already resolve by name (`sameName`). Product ids are private per user, standard product ids are shared.

## Decision

Codes live in their own collection `productcodes` (server `product_codes`), one row per code with optional shop (`store` tag), pointing to a product NAME (`product_name`), not a product id: the name is the only key that means the same to both household members.

## Alternatives considered

- A: `products.codes` array in the product document – rejected: household members would never find each other's codes, standard products would need own copies just to carry codes, the whole product document would conflict on every code change, and the products schema, replication run and old clients would all be touched.

## Consequences

Renaming an own product or changing an own shop's tag renames/retags its codes on the device and on the server (also for old clients). Deleting a product deletes its own codes only on the device (a server hook could race the device's rename-to-existing).
