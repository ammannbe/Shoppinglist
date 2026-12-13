#!/usr/bin/env node
// End-to-end check of the camera scanner (docs/barcode-scanning-plan.md phase 2) with a fake camera: a canvas
// `captureStream()` replaces `getUserMedia` and shows a real EAN-13 (bars drawn from the EAN encoding below) or a
// GS1 Digital Link QR code (drawn by zxing-wasm's writer, part of the installed `barcode-detector` dependency), so
// the real decoder (headless Chromium on Linux: the ponyfill, ZXing-C++ wasm) reads it. Not part of `npm test`.
//
// Runs on the host (the DDEV web container has no Chromium), against the running DDEV site:
//   npm run test:e2e        (or: node tests/e2e/barcode-scan.mjs [--viewport 390x800] [--screenshots <dir>])
// Environment: E2E_BASE_URL (https://shoppinglist.ddev.site), E2E_EMAIL (test@shoppinglist.ddev.site),
// E2E_PASSWORD or E2E_PASSWORD_FILE (/tmp/shoppinglist-test-pw), CHROMIUM (/usr/bin/chromium), E2E_CDP_URL (optional:
// connect to a running Chromium instead, e.g. when the machine has little memory: Chromium + the app need ~700 MB).
// It creates the product «E2E Scan <time>» for the test user, adds two codes by scanning and deletes both again.

import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { prepareZXingModule, writeBarcode } from 'zxing-wasm/writer';
import { fakeCamera } from './fake-camera.mjs';

const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const option = (name, fallback = null) => {
    const index = args.indexOf(`--${name}`);
    return index >= 0 ? args[index + 1] : fallback;
};

const BASE = process.env.E2E_BASE_URL ?? 'https://shoppinglist.ddev.site';
const EMAIL = process.env.E2E_EMAIL ?? 'test@shoppinglist.ddev.site';
const PASSWORD = process.env.E2E_PASSWORD ?? readFileSync(process.env.E2E_PASSWORD_FILE ?? '/tmp/shoppinglist-test-pw', 'utf8').trim();
const [WIDTH, HEIGHT] = option('viewport', '390x800').split('x').map(Number);
const SHOTS = option('screenshots');
const HOST = new URL(BASE).hostname;

const EAN = '4006381333931';
const QR_GTIN = '5901234123457';
const PRODUCT = `E2E Scan ${new Date().toISOString().slice(11, 19).replaceAll(':', '')}`;

let failures = 0;
function check(condition, message) {
    console.log(`${condition ? '✓' : '✗'} ${message}`);
    if (!condition) failures++;
}

async function shot(page, name) {
    if (!SHOTS) return;
    await mkdir(SHOTS, { recursive: true });
    await page.screenshot({ path: join(SHOTS, `barcode2-${WIDTH}-${name}.png`) });
}

// GS1 Digital Link QR code, drawn by ZXing's writer (Node, the wasm of the installed package).
prepareZXingModule({ overrides: { wasmBinary: readFileSync(require.resolve('zxing-wasm/writer/zxing_writer.wasm')) } });
const { svg: QR_SVG, error } = await writeBarcode(`https://id.gs1.org/01/0${QR_GTIN}`, { format: 'QRCode', scale: 8 });
if (error) throw new Error(`QR writer: ${error}`);

const camera = (page, settings) => page.evaluate((values) => Object.assign(window.__fakeCamera, { mode: 'ean', ean: '', svg: '', delay: 0, features: false, ...values }), settings);
const dialogState = (page) => page.evaluate(() => document.querySelector('[data-scan-dialog]')?.dataset.state ?? null);
const waitState = (page, states, timeout = 15000) => page.waitForFunction(
    (wanted) => wanted.includes(document.querySelector('[data-scan-dialog]')?.dataset.state), states, { timeout },
);
const SEARCH = 'input[x-model="catalogSearch"]';
const productDialog = (page) => page.locator('dialog[data-product-dialog][open]');
const codeRow = (page, display) => productDialog(page).locator('[data-code-row]', { hasText: display });

