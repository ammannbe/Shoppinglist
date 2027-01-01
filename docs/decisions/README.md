# Decision log

One file per decision: `NNNN-short-kebab-title.md` (4 digits, never reused, never renumbered).
AGENTS.md says **what applies**; this folder says **why** and what was rejected.

## When to write one

- A non-obvious choice between real alternatives (architecture, library, data model, process, security trade-off).
- Something a future reader would "fix" because it looks wrong, but is deliberate.
- Reversing or narrowing an earlier decision (new file; mark the old one `superseded by NNNN`).

Not for: gotchas without a choice, how-to steps (→ AGENTS.md / docs), task status.

## Rules

- Append-only: never rewrite history. Change `Status` and add a short note instead.
- Keep it short (about 10–30 lines). Facts only; write "Not recorded." instead of guessing a rationale.
- Sources must be reachable from the repo for every colleague: commits, PR/issue numbers, files in this repo. Never cite local files, personal notes or paths outside the repo. If a decision was made in conversation, name who and when (e.g. "Decided by Benjamin, 2026-12-30"). Reconstructed entries say so under `Source`.
- AGENTS.md keeps the one-line rule and links the decision (`see decisions/NNNN`).
- Before changing deliberate behaviour: read the index below, open the matching file.

## Template

See `0000-template.md`.

## Index

