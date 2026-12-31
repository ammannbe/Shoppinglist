# 0036 – Meter every AI request without content and cap the shared key per user and month

- Status: accepted
- Date: 2026-12-24
- Source: commits `4daee24`, `f73f6f8`, `426df16`, `2947793`, `ad4ed57`, PR #26 (`484a291`, "AI usage metering and per-user monthly budget"), `AGENTS.md` «AI usage and budget (`ai_usages`)». Reconstructed on 2026-12-31 from git history and project docs.

## Context

All users share one global AI key for free; costs per user were unknown.

## Decision

`AiMeter` writes one `ai_usages` row per request: feature, provider, model, key source, status, tokens, audio length, cost in USD micros, price version; never prompts, answers, transcripts, images or audio. `AI_USER_MONTHLY_BUDGET` (USD, because the providers bill in USD) caps requests on the app's key per user and Europe/Zurich month; empty = unlimited, the default, so nothing changes until it is set. Own keys (later) are metered, never capped.

## Consequences

Users deleted later keep their rows with `user_id` null, so totals stay. Unknown prices give `cost_micros` null plus a warning. Rows are pruned after `AI_USAGE_RETENTION_MONTHS` (24). `throttle:ai` (60/h) stays next to the budget.
