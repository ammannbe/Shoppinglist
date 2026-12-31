# 0024 – Use the next window of ranked offers for each further planner search

- Status: accepted
- Date: 2026-12-13
- Source: commit `6c3cd61` ("… offers paging …"), `docs/planner-redesign-plan.md` section 0 (offers paging), `AGENTS.md` «Offers the planner uses» ("Decided by Benjamin") and «Week planner». Reconstructed on 2026-12-31 from git history and project docs.

## Context

With all offers active (see [0021](0021-replace-the-planner-wizard-by-a-static-page.md)) only a budget of offers fits into one AI request; «Weitere suchen» sent the same top offers every time.

## Decision

`OfferSelection::page(n)` = the n-th window of `PAGE_SIZE` 150 of the ranked offers (highest discount, then cheapest, then name and id; deterministic), the same window for the AI and the recipe app candidates. The synced planner state key `offers_page` advances only on suggestion searches; «Suche löschen» and changes of the Aktionen chip, the wishes or the ideas switch reset it. Past the last page it starts at the top again (`offers_wrapped`, a notice).

## Alternatives considered

- The same top 150 for every search – the previous behaviour, replaced (decided by Benjamin).

## Consequences

`offers_page` is optional (default 0), so cached clients get the best offers as before. With ≤ 150 offers every search uses all of them and no notice shows.
