# 0023 – Derive the id of a user's first week plan by HMAC as UUID v8

- Status: accepted
- Date: 2026-12-12
- Source: commit `d1eb215` ("Fix planner redesign review findings: … HMAC first plan id …"), `AGENTS.md` «Recipe week plan» (First plan). Reconstructed on 2026-12-31 from git history and project docs.

## Context

The first plan «Menüplan» is created on the device on first use (also offline) and by the server migration; both must end up as the same document instead of two plans.

## Decision

The first plan id is HMAC-SHA256 of the user id with `APP_KEY`, formatted as UUID v8 (`MealPlan::firstIdFor`), exposed as `/me` `meal_plans.first_id`. Devices use UUID v7 for every other plan, so a pushed new plan with a v8 id that is not the user's own first id is refused as a tombstone conflict.

## Alternatives considered

- UUID v5 ids (the first version, local data only) – replaced in the review fixes of `d1eb215`; `AGENTS.md` describes the HMAC id as "not guessable". Plans with the former v5 ids stay ordinary plans.

## Consequences

`/me` `meal_plans.first_id` is null once that plan was deleted. Local plans of the former v5 ids exist only on devices.
