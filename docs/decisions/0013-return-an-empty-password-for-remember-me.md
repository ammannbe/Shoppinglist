# 0013 – Return an empty string as password so remember-me works for accounts without password

- Status: accepted
- Date: 2026-11-08
- Source: commit `0880581` ("Keep accounts without password signed in by the remember cookie, remove the diagnostics"), `e2085e3` (temporary diagnostics), `app/Models/User.php` `getAuthPassword()`, `AGENTS.md` «Linked accounts are SSO-only». Reconstructed on 2026-12-31 from git history and project docs.

## Context

Linked users (no password) were signed out whenever the session expired.

## Decision

`User::getAuthPassword()` returns `''` instead of null, because Laravel's `SessionGuard::userFromRecaller()` refuses users whose password is not a string. Same in RecipeManager, Chorelist and AccountManager.

## Consequences

Looks like a hack; removing it signs out every passwordless user at the end of each session. Covered by `RememberLoginTest`.
