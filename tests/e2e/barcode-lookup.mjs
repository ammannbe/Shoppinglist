#!/usr/bin/env node
// End-to-end check of barcode scanning phase 6 (docs/barcode-scanning-plan.md): the Open Food Facts suggestion of the
// «Neues Produkt» dialog and the public standard product codes, with the fake camera of fake-camera.mjs. Not part of
// `npm test`. Never calls Open Food Facts: the app's `/codes/lookup/*` requests are intercepted in the browser and
// answered with a fixed suggestion (the server's Http::fake cannot reach a browser test).
//
// Runs on the host against the running DDEV site, like barcode-pantry.mjs:
//   node tests/e2e/barcode-lookup.mjs [--viewport 390x800] [--screenshots <dir>]
// Environment: E2E_BASE_URL, E2E_EMAIL, E2E_PASSWORD / E2E_PASSWORD_FILE, CHROMIUM, E2E_SINGLE_PROCESS.
// Creates the place «E2E Ort L<time>» and the own product «E2E Vollmilch L<time> 1 l» with a code, turns the setting
// on for the run and deletes / restores everything again.
//
// Steps: settings «Barcode-Scanner» (opt-in + ODbL attribution) → unknown code in the Vorrat → «Vorschlag: …
// [Übernehmen]» with «Daten: Open Food Facts (ODbL)» → the name is filled, the category guessed by the app →
// added; a standard code (database/data/standard-product-codes.csv) resolves to its standard product without any
// lookup; setting off → no line, no request; offline → no line, no request; the product dialog of the standard
// product lists the code as «Standard · <brand>»; an in-store code is never looked up and asks for its shop.

import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { fakeCamera } from './fake-camera.mjs';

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

const STAMP = new Date().toISOString().slice(11, 19).replaceAll(':', '');
const PLACE = `E2E Ort L${STAMP}`;
const SUGGESTED = `E2E Vollmilch L${STAMP} 1 l`;

function ean13(twelve) {
    const sum = [...twelve].reverse().reduce((total, digit, index) => total + Number(digit) * (index % 2 === 0 ? 3 : 1), 0);
    return `${twelve}${(10 - (sum % 10)) % 10}`;
}
const now = String(Date.now());
const UNKNOWN = ean13(`761${now.slice(-9)}`);
const UNKNOWN_OFF = ean13(`762${now.slice(-9)}`);
const UNKNOWN_OFFLINE = ean13(`763${now.slice(-9)}`);
// In-store code (prefix 2x: weighed goods, shop labels).
const IN_STORE = ean13(`21${now.slice(-10)}`);

// A standard code of «Butter» from the reviewed CSV (the dev database imports it with the migrations).
const STANDARD = readFileSync(new URL('../../database/data/standard-product-codes.csv', import.meta.url), 'utf8')
    .split('\n').slice(1).map((line) => line.split(',')).find(([, name]) => name === 'Butter');
const [STANDARD_EAN, STANDARD_NAME, STANDARD_BRAND] = STANDARD;
const STANDARD_TOTAL = readFileSync(new URL('../../database/data/standard-product-codes.csv', import.meta.url), 'utf8').trim().split('\n').length - 1;

let failures = 0;
function check(condition, message) {
    console.log(`${condition ? '✓' : '✗'} ${message}`);
    if (!condition) failures++;
}

async function shot(page, name, locator = null) {
    if (!SHOTS) return;
    await mkdir(SHOTS, { recursive: true });
    const path = join(SHOTS, `barcode6-${WIDTH}-${name}.png`);
    await (locator ? locator.screenshot({ path }) : page.screenshot({ path }));
}

