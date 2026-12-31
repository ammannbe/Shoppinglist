# 0021 – Replace the planner wizard by one static page and resolve offers on the server

- Status: accepted
- Date: 2026-12-12
- Source: `docs/planner-redesign-plan.md` sections 1 (decisions of Benjamin, 2026-12-12), 3 and 9, commits `45f246e`, `f3f9f1e` ("Resolve planner offers on the server and manage them in the settings"), `789152b` ("Replace the planner wizard with a static planner page and a plan sheet …"), `AGENTS.md` «Week planner (AI) and recipe app». Reconstructed on 2026-12-31 from git history and project docs.

## Context

The planner was a gated 4-step wizard (`#/planner/offers → pantry → recipes → list`, `1f994dc`) where offers were ticked one by one and an AI step built the list.

## Decision

One page `#/planner`, no steps, no gating. All imported offers are active by default (minus shops switched off and excluded offers, managed in the settings «Aktionen für den Planer»); the server resolves them (`OfferSelection`), the client sends none. The Vorrat is the pantry source. Choosing a recipe opens the plan sheet («Einplanen»): ingredients onto a list and/or an entry in the week plan. A regional shop without a chosen region gives only its national offers (default of open point 4).

## Alternatives considered

- Keeping the wizard steps – rejected by decisions 1–5.
- Building the list with the AI – replaced by the recipe's own ingredient names (open point 2: faster, names less polished).

## Consequences

`POST /planner/list`, `POST /planned-recipes` and `/used` stay for cached old clients until a compatibility period ends; requests that still send `offers` are used as before.
