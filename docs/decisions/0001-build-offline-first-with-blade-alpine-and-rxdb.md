# 0001 – Build the app offline-first with Blade, Alpine.js and RxDB instead of an SPA or Livewire

- Status: accepted
- Date: 2026-10-28
- Source: commit `3015a75` ("Rewrite as offline-first Laravel 13 PWA with RxDB sync"), PR #1 (`166e3c1`), `AGENTS.md` «Stack» and «Sync architecture». Reconstructed on 2026-12-31 from git history and project docs.

## Context

The former Laravel 7 JSON API (2019–2020) was rewritten as one Laravel app that serves the UI and the sync API. Shopping happens in shops with bad reception, so the app has to work without a connection.

## Decision

Blade + Alpine.js + Tailwind (Vite) for the UI; the UI reads and writes only the local RxDB database (Dexie/IndexedDB), and replication runs in the background over HTTP (`GET /sync/{collection}/pull`, `POST /sync/{collection}/push`). IDs are client-generated UUIDs, timestamps have millisecond precision.

## Alternatives considered

- An SPA framework – not used. Reason: Not recorded.
- Livewire – rejected: it needs the server for every interaction, the app "must work offline" (`AGENTS.md` «Stack»).

## Consequences

Every synced field must exist in the RxDB schema, the server resource and the push validation (`AGENTS.md` «Rules»). Data that needs a connection anyway may live outside RxDB (see [0008](0008-sync-the-planner-state-as-one-json-row.md), [0014](0014-cache-announcements-outside-rxdb.md)).
