# Shoppinglist: barcode/QR scanning, plan

Status: v2 (2026-12-13), **Phase 1 implemented** (2026-12-13, branch `feature/barcode-scanning`, see `AGENTS.md` «Barcode scanning»; deviations listed there: household visibility by sync rows with tombstones instead of a replication identifier reset, «Codes ohne Produkt» in `#/products`, `/me` `code_owners`); **Phase 2 implemented** (2026-12-13, same branch: camera scanner, single shot; `barcode-detector` 3.2.6 and `playwright-core` 1.66.0 pinned; deviations: the e2e check uses a canvas `captureStream()` fake camera instead of a y4m clip, the scan button is a viewfinder glyph `<x-scan-icon>`, the beep is the only scanner setting so far (`preferences.scan_sound`, vibration follows the device), the frame is 80 % × 55 % instead of 70 % × 35 % (QR codes fit); device checks on real phones still open); **Phase 3 implemented** (2026-12-13, same branch: Vorrat flows «Einlagern» / «Aufbrauchen» / «Aufbrauchen + Nachkaufen» with continuous scanning, «Neues Produkt», result rows with undo, keyboard-wedge scans in the Vorrat; deviations listed in `AGENTS.md` «Barcode scanning» and in section 4.4 below); **Phase 4 implemented** (2026-12-13, same
branch: shopping scan «Einkauf» with counters, «nicht auf der Liste», «Produkt zuordnen», «Mit offenem Eintrag
verbinden», the current shop chip and the ambiguity dialog «Welches Produkt?», also used by the Vorrat scan and
keyboard-wedge scans; decisions and deviations in sections 4.5 and 4.6 below); **Phase 5 implemented** (2026-12-13,
same branch: Inventur with a device session, «Gefunden / Neu / Fehlt», «Aufgebraucht» vs. «Aufgebraucht + Nachkaufen»
per item and in bulk (decision 6), one undo for the whole apply, «Kamera aus» for keyboard-wedge scanners; decisions and
deviations in section 4.7 below); **Phase 6 implemented** (2026-12-13, same branch: Open Food Facts lookup of unknown
codes (opt-in, through our server, cached), public standard product codes derived once from the Open Food Facts export
(1 237 codes for 274 standard products after removing 3 doubtful rows, estimated precision 93–96 %, `docs/standard-product-codes-report.md`), the
shop of in-store codes asked in the Vorrat/Inventur «Neues Produkt»; `prefix7` for weighed goods NOT done (TODO,
section 3.6); details and deviations in section 3.9 (superseded), 3.10 and «Phase 6 notes» below). Benjamin decided
questions 1–5 (see «Decisions» below); the Open Food Facts mapping details were decided with the data (section 3.9).
Request (Benjamin):
«Die App mit einem Barcode/QR-Code Scan ergänzen. Produkte erhalten 1..n Codes, diese können dann abgescannt werden
(bspw. für neue Produkte in den Vorrat, Inventur, beim Einkauf etc. pp.). Ggf. müsste das noch mit dem Laden gekoppelt
werden, falls die Codes sich überschneiden könnten.»

Code facts below come from `AGENTS.md` (sync architecture, products/shops, Vorrat, households) and
`resources/js/db/schemas.js`, `resources/js/db/index.js`, `app/Sync/CatalogResource.php`, `ProductResource.php`,
`ItemResource.php`, `app/Models/Product.php`, the products/catalog code in `resources/js/app.js`, `vite.config.js`
(read 2026-12-13). External facts are listed with what was verified in section 2.8.

## Decisions (Benjamin, 2026-12-13)

1. **Visibility:** codes of the user plus those of the household members (as recommended in section 8, question 1).
2. **Packages:** OK to add `barcode-detector` (runtime) and Playwright (dev dependency, fake-camera tests) when the camera phase is implemented, not before.
3. **Shops:** codes apply everywhere; shop-internal codes (EAN starting with «2») are bound to the current shop (as recommended).
4. **Open Food Facts (wanted):** an unknown code is looked up (via our server, only the code is sent), the result is cached and the code is assigned to a product; the next scan resolves it from the local database. In addition the barcodes of the standard products are read from Open Food Facts once and stored, so everybody has codes from the start. Open points for this (to be decided with the data in hand):
   - Standard products are generic names («Milch»), barcodes are brand-specific: many EANs per standard product. Map by Open Food Facts category/taxonomy tags, restricted to products sold in Switzerland (`countries_tags`), ranked by popularity (`unique_scans_n`), keep the top N per standard product.
   - Use the Open Food Facts data dump (daily export) for a one-time/rare import command (`products:import-codes --dry-run`), not per-product API calls (rate limits).
   - Do not sync the whole dataset to every device: ship a curated subset as public codes (like public products) and resolve the rest online on a scan miss.
   - Licence: ODbL (attribution and share-alike for the derived database): add attribution in the app and keep the imported dataset marked as OFF-derived.
   - **Done in phase 6** (2026-12-13), see section 3.9: the CSV export (1.57 GB) instead of the API; mapped by OFF category tags (reviewed list per standard product) and, without one, by German product names, top 5 per standard product by Swiss popularity; a separate public collection `standardcodes` (not part of `productcodes`); the import command is `shoppinglist:standard-codes` (not `products:import-codes`); the online lookup on a miss is the opt-in of section 3.10.
