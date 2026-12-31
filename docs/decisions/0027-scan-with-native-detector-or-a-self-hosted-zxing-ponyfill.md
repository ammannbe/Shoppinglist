# 0027 – Scan with the native BarcodeDetector or the self-hosted, pinned ZXing ponyfill

- Status: accepted
- Date: 2026-12-13
- Source: `docs/barcode-scanning-plan.md` «Decisions» (decision 2) and sections 2.1–2.4, commit `7878039` ("Barcode scanning phase 2 …"), `AGENTS.md` «Barcode scanning» (Camera scanner, Offline). Reconstructed on 2026-12-31 from git history and project docs.

## Context

The native `BarcodeDetector` works only in Chrome on Android, macOS and ChromeOS; iOS has it behind a preference, Firefox not at all.

## Decision

`chooseDetector` takes the native detector when it reads all required formats, otherwise the lazily imported `barcode-detector/ponyfill` (ZXing-C++ as WebAssembly) with the wasm served from our build and precached (`prepareZXingModule` before the first `new BarcodeDetector()`), never the package's jsDelivr default. `barcode-detector` 3.2.6 and `playwright-core` 1.66.0 (dev, fake-camera e2e) are pinned to exact versions (Benjamin's OK, decision 2). Typing and keyboard-wedge scanners always work without a camera.

## Alternatives considered

- `@zxing/browser` – pure JS port, slower, weaker on 1D at angles. `html5-qrcode` – maintenance mode. `quagga2` – 1D only. `qr-scanner`, `jsqr` – QR only.
- `zxing-wasm` directly in a Worker – kept as fallback if low-end phones need it; not measured yet.

## Consequences

The wasm hash must match the JS glue: update only by bumping `barcode-detector` and rebuilding. Precache grew to ~2 MB. Real-device checks (iOS permissions, torch, low-end Android) are still open.
