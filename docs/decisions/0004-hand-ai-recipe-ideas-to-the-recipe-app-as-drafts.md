# 0004 – Hand AI recipe ideas to the recipe app as import drafts instead of saving them

- Status: accepted
- Date: 2026-10-29
- Source: commit `c2f6ad9` ("Hand AI recipe ideas to the recipe app as import drafts instead of saving them"), `1178f98`, `7e9944b`, `AGENTS.md` «Week planner (AI) and recipe app» (AI ideas). Reconstructed on 2026-12-31 from git history and project docs.

## Context

The week planner suggests AI recipe ideas; the recipe app (RecipeManager) has its own foods, units, categories, cookbooks and visibility.

## Decision

AI ideas are never written into the recipe app directly. "Import into …" posts them as a draft (`POST /api/recipe-drafts`) and opens the recipe app's import wizard in a new tab, where the user matches foods, units and the category and picks cookbook and visibility; unknown values can be omitted or requested there. The idea is saved here first (`planned_recipes`, `draft_url`, `draft_id`) so the import link is kept (`7e9944b`).

## Alternatives considered

- Saving ideas straight into the recipe app – replaced by `c2f6ad9`. Reason: Not recorded.

## Consequences

`App\Recipes\RecipeDrafts` polls pending drafts (max. every 20 s per user) and turns an imported idea into an own recipe with the same row id, so item links stay.