const camera = (page, settings) => page.evaluate((values) => Object.assign(window.__fakeCamera, { mode: 'ean', ean: '', svg: '', delay: 0, features: false, ...values }), settings);
const waitState = (page, states, timeout = 15000) => page.waitForFunction(
    (wanted) => wanted.includes(document.querySelector('[data-scan-dialog]')?.dataset.state), states, { timeout },
);
const firstRow = (page) => page.locator('[data-scan-rows] > li').first();
async function chooseView(page, prefix) {
    const value = await page.evaluate((text) => [...document.querySelectorAll('.view-switcher select option')]
        .find((option) => option.textContent.trim().startsWith(text))?.value ?? null, prefix);
    if (!value) throw new Error(`no view «${prefix}»`);
    await page.locator('.view-switcher select:visible').selectOption(value);
}
async function createViaSwitcher(page, actionLabel, name) {
    await page.locator('.view-switcher select:visible').selectOption({ label: actionLabel });
    const dialog = page.locator('dialog[open]').filter({ has: page.locator('input[x-model="naming.value"]') });
    await dialog.locator('input').fill(name);
    await dialog.locator('input').press('Enter');
    await dialog.waitFor({ state: 'detached' }).catch(() => {});
    await page.waitForFunction((text) => [...document.querySelectorAll('.view-switcher select option:checked')].some((option) => option.textContent.startsWith(text)), name, { timeout: 5000 });
}
async function deleteShown(page) {
    await page.locator('.view-switcher:visible button[aria-label^="Menü für"]').click();
    await page.getByRole('menuitem', { name: 'Löschen' }).or(page.getByRole('button', { name: 'Löschen' })).first().click();
}
const setLookup = (page, value) => page.evaluate((on) => window.Alpine.store('prefs').set('code_lookup', on), value);
/** Shows a code to the camera after a blank pause (the dialog ignores a code it has just seen). */
async function showCode(page, ean) {
    await camera(page, { mode: 'blank' });
    await page.waitForTimeout(2300);
    await camera(page, { ean });
}
/** The «Neues Produkt» dialog of an unknown code; returns whether the suggestion line appeared within `wait` ms. */
async function newProductDialog(page, wait) {
    const dialog = page.locator('dialog[data-scan-product-dialog][open]');
    await dialog.waitFor({ timeout: 20000 });
    const line = await dialog.locator('[data-scan-suggestion]').waitFor({ timeout: wait }).then(() => true).catch(() => false);

    return { dialog, line };
}

const profile = await mkdtemp(join(tmpdir(), 'shoppinglist-e2e-'));
const context = await chromium.launchPersistentContext(profile, {
    viewport: { width: WIDTH, height: HEIGHT }, ignoreHTTPSErrors: true, locale: 'de-CH', serviceWorkers: 'block',
    executablePath: process.env.CHROMIUM ?? '/usr/bin/chromium',
    headless: true,
    args: [
        `--host-resolver-rules=MAP ${HOST} 127.0.0.1`, '--ignore-certificate-errors', '--autoplay-policy=no-user-gesture-required',
        '--disable-gpu', '--disable-software-rasterizer', '--disable-dev-shm-usage', '--renderer-process-limit=1',
        '--disable-site-isolation-trials', '--disable-features=site-per-process,IsolateOrigins,Translate,MediaRouter',
        '--disable-extensions', '--mute-audio', '--js-flags=--max-old-space-size=192', '--enable-low-end-device-mode',
        '--num-raster-threads=1', '--disable-background-networking',
        ...(process.env.E2E_SINGLE_PROCESS ? ['--single-process', '--no-zygote'] : []),
    ],
});
await context.addInitScript(fakeCamera);
const page = context.pages()[0] ?? await context.newPage();
page.on('pageerror', (error) => console.log(`page error: ${error.message}`));
page.on('dialog', (dialog) => dialog.accept());

// The lookup is answered in the browser: Open Food Facts (and even our server's lookup) are never asked.
const lookups = [];
await page.route('**/codes/lookup/*', (route) => {
    lookups.push(new URL(route.request().url()).pathname);
    route.fulfill({
        json: {
            code: `0${UNKNOWN}`, status: 'found', source: 'Open Food Facts', license: 'ODbL', url: `https://world.openfoodfacts.org/product/${UNKNOWN}`,
            suggestion: { name: SUGGESTED, label: `${SUGGESTED} (E2E Marke)`, product_name: `E2E Vollmilch L${STAMP}`, brand: 'E2E Marke', quantity: '1 l' },
        },
    });
});

