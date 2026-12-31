# 0015 – Withdraw announcements instead of deleting them, and send each one once

- Status: accepted
- Date: 2026-11-15
- Source: commit `a2f8b1c` ("Hide withdrawn announcements instead of deleting them"), `fa5ebf0`, `AGENTS.md` «Announcements from the AccountManager». Reconstructed on 2026-12-31 from git history and project docs.

## Context

Announcements deleted in the AccountManager, or missing in a full sync, must disappear from the app; push and e-mail must never go out twice.

## Decision

Such copies get `withdrawn_at` and are hidden, never deleted; reads and deliveries stay. One that comes back is shown again but never sent again. Every channel is claimed once per announcement (`{channel}_dispatched_at`) and every user once per channel (`announcement_deliveries`) before sending: at most once. Same behaviour as RecipeManager and Chorelist.

## Alternatives considered

- Deleting the local copy – replaced by `a2f8b1c`: a returning announcement would have been sent again.

## Consequences

The table only grows; a failed send is not retried for that user. Announcements older than `send_max_age_days` when first seen are shown but not sent.