| ID | Title | Status | Date |
|----|-------|--------|------|
| 0001 | [Build the app offline-first with Blade, Alpine.js and RxDB instead of an SPA or Livewire](0001-build-offline-first-with-blade-alpine-and-rxdb.md) | accepted | 2026-10-28 |
| 0002 | [Resolve sync conflicts by document version; the server state wins](0002-resolve-sync-conflicts-by-version-server-wins.md) | accepted | 2026-10-28 |
| 0003 | [Run the queue worker as its own cron job on shared hosting](0003-run-the-queue-worker-as-its-own-cron-job.md) | accepted | 2026-10-29 |
| 0004 | [Hand AI recipe ideas to the recipe app as import drafts instead of saving them](0004-hand-ai-recipe-ideas-to-the-recipe-app-as-drafts.md) | accepted | 2026-10-29 |
| 0005 | [Ship standard products as public rows; own copies only carry photo and category](0005-overlay-own-copies-on-public-standard-products.md) | accepted | 2026-10-30 |
| 0006 | [Move items between lists as a copy plus deleting the original](0006-move-items-between-lists-as-copy-plus-delete.md) | accepted | 2026-10-30 |
| 0007 | [Make the OpenID Connect login optional and match by e-mail only when the provider verified it](0007-make-the-oidc-login-optional-and-match-verified-emails-only.md) | accepted | 2026-11-01 |
| 0008 | [Sync the planner state as one JSON row per user, not as an RxDB collection](0008-sync-the-planner-state-as-one-json-row.md) | accepted | 2026-11-06 |
| 0009 | [Offer a local and a mirrored household driver; mirrored households are read only](0009-offer-a-local-and-a-mirrored-household-driver.md) | accepted | 2026-11-07 |
| 0010 | [Make accounts linked to the OIDC login SSO-only](0010-make-linked-accounts-sso-only.md) | accepted | 2026-11-07 |
| 0011 | [Apply AccountManager API answers always; webhooks only when their version is newer](0011-apply-account-manager-api-answers-always.md) | accepted | 2026-11-07 |
| 0012 | [Manage the account at the bottom of the settings; no account page, the name is not editable](0012-manage-the-account-in-the-settings.md) | accepted | 2026-11-07 |
| 0013 | [Return an empty string as password so remember-me works for accounts without password](0013-return-an-empty-password-for-remember-me.md) | accepted | 2026-11-08 |
| 0014 | [Cache announcements in localStorage instead of an RxDB collection](0014-cache-announcements-outside-rxdb.md) | accepted | 2026-11-14 |
| 0015 | [Withdraw announcements instead of deleting them, and send each one once](0015-withdraw-announcements-instead-of-deleting-them.md) | accepted | 2026-11-15 |
| 0016 | [Import shop offers only within robots.txt and with an honest user agent; leave Migros out](0016-import-shop-offers-only-within-robots-txt.md) | accepted | 2026-12-09 |
| 0017 | [Read the Coop flyer from its PDF text layer in pure PHP and let the AI extract the offers](0017-read-the-coop-flyer-from-the-pdf-text-layer.md) | accepted | 2026-12-09 |
| 0018 | [Refresh recipe app tokens under a per-user lock and reload them first](0018-refresh-recipe-app-tokens-under-a-per-user-lock.md) | accepted | 2026-12-10 |
| 0019 | [Scale own recipes from a servings base the user confirms](0019-scale-own-recipes-from-a-confirmed-servings-base.md) | accepted | 2026-12-10 |
| 0020 | [Separate the Vorrat area but keep pantries stored as lists of kind `pantry`](0020-separate-the-vorrat-but-keep-pantries-as-lists.md) | accepted | 2026-12-12 |
| 0021 | [Replace the planner wizard by one static page and resolve offers on the server](0021-replace-the-planner-wizard-by-a-static-page.md) | accepted | 2026-12-12 |
| 0022 | [Store the recipe week plan in its own synced collections, shared like lists](0022-store-the-week-plan-in-own-synced-collections.md) | accepted | 2026-12-12 |
| 0023 | [Derive the id of a user's first week plan by HMAC as UUID v8](0023-derive-the-first-week-plan-id-by-hmac.md) | accepted | 2026-12-12 |
| 0024 | [Use the next window of ranked offers for each further planner search](0024-use-the-next-offers-window-for-each-further-search.md) | accepted | 2026-12-13 |
| 0025 | [Bind barcodes to product names in their own synced collection](0025-bind-barcodes-to-product-names-in-their-own-collection.md) | accepted | 2026-12-13 |
| 0026 | [Share product codes with household members through sync rows with tombstones](0026-share-product-codes-with-household-members-by-sync-rows.md) | accepted | 2026-12-13 |
| 0027 | [Scan with the native BarcodeDetector or the self-hosted, pinned ZXing ponyfill](0027-scan-with-native-detector-or-a-self-hosted-zxing-ponyfill.md) | accepted | 2026-12-13 |
| 0028 | [Look up unknown codes at Open Food Facts only opt-in, through our server, cached and rate-limited](0028-look-up-unknown-codes-at-off-opt-in-through-the-server.md) | accepted | 2026-12-13 |
| 0029 | [Derive standard product codes once from the Open Food Facts export into a pull-only collection](0029-derive-standard-product-codes-from-the-off-export.md) | accepted | 2026-12-13 |
| 0030 | [Stage the built assets and swap them in inside the deploy's maintenance window](0030-swap-the-deploy-build-inside-the-maintenance-window.md) | accepted | 2026-12-13 |
| 0031 | [Build rows of hidden views and folded groups only while they are shown](0031-build-hidden-rows-only-while-they-are-shown.md) | accepted | 2026-12-16 |
| 0032 | [Move Menüplan entries by tapping a target, no drag and drop between days, no 7-day grid](0032-move-menuplan-entries-by-tapping-not-by-drag.md) | accepted | 2026-12-23 |
| 0033 | [Serve the web app manifest from the config so the installed app uses APP_NAME](0033-serve-the-web-manifest-with-app-name.md) | accepted | 2026-12-24 |
| 0034 | [Move ticked-off items into the pantry instead of copying them](0034-move-ticked-off-items-into-the-pantry.md) | accepted | 2026-12-24 |
| 0035 | [Route every AI request through one gateway with an allowlist of providers and regions](0035-route-ai-requests-through-one-gateway.md) | accepted | 2026-12-24 |
| 0036 | [Meter every AI request without content and cap the shared key per user and month](0036-meter-ai-usage-without-content-and-cap-per-user.md) | accepted | 2026-12-24 |
| 0037 | [Transcribe voice input clip by clip and write nothing before «Übernehmen»](0037-transcribe-voice-clip-by-clip-and-apply-on-confirm.md) | accepted | 2026-12-24 |
| 0038 | [Keep the transcription defaults after comparing the providers](0038-keep-voxtral-mini-transcribe-3-0-as-default.md) | accepted | 2026-12-25 |
| 0039 | [Constrain the AI's voice operations by mode and drop refs to other products](0039-constrain-voice-operations-by-mode.md) | accepted | 2026-12-27 |
| 0040 | [Search lists and places from a magnifier next to the «+» instead of a fixed field on top](0040-search-lists-and-places-from-a-magnifier.md) | accepted | 2026-12-27 |
| 0041 | [Record voice by tap only; no hold-to-talk mode](0041-record-voice-by-tap-only.md) | accepted | 2026-12-27 |
| 0042 | [Show the SSO profile picture by its URL only; keep only https URLs on the issuer](0042-show-the-sso-profile-picture-by-url-only.md) | accepted | 2027-01-01 |
