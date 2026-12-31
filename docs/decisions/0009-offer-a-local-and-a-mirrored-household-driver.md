# 0009 – Offer a local and a mirrored household driver; mirrored households are read only

- Status: accepted
- Date: 2026-11-07
- Source: commits `ba4b621` (local households), `fe12e65` (mirror from the AccountManager), `37dd120` (rename `konto` → `account-manager`), PR merge `933f595`, `AGENTS.md` «Households», `config/households.php`. Reconstructed on 2026-12-31 from git history and project docs.

## Context

Lists are shared with families and flatmates. Some installations run with the AccountManager, which manages households for several apps.

## Decision

`HOUSEHOLDS_DRIVER`: `local` (default, managed in this app) or `account-manager` (mirrored from full snapshots of the AccountManager; the local management is read only, `Household::managedLocally()` + `HouseholdPolicy`). Same design as RecipeManager and Chorelist. Access to lists is resolved at runtime and kept in sync rows (`ShoppingList::syncHouseholdAccess()`), so removed members get the list as a deleted document.

## Alternatives considered

Not recorded.

## Consequences

Mirroring needs the OIDC login (members are matched by `oidc_sub`); unknown subjects wait as pending members. Switching from `local` goes through `households:import` and a confirmation in the AccountManager. Every household hook also has to cover week plans and product codes.
