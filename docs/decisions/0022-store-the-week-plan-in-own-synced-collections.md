# 0022 – Store the recipe week plan in its own synced collections, shared like lists

- Status: accepted
- Date: 2026-12-12
- Source: `docs/meal-plan-concept.md` sections 2 and 3, `docs/planner-redesign-plan.md` section 10 and decision 7, commits `969e662` ("Add the shared recipe week plan …"), `d1eb215` (access tombstones), `AGENTS.md` «Recipe week plan». Reconstructed on 2026-12-31 from git history and project docs.

## Context

Benjamin decided (2026-12-12) that the weekly menu works like shopping lists: several plans per user, shared by e-mail and with households, offline, usable without the AI. Saved recipes (`planned_recipes`) were server only and personal.

## Decision

New collections `mealplans` and `mealentries` (server `meal_plans`, `meal_plan_user` sync rows, `meal_plan_household`, `meal_entries`) with the proven list access mechanism. Entries carry a recipe snapshot (max. 32 000 bytes), so they work without the recipe app. Entries of a plan whose access ended arrive only as tombstones without content, so former members never get content or later entries.

## Alternatives considered

- Reusing `planned_recipes` – impossible: server only, personal (concept section 3).

## Consequences

Every household hook covers week plans too. `planned_recipes` stays the store for AI ideas and the hand-off to the recipe app; a migration moved saved recipes into the users' first plans (`meal-plans:migrate-planned`).
