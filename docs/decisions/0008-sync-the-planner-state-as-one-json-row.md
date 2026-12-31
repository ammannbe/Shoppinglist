# 0008 – Sync the planner state as one JSON row per user, not as an RxDB collection

- Status: accepted
- Date: 2026-11-06
- Source: commit `1f994dc` ("… sync its state across devices via the server"), commit `789152b` (reason added), `AGENTS.md` «Week planner (AI) and recipe app» (Planner state). Reconstructed on 2026-12-31 from git history and project docs.

## Context

The planner's suggestions and searches should be the same on every device of a user.

## Decision

The state lives in localStorage (`shoppinglist.planner`, cache and offline) plus one JSON row per user on the server (`planner_states`, `GET/PUT /planner/state`, max. 1 MB). Last write wins by the client's time; the server caps times in the future. Only `SYNCED_KEYS` are synced.

## Alternatives considered

- An RxDB collection – not used: "the searches need a connection anyway" (`AGENTS.md`, since `789152b`).

## Consequences

No per-field merge: two devices editing at the same time lose the older write. Only the device's owner syncs it; it is removed with the local data on logout or account switch.
