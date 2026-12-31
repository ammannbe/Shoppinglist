# 0007 – Make the OpenID Connect login optional and match by e-mail only when the provider verified it

- Status: accepted
- Date: 2026-11-01
- Source: commit `e77f697` ("Add an optional OpenID Connect login with account linking"), PR merge `78e4552`, `AGENTS.md` «Optional OpenID Connect login (SSO)», `config/login.php`. Reconstructed on 2026-12-31 from git history and project docs.

## Context

The app runs alone with local accounts, but should also work with the AccountManager's Pocket ID, like RecipeManager and Chorelist.

## Decision

The OIDC login is off by default; any OIDC provider works (Socialite + `kovah/laravel-socialite-oidc`, JWT signature verified, `iss`/`aud`/`azp`/`exp` checked). Users are matched by `users.oidc_sub`, otherwise by e-mail only if the provider marks it as verified: somebody else may have registered or been invited with that address, and linking drops their password, passkeys and sessions.

## Alternatives considered

- Matching by e-mail without the verified flag – rejected for the account takeover above.

## Consequences

Settings live in `config/login.php` and `config/services.php` with the same structure as RecipeManager and Chorelist. Linked accounts became SSO-only later (see [0010](0010-make-linked-accounts-sso-only.md)).
