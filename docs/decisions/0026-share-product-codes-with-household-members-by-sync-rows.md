# 0026 – Share product codes with household members through sync rows with tombstones

- Status: accepted
- Date: 2026-12-13
- Source: `docs/barcode-scanning-plan.md` «Decisions» (decision 1, Benjamin, 2026-12-13) and sections 3.4 and 5, status line of that plan, commits `8676d6e`, `d1d4fa8`, `AGENTS.md` «Barcode scanning» (Visibility). Reconstructed on 2026-12-31 from git history and project docs.

## Context

Codes reveal what someone buys. Household members share the Vorrat; list members by e-mail share less. Household changes alter the visible set retroactively, which a checkpoint pull cannot express.

## Decision

Visible: own codes plus the codes of the members of the user's households, read only for them; not e-mail list members, not public (decision 1). Visibility is kept in sync rows `product_code_shares` (viewer → owner, soft deleted when the access ends, like `meal_plan_user`), maintained from every household hook. Ended shares deliver only tombstones without content, never later codes.

## Alternatives considered

- Plan 3.4: a replication identifier with a hash of the household members, clearing and fully re-pulling the collection when it changes – replaced in phase 1 by the sync rows (status line of the plan). Reason for the switch: Not recorded.
- Codes of e-mail list members or public codes – rejected (decision 1).

## Consequences

Hard-deleted codes of deleted accounts cannot arrive as deletions, so `/me` `code_owners` lets devices prune foreign codes (`pruneForeignCodes`). The dedupe and its locking were only verified on SQLite; MariaDB gap locks can deadlock parallel pushes (retried).
