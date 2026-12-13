#!/usr/bin/env node
// End-to-end check of the Vorrat scan flows (docs/barcode-scanning-plan.md phase 3) with the fake camera of
// fake-camera.mjs (a canvas stream with a real EAN-13, read by the real decoder). Not part of `npm test`.
//
// Runs on the host against the running DDEV site, like barcode-scan.mjs:
//   node tests/e2e/barcode-pantry.mjs [--viewport 390x800] [--screenshots <dir>]
// Environment: E2E_BASE_URL, E2E_EMAIL, E2E_PASSWORD / E2E_PASSWORD_FILE, CHROMIUM, E2E_SINGLE_PROCESS (see there);
// service workers are blocked (offline is covered there).
// Creates the place «E2E Ort <time>», the shopping list «E2E Einkauf <time>» and the product «E2E Vorrat <time>» with a
// code, and deletes all of them again.
//
// Steps: unknown code → «Neues Produkt» → added to the place with the code remembered; offline: the same code again
// → +1; «Rückgängig» of that row; mode «Aufbrauchen + Nachkaufen»: −1, then used up and on the shopping list; a
// keyboard-wedge scan in the Vorrat (mode «Einlagern», no dialog) opens the used up item again (undo toast).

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
const PLACE = `E2E Ort ${STAMP}`;
const LIST = `E2E Einkauf ${STAMP}`;
const PRODUCT = `E2E Vorrat ${STAMP}`;

/** EAN-13 with a valid check digit from 12 digits (a fresh in-store-free code per run: 761 + time). */
function ean13(twelve) {
    const sum = [...twelve].reverse().reduce((total, digit, index) => total + Number(digit) * (index % 2 === 0 ? 3 : 1), 0);
    return `${twelve}${(10 - (sum % 10)) % 10}`;
}
const EAN = ean13(`761${String(Date.now()).slice(-9)}`);

let failures = 0;
function check(condition, message) {
    console.log(`${condition ? '✓' : '✗'} ${message}`);
    if (!condition) failures++;
}

async function shot(page, name) {
    if (!SHOTS) return;
    await mkdir(SHOTS, { recursive: true });
    await page.screenshot({ path: join(SHOTS, `barcode3-${WIDTH}-${name}.png`) });
}

