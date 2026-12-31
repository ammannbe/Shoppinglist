# 0034 – Move ticked-off items into the pantry instead of copying them

- Status: accepted
- Date: 2026-12-24
- Source: commits `6a80563` (offer storing from the undo toast, PR #23), `221e86c` ("Move ticked-off items into the pantry and off the shopping list with one undo"), `6be739e`, PR #24 (`28beed5`), `AGENTS.md` «Pantry lists (Vorrat)» («Erledigt» hint; "Benjamin 2026-12-24"). Reconstructed on 2026-12-31 from git history and project docs.

## Context

The «Erledigt» toast first offered «In den Vorrat», which stored the bought items in the pantry and left them on the shopping list (`6a80563`).

## Decision

«In den Vorrat» moves the group (Benjamin, 2026-12-24: stored there and removed from the shopping list): amounts are added to an open pantry item of the name, a used up one is reopened, otherwise a new item; the list items are deleted the usual undoable way (tombstones, synced to every member). One toast «Rückgängig» restores both sides.

## Alternatives considered

- Copying into the pantry and keeping the list items (`6a80563`) – replaced the same day.

## Consequences

The removal is a normal deletion: against a newer server version it conflicts and the server's item stays (`HouseholdTest::test_items_moved_into_the_pantry_by_a_member_leave_the_list_on_every_device`). No setting; works offline.