// Own Chromium with a temporary profile (the offline step starts it again with the same profile: service worker,
// caches, login and the local database stay, the memory of the first part is freed). E2E_CDP_URL: use a running
// Chromium instead (e.g. http://127.0.0.1:9222) in its own context; the host must resolve the site there (ddev.site
// does) and the context accepts the certificate, but Chromium refuses service workers on an untrusted certificate
// without --ignore-certificate-errors, so the offline step needs a trusted certificate (mkcert CA) in that mode.
const profile = await mkdtemp(join(tmpdir(), 'shoppinglist-e2e-'));
const contextOptions = { viewport: { width: WIDTH, height: HEIGHT }, ignoreHTTPSErrors: true, locale: 'de-CH', serviceWorkers: 'allow' };
const cdnRequests = [];
let browser = null;
let context = null;
let page = null;

async function start() {
    if (process.env.E2E_CDP_URL) {
        browser = await chromium.connectOverCDP(process.env.E2E_CDP_URL);
        context = await browser.newContext(contextOptions);
    } else {
        context = await chromium.launchPersistentContext(profile, {
            ...contextOptions,
            executablePath: process.env.CHROMIUM ?? '/usr/bin/chromium',
            headless: true,
            args: [
                `--host-resolver-rules=MAP ${HOST} 127.0.0.1`, '--ignore-certificate-errors', '--autoplay-policy=no-user-gesture-required',
                // Small footprint (CI boxes, agents with a memory budget): one renderer, no GPU work.
                '--disable-gpu', '--disable-software-rasterizer', '--disable-dev-shm-usage', '--renderer-process-limit=1',
                '--disable-site-isolation-trials', '--disable-features=site-per-process,IsolateOrigins,Translate,MediaRouter',
                '--disable-extensions', '--mute-audio', '--js-flags=--max-old-space-size=192', '--enable-low-end-device-mode',
                '--num-raster-threads=1', ...(process.env.E2E_SINGLE_PROCESS ? ['--single-process', '--no-zygote'] : []),
            ],
        });
    }
    context.on('request', (request) => { if (/jsdelivr|unpkg|cdn\./i.test(request.url())) cdnRequests.push(request.url()); });
    await context.addInitScript(fakeCamera);
    await newPage();
}

async function newPage() {
    page = context.pages()[0] ?? await context.newPage();
    page.on('pageerror', (error) => console.log(`page error: ${error.message}`));
    // «Dieser Code gehört zu …, umhängen?» (a leftover product of an aborted run has the code): yes.
    page.on('dialog', (dialog) => dialog.accept());
}

/** A fresh browser on the same profile (CDP: a fresh page). */
async function restart() {
    if (process.env.E2E_CDP_URL) {
        await page.close();
        await newPage();
        return;
    }
    await context.close();
    await start();
}

async function stop() {
    await context?.close().catch(() => {});
    await rm(profile, { recursive: true, force: true });
}

await start();