const camera = (page, settings) => page.evaluate((values) => Object.assign(window.__fakeCamera, { mode: 'ean', ean: '', svg: '', delay: 0, features: false, ...values }), settings);
const waitState = (page, states, timeout = 15000) => page.waitForFunction(
    (wanted) => wanted.includes(document.querySelector('[data-scan-dialog]')?.dataset.state), states, { timeout },
);
const rows = (page) => page.locator('[data-scan-rows] > li');
const firstRow = (page) => rows(page).first();
/** Shows the code again after a pause (the dialog ignores the same code for 2 s while it is seen). */
async function showAgain(page) {
    await camera(page, { mode: 'blank' });
    await page.waitForTimeout(2300);
    const before = await rows(page).count();
    await camera(page, { ean: EAN });
    await page.waitForFunction((count) => document.querySelectorAll('[data-scan-rows] > li').length > count, before, { timeout: 15000 });
}
/** Chooses an option of the view switcher by the start of its label (labels end with the open count). */
async function chooseView(page, prefix) {
    const value = await page.evaluate((text) => [...document.querySelectorAll('.view-switcher select option')]
        .find((option) => option.textContent.trim().startsWith(text) && option.offsetParent !== undefined)?.value ?? null, prefix);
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

const profile = await mkdtemp(join(tmpdir(), 'shoppinglist-e2e-'));
const context = await chromium.launchPersistentContext(profile, {
    // No service worker needed here (offline is checked by barcode-scan.mjs): its precache (≈ 2 MB with the wasm) would
    // only cost memory.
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

try {
    await page.goto(`${BASE}/login`);
    await page.fill('input[name=email]', EMAIL);
    await page.fill('input[name=password]', PASSWORD);
    await Promise.all([page.waitForURL((url) => url.pathname === '/'), page.locator('form[action$="/login"] button[type=submit]').click()]);
    console.log('  logged in');

    // A shopping list and a place of this run.
    await page.goto(`${BASE}/#/`);
    await page.locator('.view-switcher select:visible').waitFor();
    await createViaSwitcher(page, 'Neue Liste …', LIST);
    await page.goto(`${BASE}/#/pantry`);
    await page.locator('.view-switcher select:visible').waitFor();
    await createViaSwitcher(page, 'Neuer Ort …', PLACE);
    check(await page.locator('[data-pantry-scan]').isVisible(), 'scan button next to the switcher of a place');
    await shot(page, '01-place-with-scan-button');

    // 1. Unknown code, «Einlagern» → «Neues Produkt» (camera paused) → added, code remembered.
    // The mode is remembered on the device: «Einlagern» (the default) for this step.
    await page.evaluate(() => localStorage.setItem('shoppinglist.pantry-scan-mode', 'stock'));
    await camera(page, { ean: EAN });
    await page.locator('[data-pantry-scan]').click();
    await page.locator('[data-scan-session]').waitFor();
    check(await page.locator('[data-scan-mode=stock]').getAttribute('aria-pressed') === 'true', 'mode switch shown, «Einlagern» selected');
    const productDialog = page.locator('dialog[data-scan-product-dialog][open]');
    await productDialog.waitFor({ timeout: 20000 });
    check(await page.evaluate(() => document.querySelector('[data-scan-dialog]').dataset.state) === 'paused', 'camera paused while «Neues Produkt» is open');
    check((await productDialog.textContent()).includes(EAN), '«Neues Produkt» shows the code');
    check(await productDialog.locator('[data-scan-product-remember]').isChecked(), '«Code merken» on by default');
    await productDialog.locator('[data-scan-product-name]').fill(PRODUCT);
    // Close the suggestions without closing the dialog (Escape on a field without suggestions would close it).
    await productDialog.locator('[data-scan-product-name]').evaluate((input) => input.blur());
    check(await productDialog.locator('[data-scan-product-place]').inputValue() !== '', 'the shown place is preselected');
    await shot(page, '02-new-product');
    await productDialog.getByRole('button', { name: 'Hinzufügen' }).click();
    await page.locator('[data-scan-row=add]').waitFor({ timeout: 10000 });
    check((await firstRow(page).textContent()).includes(`${PRODUCT} neu in «${PLACE}»`), `row «${PRODUCT} neu in «${PLACE}»»`);
    await waitState(page, ['scanning']);
    check(true, 'camera resumed after the dialog');

    // 2.–4. offline: everything works on the local data (scanner chunk and wasm are loaded by now).
    await context.setOffline(true);
    check(!(await page.evaluate(() => navigator.onLine)), 'offline from here on (steps 2–4)');

    // 2. The same code again → known → +1.
    await showAgain(page);
    check(await firstRow(page).getAttribute('data-scan-row') === 'increment' && (await firstRow(page).textContent()).includes('+1 → 2'), 'known code → +1 → 2');
    await shot(page, '03-rows');

    // 3. «Rückgängig» of that row.
    await firstRow(page).getByRole('button', { name: 'Rückgängig' }).click();
    await page.waitForFunction(() => document.querySelector('[data-scan-rows] > li')?.dataset.undone === 'true');
    await showAgain(page);
    check((await firstRow(page).textContent()).includes('+1 → 2'), 'after «Rückgängig» the amount was 1 again (+1 → 2 once more)');

    // 4. «Aufbrauchen + Nachkaufen»: 2 → 1, then used up and on the shopping list.
    await page.locator('[data-scan-mode=use-restock]').click();
    await showAgain(page);
    check(await firstRow(page).getAttribute('data-scan-row') === 'decrement' && (await firstRow(page).textContent()).includes('−1 → 1'), 'Aufbrauchen: −1 → 1');
    await camera(page, { mode: 'blank' });
    await page.waitForTimeout(2300);
    await camera(page, { ean: EAN });
    // Several shopping lists and none used for restocking yet on this device: the list is asked (camera paused).
    const restockDialog = page.locator('dialog[open]').filter({ hasText: `«${PRODUCT}» nachkaufen auf` });
    const asked = await Promise.race([
        restockDialog.first().waitFor({ timeout: 15000 }).then(() => true),
        page.locator('[data-scan-row=use-up]').waitFor({ timeout: 15000 }).then(() => false),
    ]).catch(() => null);
    if (asked) {
        await shot(page, '04-restock-list');
        await restockDialog.first().getByRole('button', { name: LIST }).click();
    }
    await page.locator('[data-scan-row=use-up]').waitFor({ timeout: 10000 });
    const usedUp = await firstRow(page).textContent();
    check(usedUp.includes('aufgebraucht · zur Einkaufsliste') && (asked === false || usedUp.includes(LIST)), `used up and on the shopping list (${usedUp.trim().replace(/\s+/g, ' ')})`);
    await shot(page, '05-used-up-restocked');
    await page.locator('[data-scan-dialog] .dialog-footer button').click();
    await waitState(page, ['closed']);
    await context.setOffline(false);

    // The item is on the shopping list.
    await page.goto(`${BASE}/#/`);
    await page.locator('.view-switcher select:visible').waitFor();
    await chooseView(page, LIST);
    await page.getByText(PRODUCT).first().waitFor({ timeout: 5000 }).catch(() => {});
    check(await page.getByText(PRODUCT).count() > 0 || asked === false, `«${PRODUCT}» is on «${LIST}»`);
    await shot(page, '06-on-the-list');

    // 5. Keyboard-wedge scan in the Vorrat (no dialog), mode «Einlagern»: the used up item is opened again.
    await page.evaluate(() => localStorage.setItem('shoppinglist.pantry-scan-mode', 'stock'));
    await page.goto(`${BASE}/#/pantry`);
    await page.locator('.view-switcher select:visible').waitFor();
    await chooseView(page, PLACE);
    await page.locator('body').click({ position: { x: 5, y: 300 } });
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.type(EAN, { delay: 5 });
    await page.keyboard.press('Enter');
    const toast = page.locator('[data-undo-toast]');
    await page.waitForFunction(() => document.querySelector('[data-undo-toast]')?.textContent.includes('wieder in'), null, { timeout: 5000 }).catch(() => {});
    check((await toast.textContent()).includes(`${PRODUCT} wieder in «${PLACE}»`), 'keyboard-wedge scan in the Vorrat: used up item opened again (undo toast)');
    await shot(page, '07-wedge-toast');

    // 6. «Alle Orte»: the scan dialog has the place select.
    await chooseView(page, 'Alle Orte');
    await camera(page, { mode: 'blank' });
    await page.locator('[data-pantry-scan]').click();
    await page.locator('[data-scan-target]').waitFor();
    check(await page.locator('[data-scan-target]').isVisible(), '«Alle Orte»: the scan dialog asks for the place of new items');
    await waitState(page, ['scanning']);
    await shot(page, '08-all-places-dialog');
    await page.keyboard.press('Escape');
    await waitState(page, ['closed']);
} finally {
    // Clean up: the place (with its item), the list (with the copy), the product and its code.
    try {
        await context.setOffline(false);
        // A fresh document: dialogs left open by a failed step would block the clicks.
        await page.goto('about:blank');
        await page.goto(`${BASE}/#/pantry`);
        await page.locator('.view-switcher select:visible').waitFor();
        await chooseView(page, PLACE).then(() => deleteShown(page)).catch((error) => console.log(`  place: ${error.message}`));
        await page.waitForTimeout(6000);
        await page.goto(`${BASE}/#/`);
        await page.locator('.view-switcher select:visible').waitFor();
        await chooseView(page, LIST).then(() => deleteShown(page)).catch((error) => console.log(`  list: ${error.message}`));
        await page.waitForTimeout(6000);
        await page.goto(`${BASE}/#/products`);
        await page.locator('input[x-model="catalogSearch"]').fill(PRODUCT);
        const button = page.getByRole('button', { name: PRODUCT }).first();
        if (await button.count()) {
            await button.click();
            const dialog = page.locator('dialog[data-product-dialog][open]');
            await dialog.waitFor();
            const code = dialog.locator('[data-code-row]', { hasText: EAN });
            if (await code.count()) await code.getByRole('button').click();
            await dialog.getByRole('button', { name: 'Abbrechen' }).click();
            await button.click({ button: 'right' });
            await page.getByRole('menuitem', { name: 'Löschen' }).or(page.getByRole('button', { name: 'Löschen' })).first().click();
            await page.waitForTimeout(7000);
        }
        await page.waitForTimeout(3000);
        check(await page.getByRole('button', { name: PRODUCT }).count() === 0, 'test product removed');
    } catch (error) {
        console.log(`cleanup failed: ${error.message}`);
        failures++;
    }
    await context.close().catch(() => {});
    await rm(profile, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
