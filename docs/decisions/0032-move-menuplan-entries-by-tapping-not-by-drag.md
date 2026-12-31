# 0032 – Move Menüplan entries by tapping a target, no drag and drop between days, no 7-day grid

- Status: accepted
- Date: 2026-12-23
- Source: commit `d2a34b6` ("Plan several dishes per meal in the Menüplan and move or reorder them by tapping"), PR #16 (`129d417`), commit `6c3cd61` (7-day grid note), `AGENTS.md` «Recipe week plan» (Menüplan tab). Reconstructed on 2026-12-31 from git history and project docs.

## Context

Several dishes per meal can be planned, and entries must move between days, meals and «Vorgemerkt» on phones.

## Decision

«Verschieben» (or «Einplanen …» of a bookmarked row) turns every other meal of the shown week into a «Hierhin» target; a tap moves the entry to the end of that meal with an undo toast. Order within a meal: ↑/↓ in the dialog, drag only within «Vorgemerkt». The week is one column of day cards.

## Alternatives considered

- Drag and drop between days – rejected: it would fight the scrolling on touch.
- A 7-column week grid on wide screens – not done: the app column is `max-w-xl` for header and pages, a 7-column week would need a wider layout and conflicts with folding the past days.

## Consequences

No data change was needed (no unique slot on the server, `position` is synced). Moving works offline and on touch.