5. **Scan behaviour:** as in section 8, question 5 (shopping: unlisted product only added on tap; Inventur: missing items marked used up with undo; Vorrat: «+1» silent for piece units, ask for weight/volume).
6. **Scan mode «aufgebraucht» vs. «nachkaufen» (Vorrat, Inventur):** the user must be able to choose what a scan or an inventory result does to an item that is gone: **«Aufgebraucht»** (only mark it used up) or **«Nachkaufen»** (mark it used up AND put it on a shopping list, like the existing «Nachkaufen» action; the list is the last restock list, otherwise ask, never created silently). Design: a mode switch at the top of the scan dialog (Einlagern | Aufbrauchen | Aufbrauchen + Nachkaufen, remembered on the device), and in the Inventur result a per-item and bulk choice for missing items (default «Aufgebraucht», one tap «Alle nachkaufen»). The same choice (a small «Nachkaufen?» offer with undo) is the candidate for ticking an item as used up by hand (planned separately, not part of this plan's phases).
Phase 6 therefore becomes «shop coupling + Open Food Facts cache + standard codes import» (L).

## 0. Summary

- A code belongs to a **product name** (the key items and products already share), not to a product id: products are
  per user and not shared with households, items match products by name only. Codes live in their own synced
  collection `productcodes` (server `product_codes`), visible to the owner and the members of the owner's households,
  optionally bound to a shop.
- Scanner: native `BarcodeDetector` where it really works (Chrome on Android, macOS, ChromeOS), otherwise the
  `barcode-detector` ponyfill (ZXing-C++ as WebAssembly, self-hosted and precached, so it works offline). Fallbacks:
  typing the code and USB/Bluetooth scanners that type like a keyboard.
- Phase 1 ships without a camera (codes on products, typing, keyboard scanners); camera, Vorrat, shopping, Inventur and
  shop coupling follow as independent phases.

## 1. Goal, use cases, non-goals

### 1.1 Goal

Products get 1..n codes. Scanning a code finds the product and does the right thing for the place the user is in
(Vorrat, shopping list, Inventur, products page), offline, on phones, fast enough to scan a bag of groceries in a row.

### 1.2 Use cases (ranked)

1. **Into the Vorrat** («Einlagern»): unpacking the groceries, scan each package. Known code → the place's item of that
   name gets +1 (or a used up one is opened again); unknown code → «Neues Produkt» dialog (name, category, place,
   amount), the code is remembered. The counterpart **«Aufbrauchen»** (scan the empty package before throwing it away →
   −1 / used up, optionally «Nachkaufen») uses the same dialog with a switch; it is the cheapest way to keep the Vorrat
   true, so it ships with 1.
2. **Assign a code to an existing product**: products page or the item edit dialog, «Code hinzufügen» by scan or typing.
   This is also how the first codes get in (nothing works before codes exist, see 3.8).
3. **Shopping**: in a list, scan what goes into the cart → the open item of that name is ticked (with amounts: 1/2,
   2/2). Not on the list → «Hinzufügen (erledigt)» or ignore. Ambiguous → small picker.
4. **Find a product by code**: scan in the search of `#/products` (and of the Vorrat search) → filters to it.
5. **Inventur**: scan everything in a place (or all places); the result shows «Gefunden», «Fehlt» (open in the app, not
   scanned) and «Neu» (scanned, not in the place); applying marks missing ones used up, adds new ones, sets counts.
6. **QR codes** (see 1.4): GS1 Digital Link QR codes on packages (contain the GTIN) are treated like EAN codes. Own QR
   stickers for places («Kühlschrank» → opens the place or starts «Einlagern» there) are a later idea, not planned.

### 1.3 Non-goals

- No price tracking, no receipt scanning, no nutrition data, no product photos from external databases.
- ~~No central, curated code database shipped with the app (section 3.9)~~ superseded by decision 4 (phase 6: public
  standard product codes derived from Open Food Facts, section 3.9); no sharing of the users' codes beyond households.
- No automatic network lookup: Open Food Facts only on explicit opt-in (section 3.10), and never needed for the flows.
- No scanning of payment, loyalty (Cumulus, Supercard) or coupon codes; no self-checkout integration.
- No generating/printing codes (place stickers) in the phases below.
- No native app wrapper; everything stays a PWA.

### 1.4 Which symbologies matter

- **1D retail codes are what matters**: EAN-13 (Swiss GTINs start with 76), EAN-8, UPC-A/UPC-E (imports, US goods).
  These are read by every option in section 2.
- **In-store codes**: EAN-13 starting with 2 (GS1 «restricted circulation numbers», prefixes 20–29) and EAN-8 starting
  with 0 or 2 are assigned by the retailer and are only unique within that retailer; weighed goods (cheese, meat,
  vegetables at the counter) embed the price or weight in the code. These are the reason for the shop coupling (3.6).
- **Code 128 / other 1D**: rare on consumer goods (bakery labels of some shops, internal labels); accepted as «other»
  without check digit, stored raw.
- **QR / Data Matrix**: GS1 pushes 2D codes on packages (GS1 Digital Link: a URL with `/01/<GTIN>`); some products
  carry them already and more will. We read QR and Data Matrix, extract the GTIN from a Digital Link (`/01/` followed
  by 8–14 digits) and treat everything else as an opaque «other» code (never opened as a link, never navigated to).
  Formats requested from the detector: `ean_13`, `ean_8`, `upc_a`, `upc_e`, `code_128`, `qr_code`, `data_matrix`
  (fewer formats = faster and fewer false reads).

## 2. Scanning technology for a PWA

### 2.1 Native `BarcodeDetector` (Shape Detection API)

Support (MDN browser-compat-data `api/BarcodeDetector.json`, main branch, fetched 2026-12-13):

| Browser | Status |
|---|---|
| Chrome Android (and Samsung Internet, Opera Android, Android WebView: «mirror») | Supported since 83 |
| Chrome desktop | Partial: macOS and ChromeOS only (since 88); **not Windows/Linux** |
| Edge / Opera desktop | Partial: macOS only |
| Safari macOS / **iOS** | Since 17 **behind the preference «Shape Detection API»** (off by default) → not usable |
| Firefox (desktop and Android) | Not supported (bug 1553738) |

The API is still marked experimental. On Android it depends on Google Play services (devices without them report no
formats; not verified on a device here). Detection: `'BarcodeDetector' in window` **and**
`(await BarcodeDetector.getSupportedFormats()).includes('ean_13')`; otherwise use the ponyfill. iPhones therefore
always need the WASM path.

### 2.2 JS/WASM options (npm metadata fetched 2026-12-13)

| Package | Version / released | Licence | Engine, size | Notes |
|---|---|---|---|---|
| `barcode-detector` (Sec-ant) | 3.2.6 / 2026-12-11 | MIT (wraps ZXing-C++: Apache-2.0) | `BarcodeDetector` API on top of `zxing-wasm` 3.1.9 (pinned); JS ~300 KB unpacked, wasm reader 958,792 B (≈ 320 KB brotli, ≈ 405 KB gzip, measured) | Ponyfill (`barcode-detector/ponyfill`, no globals) or polyfill. Same API as native → one code path. Fetches the `.wasm` from jsDelivr **by default**; `prepareZXingModule({ overrides: { locateFile } })` serves it from our build. Actively released |
| `zxing-wasm` (Sec-ant) | 3.1.9 / 2026-12-11 | MIT + Apache-2.0 (zxing-cpp) + BSD-3 (zint, writer only) | ZXing-C++ in WASM; `reader` subpath (958 KB wasm), `full` 1.44 MB | Lower level (`readBarcodes(imageData, { formats, tryHarder, maxNumberOfSymbols })`), usable in a Worker; the engine under `barcode-detector` |
| `@zxing/browser` + `@zxing/library` | 0.2.1 / 2026-07-06; 0.23.0 | MIT / Apache-2.0 | ZXing Java port in TypeScript, 11.9 MB unpacked library | Pure JS, slower than ZXing-C++, weaker on 1D at angles; slow release cadence |
| `html5-qrcode` (mebjas) | 2.3.9 / 2026-12-06 (2.3.8 was 2023-04) | Apache-2.0 | Built on `@zxing/library` (uses native `BarcodeDetector` when present) | README of 2.3.9 still says «maintenance mode until further notice … no bug fixes or improvements»; brings its own UI. Not recommended |
| `@ericblade/quagga2` | 1.14.1 / 2026-11-29 | MIT | Pure JS, 1D only (EAN/UPC/Code128 …), locator | Maintained, but no QR/Data Matrix and older detection quality than ZXing-C++ |
| `qr-scanner` (nimiq) | 1.4.2 / 2022-11 | MIT | QR only | Unmaintained, QR only |
| `jsqr` | 1.4.0 | Apache-2.0 | QR only | QR only |

### 2.3 Recommendation

**`barcode-detector` (ponyfill) behind a small own wrapper, native `BarcodeDetector` first.**

- `resources/js/scanner/detector.js`: `createDetector(formats)` returns the native detector when it supports EAN-13,
  otherwise `await import('barcode-detector/ponyfill')` (lazy chunk, loaded when the scan dialog opens the first
  time) with `prepareZXingModule({ overrides: { locateFile: () => wasmUrl } })`, `wasmUrl` from
  `import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url'` (Vite emits it hashed into `public/build/assets`).
  Never the jsDelivr default (offline, privacy, no CDN rule of the team).
- Why: one API for native and fallback; ZXing-C++ is the best open-source 1D/2D reader; MIT/Apache licences; actively
  released; works in every browser with `getUserMedia` (Safari iOS, Firefox, Chrome on Windows/Linux).
- **Package to install (needs Benjamin's OK): `barcode-detector` (runtime dependency; pulls `zxing-wasm`).** Pin the
  exact version: the wasm hash must match the JS glue (`ZXING_WASM_VERSION`).
- Fallbacks without any package: typing the code (always visible in the dialog) and keyboard-wedge scanners (2.7).
  Phase 1 needs no package at all.
- Alternative if a Worker turns out necessary on low-end phones: call `zxing-wasm/reader` directly in a dedicated
  Worker (same dependency tree, more code). Decide after measuring (2.5).

### 2.4 Offline and the service worker

- `vite.config.js` `globPatterns` must get `wasm` (`build/**/*.{js,css,woff,woff2,svg,png,webp,wasm}`), otherwise the
  scanner does not work offline after an update. The lazy JS chunk is precached already (`build/**/*.js`).
- Precache grows by ≈ 1 MB raw (wasm) + the chunk; over the wire ≈ 350–450 KB if the server compresses `application/wasm`
  (check the KeyHelp Apache: `AddOutputFilterByType DEFLATE application/wasm` and the MIME type `application/wasm`,
  required for `WebAssembly.instantiateStreaming`; otherwise the glue falls back to `ArrayBuffer` instantiation).
- The wasm is fetched and compiled only when scanning starts; the compiled module stays for the session.

### 2.5 Camera handling, performance

- `getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } })`,
  `<video playsinline muted autoplay>` (iOS needs `playsinline`).
- Secure context only (HTTPS; DDEV and production are HTTPS). No `Permissions-Policy` header is set today
  (grep 2026-12-13), so `camera` is allowed for the own origin; if one is added later it needs `camera=(self)`.
- Loop: `requestVideoFrameCallback` (fallback `requestAnimationFrame`), at most one detection in flight, ~8–10
  detections/s; detect on a **centre crop** (the aiming frame, ~70 % width × 35 % height, drawn into an
  `OffscreenCanvas`/canvas) instead of the full frame: faster and avoids reading a neighbouring package.
- Low-end phones: ZXing-C++ on a 720p crop is expected to take tens of ms per frame (estimate, **not measured**).
  Measure on the cheapest Android at hand and an older iPhone in phase 2; if the UI stutters, move decoding into a
  Worker (`ImageBitmap` transfer) or drop to 640×480.
- Continuous scanning: the same code is ignored for 2 s after a hit (debounce), a different code is accepted at once;
  a hit needs the same value in 2 consecutive frames for 1D codes (cuts misreads; EAN check digit validated too).
- Torch: `track.getCapabilities().torch` → button «Licht»; `applyConstraints({ advanced: [{ torch: true }] })`. Works on
  Chrome Android; on iOS WebKit torch is unreliable (WebKit bugs 243075, 262131, 280970: the state from `getSettings()`
  is wrong on some versions). Show the button only when the capability says so; treat iOS as «maybe».
- Zoom: `capabilities.zoom` (Chrome Android) → a 1×/2× toggle helps with small EAN-8 codes; hidden when missing.
  Focus: `focusMode: 'continuous'` when offered. Several back cameras (wide/ultra-wide/macro) on Android: remember the
  chosen `deviceId` on the device (`shoppinglist.scan-camera`), «Kamera wechseln» in the dialog.
- The stream is stopped when the dialog closes, on `visibilitychange` hidden and on `pagehide`; restarted when the
  dialog is visible again (camera never runs in the background).

### 2.6 iOS installed PWA (home screen) and the camera permission

- `getUserMedia` works in standalone web apps since iOS 13.4, but the permission is **not remembered** like in Safari:
  WebKit bug 215884 and Apple forum threads (2024–2025) report prompts on every app start and after hash changes in
  standalone mode; no fix found for 2026 (search 2026-12-13, not tested on a device).
- Consequences for the design: one `getUserMedia` per scan session and **continuous mode** (one prompt per bag of
  groceries, not per product); never change `location.hash` while the camera runs (the dialog's history layer in
  `layers.js` pushes the same URL, fine; navigating out of the dialog stops the camera first); an explanation in the
  dialog when the prompt was dismissed («Kamera-Zugriff wurde nicht erlaubt …», with steps per platform like
  `install.js`).

### 2.7 Keyboard-wedge scanners (USB/Bluetooth)

- Cheap handheld scanners (Bluetooth HID, ~CHF 25–60) type the digits plus Enter. They work in every browser, also on
  iOS (an external keyboard hides the soft keyboard), need no camera permission and are much faster for an Inventur.
- Detection `resources/js/scanner/wedge.js` (pure, tested): a burst of ≥ 8 characters with < 35 ms between keys, ended
  by Enter/Tab, while no text field is focused → a scan event (`window` event `code-scanned`). In the quick entry or a
  search field: if the submitted text is a burst and a valid code (check digit) it is treated as a scan instead of an
  item name. A setting is not needed (bursts cannot be typed by hand); `preferences.scan_wedge` off as an escape hatch.
- Manual entry: a numeric field in the scan dialog (`inputmode="numeric"`, check digit validated live, «Prüfziffer
  stimmt nicht» hint), plus a text mode for «other» codes.

### 2.8 What was verified and what not (2026-12-13)

- Verified: BarcodeDetector support matrix (MDN BCD on GitHub); npm versions, release dates, licences, unpacked sizes
  (`npm view`); wasm sizes and compressed sizes (jsDelivr file list, measured); `barcode-detector`/`zxing-wasm` READMEs
  (CDN default, `prepareZXingModule`, licences); `html5-qrcode` 2.3.9 README (maintenance mode); Open Food Facts API
  docs (rate limits, User-Agent; section 3.10).
- Not verified (web reports only or estimates): iOS standalone permission behaviour in iOS 26, torch/zoom on current
  iPhones, decode times on low-end phones, Play-services dependency of Chrome Android's detector, KeyHelp compression of
  wasm. All are checks of phase 2 on real devices.

## 3. Data model

### 3.1 Codes and normalisation

- `kind`: `gtin` (EAN-13, EAN-8, UPC-A, UPC-E, GTIN from a Digital Link or ITF-14) or `other` (Code 128, QR text,
  anything without a GS1 check digit). `format`: the detector format as read (`ean_13`, `upc_e`, `qr_code` …), only
  for display and debugging.
- Check digit (GS1 mod 10, weights 3/1 from the right) validated for every GTIN; invalid → not accepted (camera: frame
  ignored; typing: hint).
- Normalised value (`code`): GTINs as **14 digits, left padded with zeros** (GS1 rule: GTIN-8/12/13/14 stay unique when
  padded). UPC-E is first expanded to UPC-A (number systems 0/1), UPC-A `036000291452` and EAN-13 `0036000291452` become
  the same key. Display: the shortest form (EAN-13/EAN-8). `other`: the raw text, trimmed, max. 255 chars.
- Restricted circulation (in-store) detection: GTIN-13 starting with `2` (prefixes 20–29), GTIN-8 starting with `0` or
  `2` → `isInStore(code)`; such codes are stored with the current shop (3.6). Helpers `resources/js/barcodes.js`
  (client) and `App\Support\Gtin` (server), same fixtures.

### 3.2 Where codes live: own collection vs. field on products

| | A: `products.codes` (array in the product document) | **B: own collection `productcodes` (recommended)** |
|---|---|---|
| Households | Products are per user, so the partner's scans never find my codes | Visible to household members (3.4) |
| Standard products | Read only → an own copy per product just to carry codes (like photos/categories today) | Code points to the name; no copies |
| Shop per code | Array of objects, whole product doc conflicts on every change | One row per code, own `store`, own conflicts |
| Sync change | Products schema v3, `REPLICATION_RUNS` products 3, push validation of a nested array | New collection, existing ones untouched |
| Old cached clients | Push the product without `codes` → `ProductResource::attributes` must keep them | Do not know the collection; ignore it |

**B**, with the code pointing to the **product name** (`product_name`), not the product id: items, products, categories
and photos already resolve by name (`sameName`, `ownProduct`, `withOwnImages`); product ids are private per user and
standard product ids are shared, so a name is the only key that means the same to both household members.

### 3.3 Server table and RxDB collection

`product_codes` (migration `create_product_codes_table`):

| Column | Type | Notes |
|---|---|---|
| `id` | uuid primary | client generated (UUID v7) |
| `owner_id` | FK users, cascade on delete | always set (public standard codes live in their own table `standard_product_codes`, phase 6, see 3.9) |
| `kind` | string(8) | `gtin` / `other` |
| `code` | string(255) | normalised (3.1) |
| `format` | string(20) null | as read |
| `product_name` | string(255) | name of the product (own or standard) |
| `store` | string(255) null | shop tag (code or name of a shop without code, like `items.stores`), null = everywhere |
| `match` | string(16) null | phase 6: `prefix7` for weighed goods (3.6), null = full code |
| `version`, timestamps(3), softDeletes(3) | | `Syncable` |

Indexes: `(owner_id, updated_at)` (pull), `(owner_id, code)` (dedupe, lookup endpoint). No unique index: MariaDB
treats NULL `store` as distinct, and offline devices create duplicates with different ids anyway. Instead the push
keeps **one live row per (owner, kind, code, store)**: inserting a row soft-deletes older live duplicates of the same
owner (bumps their `updated_at`, devices get the deletion on the next pull). Max. 10 000 live codes per user (push
refuses more, like other limits).

RxDB collection `productcodes` (RxDB names allow no underscore; schema version 0, `indexes: ['code']`), fields as the
document of `App\Sync\ProductCodeResource`: `id, kind, code, format, product_name, store, match, is_own, owner_email,
version, updated_at`. Push validation in `SyncController` (`kind` in list, `code` required max. 255 and a valid GTIN-14
for `gtin`, `product_name` required max. 255, `store` nullable max. 255, `match` null|`prefix7`). Only own rows can be
changed; rows of household members are read only (a push of one returns the server document, like public catalog
entries). `Alpine.store('data').productcodes`, subscribed like the other collections.

No schema version bump and no `REPLICATION_RUNS` change of existing collections. Rule of `AGENTS.md` applies to the new
one from the start (every synced field in schema, resource document and push validation).

### 3.4 Ownership and visibility

- Pull query: own rows + rows of users who share a household with the user (`household_user` of the user's
  households; both drivers; pending mirrored members have no user and no codes). Not: members of lists shared by e-mail
  (a list share is narrower than a household; question 1), not public.
- Household changes (join, leave, removal, deletion, AccountManager snapshots) change the visible set retroactively,
  which a checkpoint pull cannot express (old rows of a new member are older than the checkpoint; rows of a former
  member never arrive as deletions). Solution without sync rows: the replication identifier of `productcodes` contains
  a short hash of the user's household ids and their member ids (from `/me` `households`): when it changes the device
  clears the local collection (only rows with `is_own` false; own rows stay, own unpushed rows must not be lost) and pulls
  from the start. Codes are small, a full pull is cheap. Server: nothing to touch.
- Privacy: codes reveal what someone buys. Household members see each other's codes by design (they share the Vorrat);
  the products page shows «von <E-Mail>» for foreign codes; deleting the account deletes the codes (FK cascade;
  `UserDeletion` needs no change).

### 3.5 Conflicts and resolution order

`resolveCode(code, { store })` in `resources/js/code-resolver.js` (pure, tested), local data only, offline:

1. Rows with exactly this code (or, phase 6, matching `prefix7`) and `store` = the current shop: own first, then
   household members.
2. Rows without shop: own, then household members.
3. Rows of other shops: used only when they all name the same product; otherwise ambiguous.
4. (Phase 6) the public standard codes (`standardcodes`, section 3.9): only when tiers 1–3 have nothing; the result is
   marked `standard` (the product dialog shows the code as «Standard · <brand>»). Assigning the code to any product
   creates an own row, which wins from then on.

Within the first tier that has results: one distinct `product_name` (`sameName`) → resolved; several → **ambiguous**
(dialog 4.6: pick one; «Nur noch diese Zuordnung» deletes the user's own other rows of that code). Nothing → unknown.

- Same code on two products of one user: assigning a code that is already assigned (same owner, same shop scope) asks
  «Dieser Code gehört zu „Milch“. Zu „Vollmilch“ umhängen?» → the old row is deleted. Between household members both
  rows exist; own wins in the resolver, so nobody's assignment is changed by the other.
- Same code in different shops: only matters for in-store codes (3.6); global GTINs are the same product everywhere, the
  shop on such a code is not set by default.
- Renaming a product (rename dialog of `#/products`, `ownProduct` patch): own codes with the old name get the new name
  (client, like a shop tag rename updates items). Server side `ProductResource::pushRow` does the same on a name change,
  so renames from old cached clients keep their codes. Deleting an own product deletes its own codes (asked in the same
  confirmation: «… und 2 Codes»); standard product names keep their codes.

### 3.6 Coupling to shops

- `store` nullable on the code (shop tag like `items.stores`: standard shops by code `M`, `C` …, own shops by name). Null
  = valid everywhere. Renaming an own shop's tag updates the codes (same place as the items, `StoreResource`).
- **When a code gets a shop**: automatically for in-store codes (`isInStore`: EAN-13 `2…`, EAN-8 `0…`/`2…`), with the
  hint «Ladeninterner Code: gilt nur bei Migros»; manually for any code (chip «Nur bei …» in the product's codes).
  Without a current shop an in-store code asks for one (shop chips, «Überall» possible).
- **Current shop** (`currentScanStore`): in a shopping list the list's shop filter (`shoppinglist.store-filter`) if one
  shop is filtered, else the quick entry's shop picker (`newItemStore`), else the shop last used in the scan dialog
  (`shoppinglist.scan-store`, device only), else none. Shown as a chip in the scan dialog header, changeable there. In the
  Vorrat and the Inventur there is no current shop unless the user picks one in the dialog (in-store codes of the
  bought things: the chip appears when such a code is read).
- **Weighed goods** (phase 6): price/weight-embedded codes differ per package, so the full code never repeats. Typical
  layout: 2-digit prefix, item number, price/weight, check digits; the layout is the retailer's and not standardised
  across shops. Option: `match = 'prefix7'` (first 7 digits of the GTIN-13 = prefix + item number) per code, proposed
  when an in-store code of a shop was scanned before with the same first 7 digits. **Only after checking real
  Migros/Coop/Denner labels** (question 6); until then such codes resolve only when the exact code repeats (rare) and
  the flows fall back to «unknown → pick the product», which is still useful in the Vorrat.
- **Phase 6 status: `prefix7` is NOT implemented (TODO, Benjamin has not decided, question 6).** The column, the push
  validation (`ProductCode::MATCHES`) and the schema field exist; what is missing: the resolver tier for
  `match = 'prefix7'`, the proposal after a second in-store code of the same shop with the same first 7 digits, and the
  check of real Migros/Coop/Denner labels. Implemented instead (phase 6): the «Neues Produkt» dialog of the Vorrat and
  the Inventur asks for the shop of an in-store code («Gilt: Überall | Nur bei <Laden>», preset with the shop last chosen
  in a scan dialog, `shoppinglist.scan-store`, hint «Ladeninterner Code …» while «Überall» is chosen); before, such
  codes were stored as «Überall» there (the shopping scan and the codes block had the choice already since phase 4/1).

### 3.7 Items vs. products: how a scan reaches an item

`code → product_name → item by name`:

- Shopping list: open items of the current list with `sameName(item.name, product_name)`; several (rare) → the first
  in the shown order. If none: done items of the list with that name (already ticked: «Schon erledigt» + counter).
- Vorrat: items of all places with that name, open ones first, the place last used (`shoppinglist.pantry-place`) first.
- The product document itself is not needed: a code may point to a name that has no own product (a standard product
  or just a name typed once). New products created by the scan flows are inserted with `remember('products', name)`.
- Items do not get a code field (nothing to sync, no change of `items`).

### 3.8 Standard products

- Codes can point to standard product names («Milch», «Butter»); no own copy needed. A standard product removed from
  the CSV later leaves its codes pointing to a name, which still resolves for items; the products page lists such codes
  under «Codes ohne Produkt» with «Löschen».
- Generic names vs. brands: many users will map several brands' codes to one generic name (three milk codes →
  «Milch»), which is exactly the 1..n model.

### 3.9 A central code database? (superseded by decision 4, implemented in phase 6)

~~Not in v1. A shared table of public codes (owner null, like standard products) would need a curated GTIN → generic
name mapping; importing Open Food Facts … for Swiss products would give brand names, not the app's generic names, and
the mapping is guesswork.~~ Benjamin wanted the standard products to have codes from the start (decision 4), so:

- **Data**: `database/data/standard-product-codes.csv` (`code,standard_product_name,brand,source`, reviewed,
  committed), built offline by `scripts/standard-product-codes.py` (Python standard library, `scripts/README.md`) from
  the Open Food Facts CSV export of 2026-12-12 (1.57 GB gzip; the JSONL 14.1 GB and Parquet 7.9 GB exports were over the
  4 GB limit), downloaded once, streamed, deleted afterwards. Swiss subset: 85 027 products (`en:switzerland`, valid
  GTIN-13/8, no in-store code, a name). Mapping: OFF category tags per standard product (a reviewed list, checked
  against the data; the most specific tag wins) and, without a category match, simple German product names with an
  agreeing OFF category; exclusions for contradicting tags/words, prepared dishes, processed fresh produce, foreign
  product families (meat in a muesli …) and names of other standard products; at most 5 codes per standard product,
  the most popular in Switzerland first. Result: **1 240 codes for 274 of 552 standard products** (1 237 after the review removed 3 doubtful rows: GS1 prefix 05, a Serbian prefix for a Coop bread) (no codes for
  household, personal care and most fresh produce, which mostly carry in-store codes). **Precision** by reading random
  samples: 56/60 (93 %) before the last rule fixes, 48/50 (96 %, 95 % interval ≈ 87–99 %) on an independent sample
  after them → about one wrong code in 20. Report: `docs/standard-product-codes-report.md`.
- **Server**: table `standard_product_codes` (uuid, `code` unique GTIN-14, `product_name`, `brand`, `source`, sync
  fields; public, no owner), filled by `shoppinglist:standard-codes {--dry-run} {--file=}` (idempotent; changed rows
  get a new version, dropped ones are soft deleted so devices get the deletion; invalid GTINs, in-store codes and names
  that are no standard product are skipped), called by the data migration `2026_12_13_110100_add_standard_product_codes`
  (a changed CSV needs a new migration, like the standard products).
- **Sync**: a separate public, pull-only collection `standardcodes` (`App\Sync\StandardCodeResource`, RxDB schema
  version 0, `PULL_ONLY_COLLECTIONS` in `db/index.js`: no push handler). Why not rows of `productcodes`: those have
  owner-based dedupe, limits, household tombstones and `pruneForeignCodes` (which would drop rows without owner), and
  the checkpoint pull of one collection cannot union two tables; a separate collection leaves all of that untouched and
  old cached clients simply do not know it. A push anyway gets the server documents back (unknown ids: a tombstone);
  the fields are validated like any synced field (`SyncController::standardCodeRules`).
- **Client**: the resolver's last tier (3.5); the product dialog lists the standard codes of the name read only as
  «Standard · <brand>» after the own/household ones (not twice); the `#/products` search finds them; the Inventur's
  «kein Code» rule counts only own and household codes (a standard product has a few brands' codes, the user's package
  may have another one).
- **Licence**: the CSV is a derived database of the Open Food Facts database (ODbL 1.0): it stays under the ODbL, the
  `source` column marks every row (`openfoodfacts:category` / `openfoodfacts:name`), attribution in the settings
  «Barcode-Scanner» («Daten: Open Food Facts (ODbL). Die Codes der Standardprodukte stammen ebenfalls von Open Food
  Facts.») and in the report. No crowd-sourcing of users' codes (privacy).

### 3.10 Open Food Facts lookup (optional, opt-in)

- Purpose: prefill the «Neues Produkt» dialog for an unknown GTIN (name suggestion, category guess). Never blocking:
  the dialog opens at once, the suggestion arrives as a line «Vorschlag: Vollmilch UHT 1 l (Open Food Facts)
  [Übernehmen]».
- Off by default; setting «Unbekannte Codes bei Open Food Facts nachschlagen» (`preferences.code_lookup`), explained:
  only the code is sent, from our server.
- Through the server, not from the browser: `GET /codes/lookup/{gtin}` (verified users, `throttle:30,1`), Laravel `Http`
  to `https://world.openfoodfacts.org/api/v2/product/{gtin}?fields=product_name,product_name_de,generic_name_de,brands,quantity,categories_tags`
  with the mandatory custom User-Agent (`Shoppinglist/1.0 (<contact address>)`), 5 s timeout. Sent: only the GTIN and
  our server's IP (users' IPs, cookies and accounts stay with us). In-store/`other` codes are never looked up.
- Rate limit (OFF docs, fetched 2026-12-13): 15 product reads per minute **per IP** — all users share our server's IP,
  so: cache table `code_lookups` (gtin, JSON answer or «not found», `fetched_at`, 30 days, `model:prune`), server-wide
  limiter 10/min, a 429/5xx from OFF → «Kein Vorschlag (Dienst nicht erreichbar)», no retry loop.
- Licence: database ODbL (attribution, share-alike for derived databases), images CC BY-SA (not used). We only show a
  suggestion the user may take; the cache is internal. Attribution line «Daten: Open Food Facts (ODbL)» with a link in
  the dialog and the setting. Offline: the line is not shown.
- Category: the OFF name goes through the existing `categoryResolver` (keywords), not the OFF categories (different
  taxonomy).
- **Implemented in phase 6** (`App\Http\Controllers\CodeLookupController`, `App\Models\CodeLookup`,
  `resources/js/code-lookup.js`, `<x-code-suggestion>`): `GET /codes/lookup/{gtin}` (verified users, `throttle:30,1`,
  route digits 8–14, then `Gtin::normalize`: wrong check digit, in-store and non-GTIN → 422), OFF
  `/api/v2/product/<EAN-13/EAN-8>?fields=product_name,product_name_de,product_name_fr,product_name_it,generic_name_de,brands,quantity,categories_tags`,
  User-Agent `Shoppinglist/1.0 (<services.openfoodfacts.contact>)` (env `OPENFOODFACTS_CONTACT`, default
  `technik@narrenhaus.ch`), 5 s connect/total timeout, no retries. Cache `code_lookups` (gtin unique, status
  found/not_found/unavailable, the asked fields as JSON, `fetched_at`, `expires_at`; found 30 days, not found 7 days,
  unavailable (429, 5xx, timeout) 5 minutes; `model:prune` daily); a cached answer never calls OFF. Server-wide limiter
  `services.openfoodfacts.per_minute` = 10 requests/min (key `openfoodfacts-lookup`); beyond it the answer is
  «unavailable» and nothing is cached. The opt-in is a device/user setting, the server does not enforce it (throttled
  per user). Answer `{ code, status, source, license, url?, suggestion?: { name, label, product_name, brand, quantity } }`:
  name by the user's locale (de: `product_name_de`, `generic_name_de`, then the main name, fr, it; en: the main name
  first), the quantity appended unless the name has it («Vollmilch UHT 1 l»), the first brand only in `label`
  («Vollmilch UHT 1 l (Valflora)»); a found product without any name counts as not found.
- Client: the «Neues Produkt» dialogs of the Vorrat («Einlagern», «Produkt zuordnen» of «Aufbrauchen»), the Inventur
  and the shopping scan («Produkt zuordnen») and the «Code zuweisen» dialog of keyboard-wedge scans start the lookup
  when they open for an unknown code (`suggestCode` in `product-codes-area.js`: setting on, online, logged in, GTIN, no
  in-store code) and show «Vorschlag: <label> [Übernehmen]» + «Daten: Open Food Facts (ODbL)» when the answer arrives
  (only while the same dialog is open; offline the line is hidden). «Übernehmen» fills the name field (then
  «Übernommen»), the category is guessed by `categoryOf`; nothing is created without «Hinzufügen»/«Zuordnen». One
  request per code and page session (`createCodeLookup`, «unavailable» and errors are asked again later); after the
  assignment the code resolves locally.


## 4. UX flows (wireframes at 390 px)

Labels German (UI), comments English. Dialogs follow the app's rules: centered `.dialog`, `<x-dialog-header>` with ✕,
«Abbrechen» only in forms, touch targets ≥ 44 px, history layer (`layers.js`) so back closes them.

### 4.1 Entry points

- **Quick entry row** of shopping lists and places: a scan icon button (barcode glyph, 44 px, «Scannen») left of the
  input. It opens the scan dialog in the mode of the page (list → «Einkauf», place → «Einlagern» into that place).
- **Vorrat page**: on top next to «Ort hinzufügen» («Aus Foto erfassen» is now a camera icon in each place's quick entry row): «Scannen» (mode «Einlagern», place chooser in
  the dialog) and in its «…» «Inventur».
- **Searches**: `#/products` and the Vorrat search get a scan icon inside the field (find by code).
- **Product codes**: the catalog dialog of `#/products` (rename) and the item edit dialog («Codes» row, product of the
  item's name).
- No global header action and no floating button: the header holds bell and gear, the floating tab bar sits at the bottom; scanning always
  happens in a context (list, place, product).
- Keyboard-wedge scans work on these pages without opening anything: on a list page they act as «Einkauf», in a place
  as «Einlagern», on `#/products` as search.

### 4.2 Scan dialog (shared component `<x-scan-dialog>`, `resources/js/scanner/scan-dialog.js`)

```
┌──────────────────────────────────────────────┐
│ Einlagern · Kühlschrank ▾              ✕     │  mode + target (place / list)
│ [Einlagern | Aufbrauchen]   Laden: Migros ▾  │  switch (Vorrat), shop chip
│ ┌──────────────────────────────────────────┐ │
│ │                                          │ │
│ │      ┌──────────────────────────┐        │ │  video, aiming frame
│ │      │ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─  │        │ │  (scan line animation
│ │      └──────────────────────────┘        │ │   off with reduced motion)
│ │                                          │ │
│ └──────────────────────────────────────────┘ │
│ [Licht]  [1× | 2×]   [Kamera wechseln]       │  only when supported
│                                              │
│ ✓ Milch  +1 → 3 Stk.            [Rückgängig] │  last result (aria-live)
│   Butter  neu im Kühlschrank                 │  earlier results of the session
│   Joghurt nature  +1 → 2                     │
│                                              │
│ Code eintippen  [ 7610200000000      ] [OK]  │  manual entry, check digit
│ [               Fertig                    ]  │
└──────────────────────────────────────────────┘
```

- Continuous by default in «Einlagern», «Aufbrauchen», «Einkauf» and «Inventur»; single-shot (closes after the hit) when
  scanning a code for a product or a search.
- Feedback per hit: short beep (Web Audio oscillator, no asset; setting), vibration 50 ms where `navigator.vibrate`
  exists (not on iOS), a green flash of the frame, the result row announced by `aria-live="polite"`. Unknown code:
  different double beep, the «Neues Produkt» dialog (4.4) on top, the camera pauses meanwhile.
- Every action is applied at once (RxDB) and undoable from the row («Rückgängig», the `undo` store).
- **Permission denied / no camera**: the video area shows «Kamera nicht verfügbar» with the reason (denied, no camera,
  in use) and how to allow it (iOS: «Einstellungen › Safari › Kamera» resp. the prompt on next start for home screen
  apps; Android: lock icon › Berechtigungen); manual entry and a hint about Bluetooth scanners stay usable.
- Loading the ponyfill the first time: «Scanner wird geladen …» (a few hundred ms from the cache, not shown offline
  because it is precached).
- Offline: everything works (local data); only the Open Food Facts line is missing.

### 4.3 Product codes in the product dialog

```
┌──────────────────────────────────────────────┐
│ Produkt bearbeiten                       ✕   │
│ Name  [ Vollmilch                          ] │
│ Kategorie  [ Milchprodukte ▾ ]               │
│ Codes                                        │
│  7610200012345   (EAN-13)            [✕]     │
│  2112345012508   Nur bei Migros      [✕]     │  in-store code with shop
│  4000417025005   von anna@… (Haushalt)       │  household member's, read only
│ [▦ Code scannen]  [ Code eintippen …      ]  │
│                                              │
│ [Abbrechen]                     [Speichern]  │
└──────────────────────────────────────────────┘
```

- A code row's long press/«…»: «Nur bei <Laden>» / «Überall gültig», «Entfernen». Adding an already assigned code asks
  to move it (3.5). The products list shows a small barcode badge with the count; the search finds by code.
- The item edit dialog shows the same «Codes» row (collapsed: «2 Codes»), for the product of the item's name.

### 4.4 Vorrat: «Einlagern» and «Aufbrauchen»

Known code, «Einlagern»:
- An open item of that name in a place: piece-like unit (none, «Stk.», «Pack», «Fl.» …) → amount +1 (no amount
  counts as 1, so it becomes 2); weight/volume unit (g, kg, ml, l) → nothing is changed silently; the result row says
  «Milch (1 l) ist schon da» with [+1 l] [Neu erfassen] (question 9).
- A used up item of that name → opened again (`done: false`), amount 1, in its place.
- None → added to the chosen place (`placeTarget`/`chooseList` of `pantry.js`), amount 1.

Known code, «Aufbrauchen»: amount −1; at 1 or without amount → marked used up («Aufgebraucht»), with the row action
«Nachkaufen» offered in the result row (`requestRestock`). Unknown code in «Aufbrauchen»: «Unbekannter Code» + «Produkt
zuordnen».

Unknown code, «Neues Produkt»:

```
┌──────────────────────────────────────────────┐
│ Neues Produkt                            ✕   │
│ Code 7610200012345                           │
│ Vorschlag: Vollmilch UHT 1 l  [Übernehmen]   │  only with the OFF opt-in, online
│ Daten: Open Food Facts (ODbL)                │
│ Name  [ Milch                            ▾ ] │  suggestField source product
│ Kategorie  [ Milchprodukte ▾ ]   (geraten)   │  categoryResolver
│ Ort   [ Kühlschrank ▾ ]   Menge [ 1 ] [Stk ▾]│
│ ☑ Code merken                                │
│ [Abbrechen]                    [Hinzufügen]  │
└──────────────────────────────────────────────┘
```

- Picking an existing product name assigns the code to it (the usual case: «Milch»); a new name creates an own product
  (`remember`) with the category (`setProductCategory`). Back in the scan dialog the camera resumes.

Implemented in phase 3 (`resources/js/scanner/pantry-scan.js` pure decisions, `resources/js/pantry-scan-area.js`),
decisions and deviations:
- Entry point: one scan button (viewfinder glyph) right of the Vorrat switcher, in «Alle Orte» and in a place (not in
  each quick entry row); the dialog opens continuous with the mode switch «Einlagern | Aufbrauchen | Aufbrauchen +
  Nachkaufen» (`shoppinglist.pantry-scan-mode`, device). In «Alle Orte» a select «Neue Einträge in» picks the place for
  new items (last used `shoppinglist.pantry-place`, else the only place, else «Ort wählen …»; with none chosen a new
  item asks in the «Neues Produkt» dialog). Keyboard-wedge scans in the Vorrat apply the mode without a dialog and show
  the result in the undo toast (no «Neu erfassen» there; the camera dialog has it).
- Scope: a shown place counts only its own items for «Einlagern» (an open item elsewhere does not get +1, a new item is
  added here); «Alle Orte» counts every place (the chosen place first). «Aufbrauchen» uses up the item of the name in
  any place (the target place first).
- «ist schon da» step: [+<stored amount>] (one more package of the size stored, e.g. +500 g; 1 without amount).
  Re-opened weight/volume items keep their stored amount (piece-like ones get amount 1). Weight/volume units:
  `MEASURE_UNITS` (g, kg, ml, cl, dl, l, EL, TL, Prise …); everything else counts as pieces.
- «Aufbrauchen» with a weight/volume unit marks used up at once (the scanned package is empty).
- «Neues Produkt» submit into a place that has an open item of the name adds the entered amount when the units fit
  (`mergedAmount`), re-opens a used up one, otherwise adds; «Neu erfassen» always adds a second item.
- Several products with the code: the same dialog showed them as chips («Welches Produkt?»); replaced in phase 4 by the
  ambiguity dialog (4.6).
- Undo of a «neu …» row removes the item; an assigned code stays (it is still right). No separate low «unknown» beep.
- Open Food Facts: the dialog has the hook (`scanProduct.suggestion`) for phase 6 — filled since phase 6 (3.10).

### 4.5 Shopping: «Einkauf»

```
┌──────────────────────────────────────────────┐
│ Einkauf · Wocheneinkauf         Laden: M ▾ ✕ │
│ ┌──────────────── Kamera ──────────────────┐ │
│ └──────────────────────────────────────────┘ │
│ ✓ Milch 2/2  erledigt            [Rückgängig]│
│ ✓ Butter 1/1 erledigt                        │
│ ? Chips Paprika  nicht auf der Liste         │
│     [Hinzufügen (erledigt)]  [Ignorieren]    │
│ Offen: 7 · Erledigt: 5                       │
│ [               Fertig                    ]  │
└──────────────────────────────────────────────┘
```

- Hit on an open item: piece-like amount n > 1 → counts 1/n, ticks at n (counter device-only for the session); else
  ticks at once. The list behind the dialog updates live (same RxDB data).
- Not on the list (known product) → the row with «Hinzufügen (erledigt)» / «Ignorieren»; nothing happens without a tap
  (question 7). Unknown code → «Produkt zuordnen» (the «Neues Produkt» dialog without place/amount, with «Auf die Liste
  (erledigt)»), or «Mit offenem Eintrag verbinden»: a picker of the list's open items (same category first) → ticks it
  and remembers the code for that item's name.
- Shop: the chip (3.6) scopes in-store codes; changing it only sets the scan dialog's own `shoppinglist.scan-store`
  (the list's shop filter and quick entry shop stay untouched).

Implemented in phase 4 (`resources/js/scanner/shopping-scan.js` pure decisions, `resources/js/shopping-scan-area.js`),
decisions and deviations:
- Entry point: one scan button (viewfinder glyph) right of the lists switcher, in a list and in «Alle Listen» (not in
  the quick entry row, like the Vorrat). In «Alle Listen» the dialog has a list select on top (last used
  `shoppinglist.scan-list`, device only, else the first list in the user's order). Keyboard-wedge scans on the lists tab
  run the same flow without a dialog; the result goes into the undo toast or the notice with the row's first action.
- Counters: in memory per item id, reset when the scan dialog opens (wedge scans keep using them until then); a counter
  at or above n (ticked by a scan, unticked by hand since) starts again at 1. Only whole piece-like amounts 2–99 count
  (`MAX_COUNTED`); everything else ticks at once. Undo of a count or a tick goes one package back.
- Only a done item of the name → «ist schon erledigt» (no counter); a not-on-list row also offers «Mit offenem Eintrag
  verbinden» (the scanned product's category first), useful when the list says «Milch» and the code names «Vollmilch».
- «Hinzufügen (erledigt)» adds the item ticked with the current shop as its shop tag. «Produkt zuordnen» (shopping
  variant of «Neues Produkt»: name, category, «Code merken», for an in-store code with a shop «Nur bei <Laden> merken»,
  on by default) → «Auf die Liste (erledigt)» ticks/counts the open item of the name, else adds it done.
- Current shop: list filter with exactly one shop → quick entry shop (only in a shown list) → the shop last chosen in the
  dialog (`shoppinglist.scan-store`) → none, as in 3.6. A known in-store code resolved without a binding to the current
  shop gets the row action «Nur bei <Laden> merken»; «Mit offenem Eintrag verbinden» binds an in-store code to the
  current shop.

### 4.6 Ambiguity dialog

```
┌──────────────────────────────────────────────┐
│ Welches Produkt?                         ✕   │
│ Code 2112345012508                           │
│ ( ) Gruyère     Migros · deine Zuordnung     │
│ ( ) Appenzeller Coop · anna@… (Haushalt)     │
│ ☐ Nur noch diese Zuordnung (für dich)        │
│                                [Schliessen]  │
└──────────────────────────────────────────────┘
```

Picking applies the scan to that product; the checkbox deletes the user's other own rows of the code (never the
household member's) and, for in-store codes, offers to bind it to the current shop.

Implemented in phase 4 (`resources/js/scanner/code-choice.js` pure, `chooseScanProduct` in
`resources/js/product-codes-area.js`, dialog in `app.blade.php`): radio list (options bound to the current shop first,
then the resolver order) with «<shops> · deine Zuordnung / <e-mail> (Haushalt)», «Nur noch diese Zuordnung (für dich)»
and, for an in-store code scanned with a current shop, «Nur bei <Laden> merken (ladeninterner Code)»; footer «Schliessen»
/ «Übernehmen» (a radio list with a confirm button instead of «picking applies», so the checkboxes can be set first).
When the picked product only has a household member's row, «Nur noch diese Zuordnung» adds an own row (own codes win,
so the next scan resolves). Used by the shopping scan, the Vorrat scan (replaces the phase 3 chips in «Neues Produkt»)
and keyboard-wedge scans elsewhere (replaces the former «Welches Produkt?» list that opened the product dialog).

### 4.7 Inventur

```
┌──────────────────────────────────────────────┐
│ Inventur · Vorratsschrank ▾              ✕   │  one place or «Alle Orte»
│ ┌──────────────── Kamera ──────────────────┐ │
│ └──────────────────────────────────────────┘ │
│ Gescannt 14                                  │
│ ─ Gefunden (9) ───────────────────────────── │
│  Reis 2 (App: 1)  → wird 2                   │
│  Linsen 1                                    │
│ ─ Neu (2) ────────────────────────────────── │
│  ☑ Kokosmilch 3            → hinzufügen      │
│ ─ Fehlt (3) ──────────────────────────────── │
│  ☑ Mehl                    → aufgebraucht    │
│  ☐ Zucker   (kein Code: von Hand prüfen)     │
│ [Später weiter]       [Inventur abschliessen]│
└──────────────────────────────────────────────┘
```

- A session (device only, `shoppinglist.inventory` in localStorage: place, counts per name, unknown codes, started at;
  survives reloads and closing the dialog; «Später weiter» keeps it, «Verwerfen» in «…»). Nothing is written to the
  Vorrat until «Inventur abschliessen».
- Diff (`inventoryDiff`, pure, tested): «Gefunden» = scanned names open in the place (counts compared for piece-like
  units), «Neu» = scanned names not open in the place (also used up ones), «Fehlt» = open items of the place not
  scanned; items whose name has no code at all are listed under «Fehlt» unticked with «kein Code: von Hand prüfen»
  (they cannot be scanned, the user ticks or keeps them).
- Apply: counts set for piece-like units, «Neu» added (used up ones opened again), ticked «Fehlt» marked used up
  (question 8); one undo for the whole apply (`undo.schedule` with restore).
- Shared places: the result is applied with the user's normal item writes; two people doing an Inventur of the same
  place at once is not supported (last apply wins per item, like any edit).
- With a keyboard-wedge scanner the dialog can stay without camera («Kamera aus» toggle): faster for a full pantry.

Implemented in phase 5 (`resources/js/scanner/inventory.js` pure session/diff/writes, tests `tests/js/inventory.test.js`;
`resources/js/inventory-area.js` mixin of the Vorrat; result view `<x-inventory-result>` inside the scan dialog),
decisions and deviations:
- Entry: «Inventur starten» in the «…» of a place (scope: that place) and of «Alle Orte» (next to «Orte verwalten»;
  scope: the last one chosen in the dialog, `shoppinglist.inventory-scope`, else «Alle Orte»); with an open session the
  entry says «Inventur fortsetzen» and opens it in its own scope. The scan button's mode switch is unchanged (no
  «Inventur» mode there). The scope is a select on top of the dialog («Inventur von»), changeable any time (counts are
  per name, so the diff simply follows).
- Session (`shoppinglist.inventory`, device only): scope, `target` (place of new items in «Alle Orte», the last used
  `shoppinglist.pantry-place` at start), counts per product name, unknown codes, the choices of the result view (ticks,
  «Nachkaufen») and `started_at`; written after every scan, so it survives reloads, closing the dialog (✕, back) and
  «Später weiter». «Inventur verwerfen» is in a «…» inside the dialog; it discards at once with an undo toast (the
  app's pattern instead of a confirm question). Every scan row has «Rückgängig» (one scan back).
- «Kamera aus» (chip, remembered on the device, `shoppinglist.inventory-camera`): the dialog stays without camera
  (state `off`), the code field takes typed and keyboard-wedge scans.
- Diff details: one open item with a piece-like unit gets the scanned count (no amount counts as 1, so a single scan
  changes nothing); weight/volume units are only «vorhanden»; **several open items of a name in the scope (e.g. two
  places in «Alle Orte») are «vorhanden» without a count change** (which one would get it?). «Neu» re-opens a used up
  item of the scope (piece-like: amount = count; weight/volume: its stored amount), otherwise adds amount = count to the
  place (in «Alle Orte» the select «Neue Einträge in» above «Neu»; without a place the apply asks for it). A name open
  only in another place is «Neu» for a single-place scope.
- «Fehlt»: ticked when the name has any code (own or household), «kein Code: von Hand prüfen» unticked otherwise; a
  ticked row shows «→ aufgebraucht» and has a «Nachkaufen» chip (per item: «Aufgebraucht + Nachkaufen»); bulk «Alle
  nachkaufen» / «Keine nachkaufen» set every ticked row. Default «Aufgebraucht».
- Unknown codes: «Produkt zuordnen» opens the phase 3 «Neues Produkt» dialog without place and amount (name, category,
  «Code merken»); the code is then counted under the name (into «Gefunden» or «Neu»). «Ignorieren» drops it.
- Apply («Inventur abschliessen»): the restock list first (last restock list, else the only list, else the restock
  dialog ONCE for the whole batch, «+ Neue Einkaufsliste» there is the only way a list is created; closing it writes
  nothing), then the item writes (counts, re-opened, new items, used up items, restock copies via `restockCopy`, skipped
  when the name is open on the list). All or nothing: an error takes the written part back and keeps the session. One
  undo toast (8 s) restores every touched item (inverse patches), removes created items and copies and brings the session
  back. A list created by «+ Neue Einkaufsliste» stays (like the restock action).
- Shared places: normal item writes; two Inventuren of the same place at once are not coordinated, the last apply wins
  per item (no locking, as planned).

### 4.8 Settings

Section «Scannen» in `#/settings` (`preferences.scan`): «Ton» (on), «Vibration» (on, hidden on iOS), «Kamera» (device:
auto / list of cameras, `shoppinglist.scan-camera`), «Unbekannte Codes bei Open Food Facts nachschlagen» (off, phase 6,
with the privacy text), hint «Bluetooth-/USB-Scanner funktionieren wie eine Tastatur» and a link to the codes
(«Produkte» page filter «Mit Code»).

As implemented (phases 2 and 6): the fieldset «Barcode-Scanner» has «USB- und Bluetooth-Scanner» (`scan_wedge`),
«Ton beim Scannen» (`scan_sound`, vibration follows the device), «Unbekannte Codes bei Open Food Facts nachschlagen»
(`preferences.code_lookup`, default off, per user, synced like the other preferences, explanation «Schlägt für einen
Code, den die App noch nicht kennt, einen Namen vor. Es wird nur der Code von unserem Server gesendet.») and the
attribution «Daten: Open Food Facts (ODbL). Die Codes der Standardprodukte stammen ebenfalls von Open Food Facts.» with
links. No camera choice or codes link in the settings (the scan dialog switches cameras).

## 5. Sync, offline, security, privacy

- Sync: one new collection (3.3); conflicts by `version` like the catalog; dedupe on the server (3.3); household
  visibility by replication identifier reset (3.4). Products, items and lists are unchanged; renaming hooks on the
  client and in `ProductResource`/`StoreResource` for old clients.
- Offline: scanning, resolving, all flows and the Inventur are local (RxDB + localStorage); wasm and chunk precached
  (2.4). Online only: Open Food Facts suggestions.
- Old cached clients: unaffected (unknown collection, no changed fields). New clients against an old server (deploy
  order): the `productcodes` pull answers 404 → the replication of that collection stays in error/retry and the rest
  works; deploy server first as usual.
- Security: camera only while the dialog is visible; no frames are stored or uploaded; scanned text is untrusted (shown
  with `x-text`, never `x-html`, never followed as a link; only GS1 Digital Link GTIN extraction); server validates
  every field, own rows only, limits per user; the lookup endpoint takes only digits with a valid check digit (no SSRF
  surface: fixed host, path built from the validated GTIN).
- Privacy: codes visible to household members only (3.4); OFF lookup opt-in, server-side, only the GTIN (3.10);
  nothing about scans is logged server side beyond the normal sync. Phase 6: the lookup cache `code_lookups` stores
  GTINs and OFF's answers only, without user ids (a cached code does not tell who asked); the standard codes are the same
  for everybody and pulled by every device (they reveal nothing about a user); no user's codes are made public.

## 6. Accessibility, performance, tests

- Accessibility: every action reachable without the camera (manual entry, keyboard scanners); results in an
  `aria-live` region; buttons labelled («Licht einschalten», «Kamera wechseln», «Code scannen»); feedback never by sound
  or vibration alone (text row + colour + icon); `prefers-reduced-motion` stops the scan line animation; focus returns
  to the scan button after closing.
- Performance: lazy chunk + wasm only on first scan; centre crop, ≤ 10 detections/s, one in flight; the resolver builds a
  `Map` by code when `productcodes` change (like `categoryOf`'s resolver), so a hit is O(1); stream stopped when hidden.
- Tests:
  - PHPUnit: `GtinTest` (check digits, UPC-E expansion, padding, in-store detection; same fixture file as Vitest,
    `tests/Fixtures/barcodes.json`), `ProductCodeSyncTest` (pull of own + household codes, not of e-mail list members,
    read-only foreign rows, dedupe of live duplicates, validation, rename of a product/shop updates codes, limit, user
    deletion), `CodeLookupTest` (`Http::fake` of Open Food Facts: cache, 404, 429, User-Agent, opt-in, in-store codes
    refused).
  - Vitest: `barcodes.test.js` (normalisation, check digits, Digital Link parsing), `code-resolver.test.js` (tiers,
    shop scope, ambiguity, own over household), `wedge.test.js` (burst timing with fake timers), `scan-flows.test.js`
    (pantry +1/−1/reopen, shopping counters, `inventoryDiff`), `db-migration.test.js`/`schemas.test.js` extended for the
    new collection.
  - Browser: Playwright with Chromium flags `--use-fake-ui-for-media-stream --use-fake-device-for-media-stream
    --use-file-for-fake-video-capture=tests/Fixtures/scan/ean13.y4m` (a y4m/mjpeg clip of a printed EAN-13, generated
    once with ffmpeg from a PNG): opens a place, scans, checks the item. Headless Chromium on Linux has no native
    detector, so this covers the ponyfill path; the native path is checked manually (Android, macOS Chrome).
    **Playwright is not installed in the project (no e2e setup today)** → needs Benjamin's OK as a dev dependency
    (question 3); alternative: the same flags with the OpenClaw browser for a manual run.
  - Device checks (phase 2 exit): iPhone Safari tab and home screen app (prompt behaviour, torch), cheap Android
    Chrome (decode time, autofocus), Firefox Android (ponyfill), one Bluetooth HID scanner on iOS and Android.

## 7. Phases

| # | Content | Effort | Ships alone? |
|---|---|---|---|
| 1 | `product_codes` table, `ProductCodeResource`, RxDB `productcodes`, household visibility, `barcodes.js`/`Gtin`, resolver, codes in the product/item dialogs by typing, find by code in `#/products`, keyboard-wedge scanners, renaming hooks. `store`/`match` columns included (no later schema bump) | M (4–5 d) | Yes: useful with a Bluetooth scanner and for preparing codes |
| 2 | Camera scanner: `barcode-detector` ponyfill + native, wasm precache, scan dialog (single-shot), torch/zoom/camera switch, permission states, «Code scannen» in product dialogs and searches, device checks | M (4–5 d) | Yes (needs the package OK) — **implemented 2026-12-13** except the real-device checks |
| 3 | Vorrat: continuous scan, «Einlagern»/«Aufbrauchen», «Neues Produkt», undo, entry points | M (3–4 d) | Yes — **implemented 2026-12-13** |
| 4 | Shopping: «Einkauf», counters, not on the list, «Mit offenem Eintrag verbinden», ambiguity dialog, current shop chip | M (3–4 d) | Yes — **implemented 2026-12-13** |
| 5 | Inventur: session, diff, apply with undo, «kein Code» handling | L (5–7 d) | Yes, after 3 — **implemented 2026-12-13** |
| 6 | Shop coupling refinements (in-store prompts, `prefix7` for weighed goods after checking real labels) + Open Food Facts opt-in lookup (endpoint, cache, setting, attribution) + standard product codes from Open Food Facts (decision 4) | L | Independent parts — **implemented 2026-12-13** except `prefix7` (TODO, 3.6) |

Total ≈ 23–30 developer days. Order: 1 → 2 → 3 → 4 → 5; 6 any time after 3. Playwright setup (if OK) ≈ 1 d in phase 2.
Every phase: `AGENTS.md` section «Barcode scanning», translations `lang/de_CH.json`, tests above.

### Phase 6 notes (2026-12-13)

- Lookup (3.10), standard codes (3.9), in-store shop in the Vorrat/Inventur «Neues Produkt» (3.6) as described there.
- Tests: `CodeLookupTest` (validation, verified users, per-user throttle without opt-in enforcement, cache hit/miss,
  not found 7 days, 404/status 0/nameless, 503/429/timeout 5 minutes and asked again, server-wide limit of 10/min not
  cached, User-Agent and only the GTIN, locale pick, prune), `StandardCodesTest` (migration imports the reviewed CSV
  without skipped rows, importer idempotent/dry run/invalid rows/update/delete/restore with versions, pull for every
  user incl. tombstones, pushes refused, older clients: `productcodes` unchanged, preferences without `code_lookup`),
  Vitest `code-lookup.test.js`, `code-resolver.test.js` (standard tier last), `product-codes.test.js`
  (`standardCodeRows`, search), `product-codes-area.test.js` (scan lookup, dialog rows, Inventur rule, `suggestCode`),
  `db-replication.test.js` (pull only), `schemas.test.js`, `prefs.test.js`, `pantry-scan.test.js` (`inStoreShop`),
  Python `scripts/tests` (extract, mapping rules, top 5, brands), e2e `tests/e2e/barcode-lookup.mjs`
  (`npm run test:e2e:lookup`: lookup intercepted in the browser).
- Open: `prefix7` (question 6), real-device checks (phase 2 list), a periodic refresh of the standard codes (rerun the
  script, new migration) and Benjamin's review of the report (borderline mappings, unmatched standard products).

## 8. Open questions for Benjamin (with recommended defaults)

1. **Who sees a user's codes?** Default: own + members of the user's households (not e-mail list members, not public).
2. **Package `barcode-detector`** (MIT; ZXing-C++ Apache-2.0; ≈ 1 MB wasm precached, ≈ 350–450 KB download, loaded on
   first scan) OK to install? Default: yes, pinned version, wasm self-hosted.
3. **Playwright** as dev dependency for fake-camera browser tests? Default: yes, own script, not in the deploy
   workflow; otherwise manual browser checks only.
4. **Open Food Facts lookup** wanted? Default: yes, phase 6, opt-in per user, via our server, only the GTIN sent.
5. **Shop coupling**: codes valid everywhere, in-store codes (`2…`) automatically bound to the current shop? Default: yes.
6. **Weighed goods** (price in the code): match by prefix + item number per shop, only after checking real labels of
   Migros/Coop/Denner? Default: yes, phase 6; until then «unknown → pick the product».
7. **Shopping, scanned product not on the list**: add as done automatically or only on tap? Default: only on tap
   («Hinzufügen (erledigt)» / «Ignorieren»).
8. **Inventur, missing items**: mark used up (undoable) or delete? Default: used up, ticked suggestion, user confirms.
9. **Vorrat «+1»** for items with weight/volume units (1 l Milch): ask (+1 l / new entry) or always +1 piece? Default:
   ask in the result row; piece-like units count silently.
10. **Feedback defaults**: beep on, vibration on, continuous mode in Vorrat/Einkauf/Inventur, single-shot for product
    codes and searches? Default: yes.
