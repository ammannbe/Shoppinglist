# 0005 – Ship standard products as public rows; own copies only carry photo and category

- Status: accepted
- Date: 2026-10-30
- Source: commit `ca1a5b5` ("Add standard products and remove own duplicates, keeping own photos of standard products"), `04d9f54`, `AGENTS.md` «Sync architecture» (standard products) and «Product categories». Reconstructed on 2026-12-31 from git history and project docs.

## Context

New users should get product suggestions from the start, but products are per user and items match products by name.

## Decision

Public products without owner from `database/data/standard-products.csv`, synced by `shoppinglist:standard-products` (run by a migration). They are read only. An own product with the name of a standard product only carries the user's photo and/or category; the products view shows the standard product with them. Own duplicates without image and own category are deleted by the command.

## Alternatives considered

Not recorded.

## Consequences

A changed CSV or category needs a new migration that calls the command again. Standard product codes follow the same pattern (see [0029](0029-derive-standard-product-codes-from-the-off-export.md)).
