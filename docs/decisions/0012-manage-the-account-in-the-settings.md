# 0012 – Manage the account at the bottom of the settings; no account page, the name is not editable

- Status: accepted
- Date: 2026-11-07
- Source: commit `5b7883c` ("Move account management into the settings"), PR merge `fb6946b`, `AGENTS.md` «Manage account in the settings». Reconstructed on 2026-12-31 from git history and project docs.

## Context

There was a server-rendered `/account` page (`36ad551`); the rest of the app is the cached app shell, like Chorelist.

## Decision

"Manage account" is a section at the bottom of the settings (same files as Chorelist): log out, link/unlink the OIDC login in dialogs, the AccountManager profile for linked accounts, e-mail/password and passkeys for local accounts, deleting the account. Endpoints answer JSON; `/account` redirects to `/#/settings`. The name is not editable: it is never shown to others in this app (members and households show addresses), and linked accounts take the provider's name on every login.

## Alternatives considered

- The separate account page – replaced by this commit.

## Consequences

Every action needs a connection; the section is disabled offline. Changing the e-mail needs the current password because the address receives the reset links.
