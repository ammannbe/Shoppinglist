# 0030 – Stage the built assets and swap them in inside the deploy's maintenance window

- Status: accepted
- Date: 2026-12-13
- Source: commit `d1d4fa8` ("… staged deploy build swap …"), `.forgejo/workflows/deploy.yml` (`swap_build`), `AGENTS.md` «Deployment». Reconstructed on 2026-12-31 from git history and project docs.

## Context

The deploy (same as RecipeManager) built the assets in CI and copied them straight into `public/build` before `git pull` on the server. Old code could render the new build, and a browser could install the new service worker before the new code served the start page; it would then cache a broken shell until the next deploy.

## Decision

CI uploads `public/build` into `public/build.next` and the service worker files into `public/sw.next`. On the server, after `artisan down`, `git pull`, `composer install` and `migrate`, `swap_build` moves the new build in (`mv -T`), keeps the previous build's hashed assets for open tabs and installed service workers, installs the service worker files last, then `optimize` and `artisan up`.

## Alternatives considered

- Copying the assets into the live directory (the RecipeManager way) – replaced for the reasons above.

## Consequences

A failed swap restores the old build; a failure after `git pull` still swaps the new build in before `artisan up`. Leftover staging directories are removed at the start of the next run. This is the one deliberate difference to RecipeManager's workflow.
