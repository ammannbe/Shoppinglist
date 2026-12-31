# 0019 – Scale own recipes from a servings base the user confirms

- Status: accepted
- Date: 2026-12-10
- Source: commits `ee6a182` ("Scale own recipes from the servings base the user confirmed instead of the recipe app's servings"), `9c8c44f`, `1db8034`, `AGENTS.md` «Week planner (AI) and recipe app» (Servings of own recipes). Reconstructed on 2026-12-31 from git history and project docs.

## Context

Many recipe app recipes have wrong servings (1 for a soup of 500 g, none, 100, «Blech» = 1), and the recipe app scales linearly by them, so shopping amounts came out wrong.

## Decision

The user confirms the base (`<x-servings-check>`, saved as `base_servings` + `servings_checked`); factor = wanted ÷ base. The app warns when the recipe app's servings are missing, ≤ 1 or ≥ 20 (with exceptions by serving type). Batch units (Blech, Form, Laib …) step in whole units. Recipes without `base_servings` (old clients, older saved recipes) keep the old scaling.

## Alternatives considered

- Trusting the recipe app's servings – the previous behaviour, replaced.

## Consequences

The app cannot correct the recipe itself (it knows no edit URL); it links the recipe page. Yields were added later as their own kind (`28fee37`, `7c736de`: multiples of the recipe, never scaled by persons).
