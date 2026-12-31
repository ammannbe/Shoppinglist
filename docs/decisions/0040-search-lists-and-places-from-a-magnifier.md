# 0040 – Search lists and places from a magnifier next to the «+» instead of a fixed field on top

- Status: accepted
- Date: 2026-12-27
- Source: commits `c7d9fa7` ("Search one list or place from a magnifier next to the plus"), `7e07151` ("Open the search of the overviews from the magnifier and remove the fixed field"), PRs #32 (`dd26226`) and #36 (`9a6e36e`), `AGENTS.md` «UI patterns» (Search of the lists and places, "Benjamin 2026-12-27"). Reconstructed on 2026-12-31 from git history and project docs.

## Context

«Alle Listen» and «Alle Orte» had a fixed search field on top; one list or place had no search.

## Decision

Every list and place view with items shows a magnifier (`.fab-search`) left of the «+»; it opens a search bar docked like the quick add composer, above the keyboard. The fixed field is gone (Benjamin, 2026-12-27).

## Alternatives considered

- A search bar at the top – rejected: the header row is full (switcher, filter, sort, scan, «…»), and a bar at the top would push the rows down. The magnifier next to the «+» was Benjamin's suggestion.

## Consequences

Toasts and the update notice add `--item-search-space` while the bar is open. The Menüplan keeps no fixed search field either.
