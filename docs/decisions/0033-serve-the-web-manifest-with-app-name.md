# 0033 – Serve the web app manifest from the config so the installed app uses APP_NAME

- Status: accepted
- Date: 2026-12-24
- Source: commits `be786af` ("Serve the web app manifest and the home screen title with APP_NAME and an optional APP_SHORT_NAME instead of the static name"), `6d67db2`, PR #22 (`b750f38`), `AGENTS.md` «PWA». Reconstructed on 2026-12-31 from git history and project docs.

## Context

Everything else used `APP_NAME`, but the installed app showed the static name of `public/site.webmanifest`, and a static file cannot read the environment.

## Decision

`GET /manifest.webmanifest` (`WebManifestController`) takes the generated `site.webmanifest` as base and sets `name`/`short_name` from the config (`APP_NAME`, optional `APP_SHORT_NAME`, no truncation). It is outside the web middleware and cached publicly for 1 h with an ETag. The manifest `id` stays "/".

## Alternatives considered

- The static manifest – replaced for the reason above.

## Consequences

Because `id` stays "/", apps installed with the old manifest stay the same app and get the new name on the browser's next manifest check. `npm run favicon` rewrites the favicon partial; restore the manifest link and the `apple-mobile-web-app-title` lines afterwards (`WebManifestTest` fails otherwise).
