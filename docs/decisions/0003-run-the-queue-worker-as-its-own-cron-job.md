# 0003 – Run the queue worker as its own cron job on shared hosting

- Status: accepted
- Date: 2026-10-29
- Source: commit `2977915` ("Run the queue worker by its own cron job like RecipeManager"), `AGENTS.md` «Stack», `README.md` «Deployment». Reconstructed on 2026-12-31 from git history and project docs.

## Context

The hosting target is shared hosting with KeyHelp: PHP-FPM and cron, no long running processes, no websockets. Mails (and later announcements and webhooks) are queued.

## Decision

Two cron jobs every minute: `php artisan schedule:run` and `php artisan queue:work --max-time=50`, the same setup as RecipeManager.

## Alternatives considered

- `queue:work` started from the scheduler – removed in `2977915`. Reason beyond aligning with RecipeManager: Not recorded.
- A permanent worker or websockets – not possible on the hosting.

## Consequences

Queued work starts up to a minute late. No realtime push between devices; clients learn about changes by pulling.