let lookupBefore = null;
try {
    await page.goto(`${BASE}/login`);
    await page.fill('input[name=email]', EMAIL);
    await page.fill('input[name=password]', PASSWORD);
    await Promise.all([page.waitForURL((url) => url.pathname === '/'), page.locator('form[action$="/login"] button[type=submit]').click()]);
    console.log('  logged in');

    // 1. Settings «Barcode-Scanner»: the opt-in (off by default) and the attribution. After `/me` (it sets the
    // account's settings on the device).
    await page.waitForFunction(() => Boolean(window.Alpine?.store('sync')?.user), null, { timeout: 15000 });
    await page.goto(`${BASE}/#/settings`);
    const toggle = page.locator('[data-code-lookup]');
    await toggle.waitFor();
    lookupBefore = await toggle.isChecked();
    const scanner = page.locator('[data-settings-scanner]');
    const settingsText = await scanner.textContent();
    check(settingsText.includes('Unbekannte Codes bei Open Food Facts nachschlagen') && settingsText.includes('Es wird nur der Code von unserem Server gesendet'), 'setting «Unbekannte Codes bei Open Food Facts nachschlagen» with the privacy text');
    check(settingsText.includes('Open Food Facts') && settingsText.includes('ODbL') && settingsText.includes('Standardprodukte'), 'attribution «Daten: Open Food Facts (ODbL)» for lookups and standard codes');
    if (!lookupBefore) await toggle.check();
    check(await page.evaluate(() => window.Alpine.store('prefs').code_lookup === true), 'setting turned on');
    await scanner.scrollIntoViewIfNeeded();
    await shot(page, '01-settings', scanner);

    // The public standard codes are synced to the device (pull only).
    await page.waitForFunction((total) => (window.Alpine?.store('data')?.standardcodes?.length ?? 0) >= total, STANDARD_TOTAL, { timeout: 30000 }).catch(() => {});
    const standardCount = await page.evaluate(() => window.Alpine.store('data').standardcodes.length);
    check(standardCount === STANDARD_TOTAL, `all standard codes synced to the device (${standardCount} of ${STANDARD_TOTAL})`);
    check(await page.evaluate(() => window.Alpine.store('prefs').code_lookup === true), 'setting still on after the sync');

    // A place of this run.
    await page.goto(`${BASE}/#/pantry`);
    await page.locator('.view-switcher select:visible').waitFor();
    await createViaSwitcher(page, 'Neuer Ort …', PLACE);
    await page.evaluate(() => localStorage.setItem('shoppinglist.pantry-scan-mode', 'stock'));

    // 2. Unknown code → «Neues Produkt» with the suggestion line → «Übernehmen» → added.
    await camera(page, { ean: UNKNOWN });
    await page.locator('[data-pantry-scan]').click();
    const first = await newProductDialog(page, 8000);
    check(first.line, 'suggestion line shown in «Neues Produkt»');
    if (!first.line) {
        console.log('  debug', JSON.stringify({ lookups, state: await page.evaluate(() => ({
            prefs: window.Alpine.store('prefs').code_lookup, online: window.Alpine.store('sync').online, user: Boolean(window.Alpine.store('sync').user), nav: navigator.onLine,
        })) }));
    }
    const line = first.dialog.locator('[data-scan-suggestion]');
    const lineText = (await line.textContent()).replace(/\s+/g, ' ');
    check(lineText.includes(`Vorschlag: ${SUGGESTED} (E2E Marke)`), `«Vorschlag: ${SUGGESTED} (E2E Marke)»`);
    check(lineText.includes('Daten: Open Food Facts (ODbL)'), 'attribution «Daten: Open Food Facts (ODbL)» in the dialog');
    check(lookups.length === 1 && lookups[0] === `/codes/lookup/0${UNKNOWN}`, `one lookup through our server, only the GTIN (${lookups.join(', ')})`);
    check(await first.dialog.locator('[data-scan-product-name]').inputValue() === '', 'nothing filled in before «Übernehmen»');
    await shot(page, '02-suggestion');
    await line.getByRole('button', { name: 'Übernehmen' }).click();
    check(await first.dialog.locator('[data-scan-product-name]').inputValue() === SUGGESTED, '«Übernehmen» fills the name field');
    check(await first.dialog.locator('[data-scan-product-category]').inputValue() === 'dairy', 'category guessed by the app (Milchprodukte), not taken from Open Food Facts');
    check((await line.textContent()).includes('Übernommen'), 'line shows «Übernommen»');
    await first.dialog.locator('[data-scan-product-name]').evaluate((input) => input.blur());
    await shot(page, '03-taken-over');
    await first.dialog.getByRole('button', { name: 'Hinzufügen' }).click();
    await page.locator('[data-scan-row=add]').waitFor({ timeout: 10000 });
    check((await firstRow(page).textContent()).includes(`${SUGGESTED} neu in «${PLACE}»`), 'added to the place under the taken name');
    await waitState(page, ['scanning']);

    // The code now resolves locally: no second lookup.
    await showCode(page, UNKNOWN);
    await page.waitForFunction(() => document.querySelector('[data-scan-rows] > li')?.dataset.scanRow === 'increment', null, { timeout: 15000 }).catch(() => {});
    check((await firstRow(page).textContent()).includes('+1 → 2') && lookups.length === 1, 'the assigned code resolves from the local database (+1, no lookup)');

    // 3. A standard code: resolved to the standard product, no dialog, no lookup.
    await showCode(page, STANDARD_EAN);
    await page.waitForFunction((name) => document.querySelector('[data-scan-rows] > li')?.textContent.includes(name), STANDARD_NAME, { timeout: 15000 }).catch(() => {});
    const standardRow = (await firstRow(page).textContent()).replace(/\s+/g, ' ');
    check(standardRow.includes(`${STANDARD_NAME} neu in «${PLACE}»`) && lookups.length === 1, `standard code ${STANDARD_EAN} → «${STANDARD_NAME}» without lookup (${standardRow.trim()})`);
    check(await page.locator('dialog[data-scan-product-dialog][open]').count() === 0, 'no «Neues Produkt» for a standard code');
    await shot(page, '04-standard-code');

    // 4. Setting off: no line, no request.
    await setLookup(page, false);
    await showCode(page, UNKNOWN_OFF);
    const off = await newProductDialog(page, 2500);
    check(!off.line && lookups.length === 1, 'setting off: no suggestion line, nothing asked');
    await off.dialog.getByRole('button', { name: 'Abbrechen' }).click();
    await waitState(page, ['scanning']);

    // 5. Offline (setting on again): no line, no request.
    await setLookup(page, true);
    await context.setOffline(true);
    await showCode(page, UNKNOWN_OFFLINE);
    const offline = await newProductDialog(page, 2500);
    check(!offline.line && lookups.length === 1, 'offline: no suggestion line, nothing asked');
    await shot(page, '05-offline-no-line');
    await offline.dialog.getByRole('button', { name: 'Abbrechen' }).click();
    await context.setOffline(false);
    await waitState(page, ['scanning']);

    // 6. An in-store code: never looked up, the dialog asks for the shop it applies to (plan 3.6).
    await showCode(page, IN_STORE);
    const inStore = await newProductDialog(page, 2500);
    check(!inStore.line && lookups.length === 1, 'in-store code: no lookup, no suggestion line');
    check(await inStore.dialog.locator('[data-scan-product-store]').isVisible(), 'in-store code: «Gilt: Überall | Nur bei <Laden>» shown');
    check((await inStore.dialog.textContent()).includes('Ladeninterner Code'), 'in-store hint shown while «Überall» is chosen');
    await shot(page, '07-in-store-shop');
    await inStore.dialog.getByRole('button', { name: 'Abbrechen' }).click();
    await page.locator('[data-scan-dialog] .dialog-footer button').click();
    await waitState(page, ['closed']);

    // 7. The product dialog of the standard product shows the code as «Standard · <brand>».
    await page.goto(`${BASE}/#/products`);
    await page.locator('input[x-model="catalogSearch"]').fill(STANDARD_EAN.slice(0, 10));
    const product = page.getByRole('button', { name: `Codes von ${STANDARD_NAME}`, exact: true }).first();
    await product.waitFor({ timeout: 5000 }).catch(() => {});
    check(await product.count() > 0, `search by a standard code finds «${STANDARD_NAME}»`);
    await product.click();
    const productDialog = page.locator('dialog[data-product-dialog][open]');
    await productDialog.waitFor();
    const standardCode = productDialog.locator('[data-code-standard]', { hasText: STANDARD_EAN });
    const codeText = (await standardCode.first().innerText().catch(() => '')).replace(/\s+/g, ' ');
    check(codeText.includes('Standard') && (!STANDARD_BRAND || codeText.includes(STANDARD_BRAND)), `product dialog: «${codeText.trim()}»`);
    check(await standardCode.locator('button:visible').count() === 0 && await standardCode.locator('select').count() === 0, 'standard code read only (no ✕, no shop select)');
    await shot(page, '06-product-dialog-standard');
    await productDialog.getByRole('button', { name: 'Schliessen' }).last().click();
} finally {
    try {
        await context.setOffline(false);
        await page.goto('about:blank');
        await page.goto(`${BASE}/#/pantry`);
        await page.locator('.view-switcher select:visible').waitFor();
        await chooseView(page, PLACE).then(() => deleteShown(page)).catch((error) => console.log(`  place: ${error.message}`));
        await page.waitForTimeout(6000);
        // The own product of the suggestion with its code.
        await page.goto(`${BASE}/#/products`);
        await page.locator('input[x-model="catalogSearch"]').fill(SUGGESTED);
        const button = page.getByRole('button', { name: SUGGESTED }).first();
        await button.waitFor({ timeout: 3000 }).catch(() => {});
        if (await button.count()) {
            await button.click({ button: 'right' });
            await page.getByRole('menuitem', { name: 'Löschen' }).or(page.getByRole('button', { name: 'Löschen' })).first().click();
            await page.waitForTimeout(7000);
        }
        check(await page.getByRole('button', { name: SUGGESTED }).count() === 0, 'test product (and its code) removed');
        if (lookupBefore !== null) await setLookup(page, lookupBefore);
        await page.waitForTimeout(1000);
        check(await page.evaluate(() => window.Alpine.store('prefs').code_lookup) === lookupBefore, `setting restored (${lookupBefore})`);
    } catch (error) {
        console.log(`cleanup failed: ${error.message}`);
        failures++;
    }
    await context.close().catch(() => {});
    await rm(profile, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
