# 0020 – Separate the Vorrat area but keep pantries stored as lists of kind `pantry`

- Status: accepted
- Date: 2026-12-12
- Source: commit `bb74f6e` (pantry lists, 2026-11-08), commit `9458219` ("Add the Vorrat area with places …"), `docs/meal-plan-concept.md` sections 2 (decision 10) and 8, `AGENTS.md` «Pantry lists (Vorrat)». Reconstructed on 2026-12-31 from git history and project docs.

## Context

Pantries were shopping lists with `kind = pantry` shown in the lists overview, with ~80 `inPantry` special cases in `app.js` and `planner.js`. Benjamin wanted the pantry cleanly separated from the shopping lists (concept decision 10, 2026-12-12).

## Decision

Option A: an own area (tab «Vorrat», `#/pantry`, `pantryArea` component, every pantry list is a place «Ort») and own code, storage unchanged. The lists tab shows shopping lists only; the planner reads the open items of all places.

## Alternatives considered

- Option B: new tables/collections (`pantries`, `pantry_items`, scope per household) – cleanest model, but duplicates the item machinery (images, undo, sort, categories, edit dialog, sync) and needs a data migration including pantries shared by e-mail; about two to three times the work for little visible gain. Can follow later on top of A.

## Consequences

Sharing, sync, conflicts, undo, photos and sorting work unchanged for places; `kind` stays an internal storage detail the owner can change in the rename dialog.
