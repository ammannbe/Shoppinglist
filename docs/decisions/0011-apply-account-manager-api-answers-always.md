# 0011 – Apply AccountManager API answers always; webhooks only when their version is newer

- Status: accepted
- Date: 2026-11-07
- Source: commit `39e9e8b` ("Always apply AccountManager API answers, keep the version check for webhooks only"), `AGENTS.md` «Households from the AccountManager» and «Entitlements from the AccountManager». Reconstructed on 2026-12-31 from git history and project docs.

## Context

Households and entitlements arrive as versioned snapshots, both by webhook and by API calls (sign-in sync, daily sync, lookups).

## Decision

Webhooks apply only `version > stored version`. API answers are "the current truth" and always replace the stored state, also with a lower version.

## Alternatives considered

- The version check for every source (the first version of `fe12e65`/`9e1e8c6`) – dropped: after the AccountManager restored a backup its versions are lower and the app would never catch up.

## Consequences

Out-of-order webhooks cannot roll the state back; a sync call can. The daily `households:sync` / `entitlements:sync` repair anything a lost webhook left behind.
