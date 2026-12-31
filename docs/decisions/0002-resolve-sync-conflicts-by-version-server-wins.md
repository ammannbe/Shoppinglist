# 0002 – Resolve sync conflicts by document version; the server state wins

- Status: accepted
- Date: 2026-10-28
- Source: commit `3015a75` ("RxDB HTTP replication (UUIDs, ms timestamps, version based conflicts)"), `AGENTS.md` «Sync architecture». Reconstructed on 2026-12-31 from git history and project docs.

## Context

Several devices and members edit the same lists offline and push later.

## Decision

Every local change increases `version` (RxDB `preSave` hook). The server accepts a push only if `assumedMasterState.version` equals its version and keeps the client's version; otherwise it returns its document and the server state wins. Lists (and later week plans and product codes) are pulled through sync rows, so revoked access arrives as a deleted document.

## Alternatives considered

Not recorded.

## Consequences

A change that loses a conflict is dropped silently on the device. Deleted documents must never be revived (`AGENTS.md` «UI patterns», undo). Any list change has to call `touchForMembers()`, otherwise members never pull it.
