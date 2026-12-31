# 0031 – Build rows of hidden views and folded groups only while they are shown

- Status: accepted
- Date: 2026-12-16
- Source: commit `ebff878` ("Fix slow app start: build done items and hidden views only while shown"), `AGENTS.md` «UI patterns» (App start), `AppShellTest`. Reconstructed on 2026-12-31 from git history and project docs.

## Context

Every view of the app shell exists at once, and `x-show` still builds hidden rows. The start got slower with every done item: measured with 3 × 25 open + 50 done items, 2.5 s instead of 1.5 s at 4× CPU throttle.

## Decision

Rows are built only while shown (`x-if`, or the `shown` option of `allLists`/`pantryArea`): done/used up items only when expanded, hidden tabs none.

## Alternatives considered

- `x-show` for everything (simpler markup) – the previous state, replaced for the measured start time.

## Consequences

New views and folded groups must follow the same pattern; `AppShellTest` checks it. Elements that must stay in the document while navigating (e.g. the announcement banner's links) keep `x-show` deliberately.