try {
    // Login (Fortify) and wait for the app and its service worker.
    await page.goto(`${BASE}/login`);
    await page.fill('input[name=email]', EMAIL);
    await page.fill('input[name=password]', PASSWORD);
    await Promise.all([page.waitForURL((url) => url.pathname === '/'), page.locator('form[action$="/login"] button[type=submit]').click()]);
    console.log('  logged in');
    await page.waitForFunction(() => navigator.serviceWorker.ready.then(() => true), null, { timeout: 30000 });
    if (!(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)))) await page.reload();
    check(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)), 'service worker controls the page');

    // A product to scan codes into.
    await page.goto(`${BASE}/#/products`);
    await page.fill('input[placeholder="Neues Produkt"]', PRODUCT);
    await page.press('input[placeholder="Neues Produkt"]', 'Enter');
    await page.getByRole('button', { name: `«${PRODUCT}» bearbeiten` }).or(page.getByRole('button', { name: PRODUCT })).first().click();
    await productDialog(page).waitFor();

    // 1. EAN-13 by camera: loading state first (slow camera), then scanning, the hit, the code in the product.
    await camera(page, { ean: EAN, delay: 1200 });
    await productDialog(page).locator('[data-scan-code]').click();
    await waitState(page, ['loading']);
    await shot(page, '01-loading');
    await waitState(page, ['scanning', 'found', 'closed']);
    if (await dialogState(page) === 'scanning') await shot(page, '02-scanning');
    await waitState(page, ['found', 'closed']);
    if (await dialogState(page) === 'found') await shot(page, '03-found');
    await waitState(page, ['closed']);
    await codeRow(page, EAN).waitFor({ timeout: 5000 }).catch(() => {});
    check(await codeRow(page, EAN).count() === 1, `EAN-13 ${EAN} scanned and added to «${PRODUCT}»`);
    check((await codeRow(page, EAN).textContent()).includes('EAN-13'), 'format EAN-13 shown');
    check(await page.evaluate(() => document.querySelector('[data-scan-dialog]').dataset.detector) === 'ponyfill', 'headless Chromium on Linux uses the ponyfill (wasm)');
    await shot(page, '04-product-with-code');

    // 2. GS1 Digital Link QR code → its GTIN.
    await camera(page, { mode: 'qr', svg: QR_SVG });
    await productDialog(page).locator('[data-scan-code]').click();
    await waitState(page, ['found'], 15000).then(() => shot(page, '05-found-qr')).catch(() => {});
    await waitState(page, ['closed']);
    await codeRow(page, QR_GTIN).waitFor({ timeout: 5000 }).catch(() => {});
    check(await codeRow(page, QR_GTIN).count() === 1, `QR (GS1 Digital Link) → GTIN ${QR_GTIN} added`);
    await productDialog(page).getByRole('button', { name: 'Abbrechen' }).click();

    // 3. Search by code on #/products.
    await camera(page, { ean: EAN });
    await page.locator('[data-scan-search]').click();
    await waitState(page, ['closed']);
    const search = page.locator(SEARCH);
    await page.waitForFunction((selector) => document.querySelector(selector).value !== '', SEARCH);
    check(await search.inputValue() === EAN, 'scan in the products search searches the code');
    check(await page.getByRole('button', { name: PRODUCT }).count() >= 1, 'the product is found by its code');

    // 4. Decode rate: no code in view for 3 s.
    await camera(page, { mode: 'blank' });
    await page.locator('[data-scan-search]').click();
    await waitState(page, ['scanning']);
    await shot(page, '06-scanning-no-controls');
    check(await page.locator('[data-scan-controls]').isHidden(), 'torch, zoom and camera switch hidden without support');
    await page.waitForTimeout(3000);
    const stats = JSON.parse(await page.evaluate(() => document.querySelector('[data-scan-dialog]').dataset.stats ?? 'null'));
    console.log(`  decode rate: ${stats?.perSecond}/s, ${stats?.detections} detections, average ${stats?.averageMs} ms, max ${stats?.maxMs} ms`);
    check(stats && stats.perSecond > 0 && stats.perSecond <= 10.5, 'decode rate capped at ~10 per second');
    await page.keyboard.press('Escape');
    await waitState(page, ['closed']);

    // 5. Torch, zoom and camera switch when the camera offers them.
    await camera(page, { mode: 'blank', features: true });
    await page.locator('[data-scan-search]').click();
    await waitState(page, ['scanning']);
    await page.locator('[data-scan-controls]').waitFor();
    check(await page.locator('[data-scan-torch]').isVisible() && await page.locator('[data-scan-zoom]').isVisible() && await page.locator('[data-scan-switch]').isVisible(), 'torch, zoom and camera switch shown when supported');
    await page.locator('[data-scan-torch]').click();
    await shot(page, '07-scanning-controls');
    await page.locator('[data-scan-dialog] .dialog-footer button').click();
    await waitState(page, ['closed']);

    // 6. Unavailable camera: denied, no camera, in use, no camera API.
    for (const [mode, reason, text] of [['deny', 'denied', 'nicht erlaubt'], ['none', 'nocamera', 'keine Kamera'], ['busy', 'inuse', 'andere App']]) {
        await camera(page, { mode });
        await page.locator('[data-scan-search]').click();
        await waitState(page, ['unavailable']);
        const box = page.locator(`[data-scan-unavailable][data-reason=${reason}]`);
        check(await box.isVisible() && (await box.textContent()).includes(text), `«Kamera nicht verfügbar» (${reason})`);
        await shot(page, `08-unavailable-${reason}`);
        await page.keyboard.press('Escape');
        await waitState(page, ['closed']);
    }
    await page.evaluate(() => { navigator.mediaDevices.getUserMedia = undefined; });
    await page.locator('[data-scan-search]').click();
    await waitState(page, ['unavailable']);
    check(await page.locator('[data-scan-unavailable][data-reason=unsupported]').isVisible(), '«Kamera nicht verfügbar» without camera API');
    // Manual entry works without a camera: a wrong check digit is refused, a right one searched.
    await page.fill('#scan-manual', '4006381333932');
    const checkError = page.locator('[data-scan-dialog] [role=alert]', { hasText: 'Prüfziffer stimmt nicht' });
    check(await checkError.waitFor({ timeout: 3000 }).then(() => true, () => false), 'manual entry: wrong check digit refused');
    await shot(page, '09-manual-check-digit');
    await page.fill('#scan-manual', QR_GTIN);
    await page.press('#scan-manual', 'Enter');
    await waitState(page, ['closed']);
    await page.waitForFunction(([selector, value]) => document.querySelector(selector).value === value, [SEARCH, QR_GTIN], { timeout: 5000 }).catch(() => {});
    check(await search.inputValue() === QR_GTIN, 'manual entry searches the code');
    await page.evaluate(() => { navigator.mediaDevices.getUserMedia = window.__fakeCamera.getUserMedia; });

    const tracks = await page.evaluate(() => ({ started: window.__fakeCamera.started, stopped: window.__fakeCamera.stopped }));
    check(tracks.started > 0 && tracks.started === tracks.stopped, `every camera track stopped after closing (${tracks.stopped}/${tracks.started})`);

    // 7. Offline after the first load: the service worker serves the app, the ponyfill chunk and the wasm.
    const cached = await page.evaluate(async () => {
        const urls = [];
        for (const name of await caches.keys()) urls.push(...(await (await caches.open(name)).keys()).map((request) => request.url));
        return urls;
    });
    check(cached.some((url) => /zxing_reader-[\w-]+\.wasm/.test(url)) && cached.some((url) => /ponyfill-[\w-]+\.js/.test(url)), 'precache holds the wasm and the ponyfill chunk');
    // A fresh browser on the same profile instead of a reload (the memory of the first part is freed); offline.
    await restart();
    await context.setOffline(true);
    await page.goto(`${BASE}/#/products`);
    await page.locator('[data-scan-search]').waitFor();
    check(!(await page.evaluate(() => navigator.onLine)), 'the page is offline');
    await camera(page, { ean: EAN });
    await page.locator('[data-scan-search]').click();
    await waitState(page, ['found', 'closed'], 20000);
    await waitState(page, ['closed']);
    await page.waitForFunction(([selector, value]) => document.querySelector(selector).value === value, [SEARCH, EAN], { timeout: 5000 }).catch(() => {});
    check(await page.locator(SEARCH).inputValue() === EAN, 'scanning works offline (fresh page from the service worker: chunk and wasm precached)');
    await shot(page, '10-offline-search');
    await context.setOffline(false);

    check(cdnRequests.length === 0, `no CDN requests (${cdnRequests.length})`);
} finally {
    // Clean up: the codes and the product of this run.
    try {
        await context.setOffline(false);
        await page.goto(`${BASE}/#/products`);
        await page.locator(SEARCH).fill(PRODUCT);
        const button = page.getByRole('button', { name: PRODUCT }).first();
        if (await button.count()) {
            await button.click();
            await productDialog(page).waitFor();
            for (const display of [EAN, QR_GTIN]) {
                if (await codeRow(page, display).count()) await codeRow(page, display).getByRole('button').click();
            }
            await productDialog(page).getByRole('button', { name: 'Abbrechen' }).click();
            await button.click({ button: 'right' });
            await page.getByRole('menuitem', { name: 'Löschen' }).or(page.getByRole('button', { name: 'Löschen' })).first().click();
            // The deletion runs after the undo time; then the sync pushes it.
            await page.waitForTimeout(7000);
            await page.waitForFunction(() => !document.querySelector('[data-sync-pending]'), null, { timeout: 10000 }).catch(() => {});
            await page.waitForTimeout(2000);
        }
        check(await page.getByRole('button', { name: PRODUCT }).count() === 0, 'test product removed');
    } catch (error) {
        console.log(`cleanup failed: ${error.message}`);
        failures++;
    }
    await stop();
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
