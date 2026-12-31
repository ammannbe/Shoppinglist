# 0010 – Make accounts linked to the OIDC login SSO-only

- Status: accepted
- Date: 2026-11-07
- Source: commit `f2b6054` ("Make accounts linked to the OIDC login SSO-only", port of Chorelist `229ada9` of the RecipeManager rules), migration `2026_11_10_090000_remove_local_login_from_linked_accounts`, `AGENTS.md` «Linked accounts are SSO-only». Reconstructed on 2026-12-31 from git history and project docs.

## Context

After linking, an account could still log in with a leftover password or passkey, bypassing the provider (and its group checks or a suspension).

## Decision

A linked account (`oidc_sub` set) logs in through the provider only. Linking drops the password and passkeys, rotates the remember token, deletes reset tokens and ends other sessions. Password login, passkey login and password reset refuse linked accounts with "This account is connected to :provider. Sign in with :provider." All rules live in `App\Auth\OidcAccount`, same implementation as RecipeManager and Chorelist.

## Alternatives considered

- Keeping the local login next to the OIDC login – rejected by this commit; the three apps behave the same.

## Consequences

The refusal message tells whether an existing address is linked; accepted, because registration and the reset page already reveal that an account exists. Emergency addresses (`AUTH_LOCAL_EMERGENCY_EMAILS`) must stay unlinked; `users:unlink-oidc` is the way back.
