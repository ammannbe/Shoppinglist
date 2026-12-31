# 0006 – Move items between lists as a copy plus deleting the original

- Status: accepted
- Date: 2026-10-30
- Source: commit `9a4705a` ("… moving items between lists …"), `69267d5` (undo of moving), `AGENTS.md` «UI patterns» (Suggestions bullet, `moveItem`). Reconstructed on 2026-12-31 from git history and project docs.

## Context

Users move an item to another list. Looks like a plain update of `shopping_list_id` would do.

## Decision

`moveItem` inserts a copy with a new id into the target list and deletes the original, "because the server keeps an item in its list" (`AGENTS.md`). Undo removes the copy (`undo.schedule(..., restore)`).

## Alternatives considered

- Changing the list of the item – not possible: the server never moves an item to another list.

## Consequences

Members of the old list get a deletion, members of the new list a new item. Moving ticked-off items into the pantry uses the same insert-plus-delete approach (see [0034](0034-move-ticked-off-items-into-the-pantry.md)).
