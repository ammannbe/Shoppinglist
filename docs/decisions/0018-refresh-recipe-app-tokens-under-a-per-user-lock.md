# 0018 – Refresh recipe app tokens under a per-user lock and reload them first

- Status: accepted
- Date: 2026-12-10
- Source: commits `6a39218` ("Refresh recipe app tokens under a lock and keep the connection when another request refreshed"), `54e43db`, `AGENTS.md` «Week planner (AI) and recipe app» (Recipe app). Reconstructed on 2026-12-31 from git history and project docs.

## Context

Passport (access token 1 h) rotates the refresh token and revokes the old access token on every refresh. A request with an older copy of the tokens (another device, a parallel or a long AI request) refreshed with a used refresh token, which ended the connection: the settings said connected, the planner answered «Verbinde zuerst …».

## Decision

`RecipesClient::refresh()` runs under a per-user cache lock (`recipes-refresh:<id>`) and first reloads the stored tokens, using newer ones when another request refreshed meanwhile. Only a refresh the recipe app refuses with 400/401 ends the connection (tokens dropped, `expired_at` kept, «Erneut verbinden»).

## Consequences

Requests needing the recipe app return its state (`recipe_app`) so the device shows the expiry at once (`54e43db`).
