# 0014 – Cache announcements in localStorage instead of an RxDB collection

- Status: accepted
- Date: 2026-11-14
- Source: commit `fa5ebf0` ("Add announcements from the AccountManager with bell, banner, Web Push and email"), `AGENTS.md` «Announcements from the AccountManager» (App shell). Reconstructed on 2026-12-31 from git history and project docs.

## Context

Announcements of the AccountManager must be readable offline in the app shell.

## Decision

`GET /announcements` is cached in localStorage (`shoppinglist.announcements`, per e-mail); reads and dismissals are applied locally and queued until online. Not an RxDB collection: the data is read only, small and per user, and a cached endpoint needed no schema or replication changes.

## Alternatives considered

- An RxDB collection – rejected for the reasons above.

## Consequences

The cache is removed with the local data. Images are cached by the service worker (`/announcements/*/image`, CacheFirst).
