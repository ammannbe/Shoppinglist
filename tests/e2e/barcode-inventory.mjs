#!/usr/bin/env node
// End-to-end check of the Inventur (docs/barcode-scanning-plan.md 4.7, phase 5) with the fake camera of
// fake-camera.mjs (a canvas stream with a real EAN-13, read by the real decoder). Not part of `npm test`.
//
// Runs on the host against the running DDEV site, like barcode-pantry.mjs:
//   node tests/e2e/barcode-inventory.mjs [--viewport 390x800] [--screenshots <dir>]
// Environment: E2E_BASE_URL, E2E_EMAIL, E2E_PASSWORD / E2E_PASSWORD_FILE, CHROMIUM, E2E_SINGLE_PROCESS (see there);
// service workers are blocked (offline is covered by barcode-scan.mjs; here the page stays loaded while offline).
// Creates the place «E2E Inventur I<time>», the shopping list «E2E Inventur Einkauf I<time>», items and codes of the
// products «E2E … I<time>», and deletes all of them again (items, codes, own products, place, list).
//
// Steps: «Inventur starten» in the «…» of a place → scans (found twice, found once, a used up one, a new one, an
// unknown code) → result view Gefunden / Neu / Fehlt («kein Code» unticked) → «Produkt zuordnen» of the unknown code
// adds it to «Neu» → reload: the session is still there («Inventur fortsetzen») → «Kamera aus» + a keyboard-wedge scan
// → apply with «Nachkaufen» (the shopping list asked once) → every change checked → ONE «Rückgängig» restores
// everything → apply again with «Keine nachkaufen» → «Alle Orte» + «Inventur verwerfen» with undo. Offline in between.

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

const STAMP = `I${new Date().toISOString().slice(11, 19).replaceAll(':', '')}`;
const PLACE = `E2E Inventur ${STAMP}`;
const LIST = `E2E Inventur Einkauf ${STAMP}`;
const P = {
    rice: `E2E Reis ${STAMP}`, lentils: `E2E Linsen ${STAMP}`, flour: `E2E Mehl ${STAMP}`, sugar: `E2E Zucker ${STAMP}`,
    coco: `E2E Kokosmilch ${STAMP}`, chips: `E2E Chips ${STAMP}`, nuts: `E2E Nüsse ${STAMP}`,
};

/** EAN-13 with a valid check digit from 12 digits. */
function ean13(twelve) {
    const sum = [...twelve].reverse().reduce((total, digit, index) => total + Number(digit) * (index % 2 === 0 ? 3 : 1), 0);
    return `${twelve}${(10 - (sum % 10)) % 10}`;
}
const BASE_DIGITS = String(Date.now()).slice(-8);
const EAN = Object.fromEntries(['rice', 'lentils', 'flour', 'coco', 'chips', 'unknown'].map((key, index) => [key, ean13(`761${index}${BASE_DIGITS}`)]));

let failures = 0;
function check(condition, message) {
    console.log(`${condition ? '✓' : '✗'} ${message}`);
    if (!condition) failures++;
}

async function shot(page, name) {
    if (!SHOTS) return;
    await mkdir(SHOTS, { recursive: true });
    await page.screenshot({ path: join(SHOTS, `barcode5-${WIDTH}-${name}.png`), fullPage: false });
}

const camera = (page, settings) => page.evaluate((values) => Object.assign(window.__fakeCamera, { mode: 'ean', ean: '', svg: '', delay: 0, features: false, ...values }), settings);
const waitState = (page, states, timeout = 15000) => page.waitForFunction(
    (wanted) => wanted.includes(document.querySelector('[data-scan-dialog]')?.dataset.state), states, { timeout },
);
const rowCount = (page) => page.evaluate(() => document.querySelectorAll('[data-scan-rows] > li').length);
const firstRow = (page) => page.locator('[data-scan-rows] > li').first();
const text = async (locator) => (await locator.textContent()).replace(/\s+/g, ' ').trim();
/** Shows a code after a blank pause (the dialog ignores a code while it stays in view) and waits for a new row. */
async function scan(page, ean) {
    const before = await rowCount(page);
    await camera(page, { mode: 'blank' });
    await page.waitForTimeout(2300);
    await camera(page, { ean });
    await page.waitForFunction((count) => document.querySelectorAll('[data-scan-rows] > li').length > count, before, { timeout: 15000 });
    return text(firstRow(page));
}
const section = (page, kind) => page.locator(`[data-inventory-section=${kind}]`);
const resultRow = (page, kind, name) => page.locator(`[data-inventory-row=${kind}][data-name="${name}"]`);
async function chooseView(page, prefix) {
    const value = await page.evaluate((label) => [...document.querySelectorAll('.view-switcher select option')]
        .find((each) => each.textContent.trim().startsWith(label))?.value ?? null, prefix);
    if (!value) throw new Error(`no view «${prefix}»`);
    await page.locator('.view-switcher select:visible').selectOption(value);
}
async function createViaSwitcher(page, actionLabel, name) {
    await page.locator('.view-switcher select:visible').selectOption({ label: actionLabel });
    const dialog = page.locator('dialog[open]').filter({ has: page.locator('input[x-model="naming.value"]') });
    await dialog.locator('input').fill(name);
    await dialog.locator('input').press('Enter');
    await dialog.waitFor({ state: 'detached' }).catch(() => {});
    await page.waitForFunction((label) => [...document.querySelectorAll('.view-switcher select option:checked')].some((each) => each.textContent.startsWith(label)), name, { timeout: 5000 });
}
/** The «…» of the view switcher, then one of its entries. */
async function switcherMenu(page, label) {
    await page.locator('.view-switcher:visible button[title="Mehr"]').click();
    await page.getByRole('menuitem', { name: label }).click();
}
const listId = (page, name) => page.evaluate((wanted) => window.Alpine.store('data').lists.find((list) => list.name === wanted)?.id ?? null, name);
/** Items of a name (all lists): { list, done, amount }. */
const itemsNamed = (page, name) => page.evaluate((wanted) => window.Alpine.store('data').items
    .filter((item) => item.name === wanted).map((item) => ({ list: item.shopping_list_id, done: Boolean(item.done), amount: item.amount ?? null })), name);
/** Waits until `predicate(items of the name)` holds (RxDB answers asynchronously); returns the items. */
async function itemsUntil(page, name, predicate, timeout = 5000) {
    const end = Date.now() + timeout;
    let items = await itemsNamed(page, name);
    while (!predicate(items) && Date.now() < end) {
        await page.waitForTimeout(150);
        items = await itemsNamed(page, name);
    }
    return items;
}
const session = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('shoppinglist.inventory') ?? 'null'));
const toast = (page) => page.locator('[data-undo-toast]');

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

try {
    await page.goto(`${BASE}/login`);
    await page.fill('input[name=email]', EMAIL);
    await page.fill('input[name=password]', PASSWORD);
    await Promise.all([page.waitForURL((url) => url.pathname === '/'), page.locator('form[action$="/login"] button[type=submit]').click()]);
    console.log('  logged in');
    // A fresh device: no Inventur, camera on, no restock list remembered.
    await page.evaluate(() => ['shoppinglist.inventory', 'shoppinglist.inventory-scope', 'shoppinglist.inventory-camera', 'shoppinglist.restock-list']
        .forEach((key) => localStorage.removeItem(key)));

    // The shopping list and the place of this run; items and codes through the app (RxDB, like the dialogs do).
    await page.goto(`${BASE}/#/`);
    await page.locator('.view-switcher select:visible').waitFor();
    await createViaSwitcher(page, 'Neue Liste …', LIST);
    await page.goto(`${BASE}/#/pantry`);
    await page.locator('.view-switcher select:visible').waitFor();
    await createViaSwitcher(page, 'Neuer Ort …', PLACE);
    const placeId = await listId(page, PLACE);
    await page.evaluate(async ({ place, products, codes }) => {
        const app = window.Alpine.$data(document.body);
        for (const [name, fields] of [[products.rice, { amount: 1 }], [products.lentils, {}], [products.flour, { amount: 2, unit: 'Pck.' }],
            [products.sugar, { amount: 1, unit: 'kg' }], [products.coco, { amount: 1, done: true }]]) {
            await app.insertItemInto(place, { name, ...fields });
        }
        for (const key of ['rice', 'lentils', 'flour', 'coco', 'chips']) await app.addProductCode(products[key], codes[key], null, 'ean_13');
    }, { place: placeId, products: P, codes: EAN });
    await page.locator(`main [role=checkbox][aria-label*="${P.flour}"]:visible`).waitFor({ timeout: 5000 });

    // 1. «Inventur starten» in the «…» of the place → the scan dialog in the Inventur mode.
    await camera(page, { mode: 'blank' });
    await page.locator('.view-switcher:visible button[title="Mehr"]').click();
    check(await page.getByRole('menuitem', { name: 'Inventur starten' }).isVisible(), '«Inventur starten» in the «…» of a place');
    await page.waitForTimeout(300);
    await shot(page, '01-menu');
    await page.getByRole('menuitem', { name: 'Inventur starten' }).click();
    await page.locator('[data-inventory]').waitFor();
    check((await text(page.locator('#scan-dialog-title'))) === `Inventur · ${PLACE}`, `title «Inventur · ${PLACE}»`);
    check(await page.locator('[data-scan-target]').inputValue() === placeId, 'scope select: the place');
    check(await page.locator('[data-scan-footer]').isVisible() && (await text(page.locator('[data-scan-footer]'))) === 'Später weiter Inventur abschliessen',
        'footer «Später weiter» / «Inventur abschliessen»');
    check(await resultRow(page, 'missing', P.sugar).getAttribute('data-ticked') === 'false' && (await text(resultRow(page, 'missing', P.sugar))).includes('kein Code: von Hand prüfen'),
        '«Fehlt»: an item without code is unticked, «kein Code: von Hand prüfen»');
    check(await resultRow(page, 'missing', P.flour).getAttribute('data-ticked') === 'true', '«Fehlt»: an item with a code is ticked');
    check((await session(page))?.scope === placeId, 'session stored on the device (scope = place)');
    await waitState(page, ['scanning']);

    // 2. Scans (offline: everything is local): Reis ×2, Linsen, Kokosmilch (used up), Chips (not in the place), unknown.
    await context.setOffline(true);
    check(!(await page.evaluate(() => navigator.onLine)), 'offline (steps 2–3)');
    check((await scan(page, EAN.rice)).includes(`${P.rice} · 1× gescannt`), 'scan → «· 1× gescannt»');
    check((await scan(page, EAN.rice)).includes(`${P.rice} · 2× gescannt`), 'same product again → «2× gescannt»');
    await scan(page, EAN.lentils);
    await scan(page, EAN.coco);
    await scan(page, EAN.chips);
    check((await scan(page, EAN.unknown)).includes('Unbekannter Code'), 'unknown code → row «Unbekannter Code …»');
    check((await text(page.locator('[data-inventory-scanned]'))).startsWith('Gescannt 6'), '«Gescannt 6»');
    check((await text(resultRow(page, 'found', P.rice))).includes('2 (App: 1)') && (await text(resultRow(page, 'found', P.rice))).includes('→ wird 2'), '«Gefunden»: Reis 2 (App: 1) → wird 2');
    check((await text(resultRow(page, 'found', P.lentils))).includes('stimmt'), '«Gefunden»: Linsen 1, stimmt');
    check((await text(resultRow(page, 'new', P.coco))).includes(`→ wieder in «${PLACE}»`), '«Neu»: the used up Kokosmilch is opened again');
    check((await text(resultRow(page, 'new', P.chips))).includes('→ hinzufügen'), '«Neu»: Chips → hinzufügen (ticked)');
    check(await page.locator('[data-inventory-row=unknown]').count() === 1, 'unknown code listed with «Produkt zuordnen» / «Ignorieren»');
    check(await page.locator('[data-inventory-row=missing]').count() === 2, '«Fehlt»: Mehl and Zucker');
    await shot(page, '02-result');

    // 3. «Rückgängig» of a scan row: one scan back.
    await camera(page, { mode: 'blank' });
    await scan(page, EAN.chips);
    check((await text(resultRow(page, 'new', P.chips))).includes(`${P.chips} 2`), 'Chips scanned twice');
    await firstRow(page).getByRole('button', { name: 'Rückgängig' }).click();
    await page.waitForFunction((name) => document.querySelector(`[data-inventory-row=new][data-name="${name}"]`)?.textContent.replace(/\s+/g, ' ').includes(`${name} 1`), P.chips, { timeout: 3000 }).catch(() => {});
    check((await text(resultRow(page, 'new', P.chips))).includes(`${P.chips} 1 `), '«Rückgängig» of a scan: Chips 1 again');

    // 4. «Produkt zuordnen» of the unknown code: the «Neues Produkt» dialog without place and amount → «Neu».
    await page.locator('[data-inventory-row=unknown]').getByRole('button', { name: 'Produkt zuordnen' }).click();
    const assign = page.locator('dialog[data-scan-product-dialog][open]');
    await assign.waitFor();
    check(await assign.locator('[data-scan-product-place]').count() === 0 && await assign.locator('[data-scan-product-amount]').count() === 0, '«Produkt zuordnen»: no place, no amount');
    await assign.locator('[data-scan-product-name]').fill(P.nuts);
    await assign.locator('[data-scan-product-name]').evaluate((input) => input.blur());
    await shot(page, '03-assign');
    await assign.getByRole('button', { name: 'Zuweisen' }).click();
    await resultRow(page, 'new', P.nuts).waitFor({ timeout: 10000 });
    check(await page.locator('[data-inventory-row=unknown]').count() === 0, 'assigned: the unknown code is gone, the product is in «Neu»');
    await context.setOffline(false);

    // 5. The session survives a reload (and closing the dialog).
    await page.reload();
    await page.locator('.view-switcher select:visible').waitFor();
    await page.locator('.view-switcher:visible button[title="Mehr"]').click();
    check(await page.getByRole('menuitem', { name: 'Inventur fortsetzen' }).isVisible(), 'after a reload: «Inventur fortsetzen»');
    await page.getByRole('menuitem', { name: 'Inventur fortsetzen' }).click();
    await page.locator('[data-inventory]').waitFor();
    check((await text(page.locator('[data-inventory-scanned]'))).startsWith('Gescannt 6'), 'after a reload: «Gescannt 6», the same result');
    check(await resultRow(page, 'new', P.nuts).count() === 1 && await resultRow(page, 'found', P.rice).count() === 1, 'after a reload: assigned and found rows are still there');

    // 6. «Kamera aus» + a keyboard-wedge scan (offline from here on).
    await context.setOffline(true);
    await page.locator('[data-scan-camera-toggle]').click();
    await waitState(page, ['off']);
    check(await page.locator('[data-scan-camera-off]').isVisible() && !(await page.locator('[data-scan-preview]').isVisible()), '«Kamera aus»: no preview, the hint for scanners');
    check(await page.evaluate(() => localStorage.getItem('shoppinglist.inventory-camera')) === 'off', '«Kamera aus» remembered on the device');
    await shot(page, '04-camera-off');
    for (let attempt = 0; attempt < 2; attempt++) {
        await page.evaluate(() => document.activeElement?.blur());
        await page.keyboard.type(EAN.lentils);
        await page.keyboard.press('Enter');
        if (await page.waitForFunction((name) => document.querySelector('[data-scan-rows] > li')?.textContent.includes(`${name} · 2× gescannt`), P.lentils, { timeout: 4000 }).then(() => true).catch(() => false)) break;
    }
    check((await text(firstRow(page))).includes(`${P.lentils} · 2× gescannt`), 'keyboard-wedge scan without camera: Linsen 2× gescannt');
    check((await text(resultRow(page, 'found', P.lentils))).includes('→ wird 2'), 'Linsen → wird 2');

    // 7. «Fehlt»: Mehl with «Nachkaufen», Zucker (no code) ticked by hand; the bulk control follows.
    await resultRow(page, 'missing', P.flour).getByRole('button', { name: 'nachkaufen' }).click();
    check(await resultRow(page, 'missing', P.flour).getAttribute('data-restock') === 'true' && (await text(resultRow(page, 'missing', P.flour))).includes('→ aufgebraucht + nachkaufen'),
        'Mehl: «Aufgebraucht + Nachkaufen»');
    await resultRow(page, 'missing', P.sugar).locator('input[type=checkbox]').check();
    check(await resultRow(page, 'missing', P.sugar).getAttribute('data-ticked') === 'true' && (await text(resultRow(page, 'missing', P.sugar))).includes('→ aufgebraucht'), 'Zucker ticked by hand → aufgebraucht');
    check(await page.locator('[data-inventory-restock-all]').getAttribute('aria-pressed') === 'false', '«Alle nachkaufen» not pressed (one of two)');
    await shot(page, '05-missing-restock');

    // 8. «Inventur abschliessen» with «Nachkaufen»: the shopping list is asked once (several lists, none remembered).
    await page.locator('[data-scan-footer]').getByRole('button', { name: 'Inventur abschliessen' }).click();
    const restockDialog = page.locator('dialog[open]').filter({ hasText: 'nachkaufen auf' });
    const asked = await Promise.race([
        restockDialog.first().waitFor({ timeout: 8000 }).then(() => true),
        page.locator('[data-scan-dialog][data-state=closed]').waitFor({ state: 'attached', timeout: 8000 }).then(() => false),
    ]).catch(() => null);
    if (asked) {
        await shot(page, '06-restock-list');
        await restockDialog.first().getByRole('button', { name: LIST }).click();
    }
    await waitState(page, ['closed']);
    await page.waitForFunction(() => document.querySelector('[data-undo-toast]')?.textContent.includes('Inventur abgeschlossen'), null, { timeout: 5000 }).catch(() => {});
    const finished = await text(toast(page));
    check(finished.includes('Inventur abgeschlossen: 7 Änderungen') && finished.includes(`1 auf «${LIST}»`), `toast «${finished}»`);
    const listOf = await listId(page, LIST);
    check((await itemsUntil(page, P.rice, (items) => items[0]?.amount === 2))[0]?.amount === 2, 'Reis: amount 2');
    check((await itemsUntil(page, P.lentils, (items) => items[0]?.amount === 2))[0]?.amount === 2, 'Linsen: amount 2');
    check(JSON.stringify(await itemsUntil(page, P.coco, (items) => items[0]?.done === false)) === JSON.stringify([{ list: placeId, done: false, amount: 1 }]), 'Kokosmilch opened again with amount 1');
    check(JSON.stringify(await itemsUntil(page, P.chips, (items) => items.length === 1)) === JSON.stringify([{ list: placeId, done: false, amount: 1 }]), 'Chips added to the place');
    check((await itemsUntil(page, P.nuts, (items) => items.length === 1)).length === 1, 'Nüsse (assigned code) added');
    const flour = await itemsUntil(page, P.flour, (items) => items.length === 2);
    check(flour.some((each) => each.list === placeId && each.done) && flour.some((each) => each.list === listOf && !each.done), 'Mehl used up and on the shopping list');
    check((await itemsUntil(page, P.sugar, (items) => items[0]?.done))[0]?.done === true, 'Zucker used up');
    check(await session(page) === null, 'the session is gone after the apply');
    await page.waitForTimeout(300);
    await shot(page, '07-applied');

    // 9. ONE «Rückgängig» restores everything (and brings the session back).
    await toast(page).getByRole('button', { name: 'Rückgängig' }).click();
    check((await itemsUntil(page, P.rice, (items) => items[0]?.amount === 1))[0]?.amount === 1, 'undo: Reis amount 1 again');
    check((await itemsUntil(page, P.lentils, (items) => items[0]?.amount === null))[0]?.amount === null, 'undo: Linsen without amount again');
    check((await itemsUntil(page, P.coco, (items) => items[0]?.done === true))[0]?.done === true, 'undo: Kokosmilch used up again');
    check((await itemsUntil(page, P.chips, (items) => items.length === 0)).length === 0 && (await itemsUntil(page, P.nuts, (items) => items.length === 0)).length === 0, 'undo: the new items are removed');
    const flourBack = await itemsUntil(page, P.flour, (items) => items.length === 1 && !items[0].done);
    check(flourBack.length === 1 && !flourBack[0].done, 'undo: Mehl open again, the restock copy removed');
    check((await itemsUntil(page, P.sugar, (items) => items[0]?.done === false))[0]?.done === false, 'undo: Zucker open again');
    check((await session(page))?.counts?.length === 5, 'undo: the session is back');

    // 10. Apply again without «Nachkaufen» («Keine nachkaufen»): no list asked, no copy.
    await page.locator('.view-switcher:visible button[title="Mehr"]').click();
    await page.getByRole('menuitem', { name: 'Inventur fortsetzen' }).click();
    await page.locator('[data-inventory]').waitFor();
    check(await page.evaluate(() => document.querySelector('[data-scan-dialog]').dataset.state) === 'off', 'the camera stays off (remembered)');
    await page.locator('[data-inventory-restock-all]').click();
    check(await page.locator('[data-inventory-restock-all]').getAttribute('aria-pressed') === 'true'
        && await resultRow(page, 'missing', P.sugar).getAttribute('data-restock') === 'true', '«Alle nachkaufen»: every ticked item restocked');
    await page.locator('[data-inventory-restock-none]').click();
    check(await resultRow(page, 'missing', P.flour).getAttribute('data-restock') === 'false' && await resultRow(page, 'missing', P.sugar).getAttribute('data-restock') === 'false',
        '«Keine nachkaufen»: only «Aufgebraucht»');
    await page.locator('[data-scan-footer]').getByRole('button', { name: 'Inventur abschliessen' }).click();
    await waitState(page, ['closed']);
    await page.waitForFunction(() => document.querySelector('[data-undo-toast]')?.textContent.includes('Inventur abgeschlossen'), null, { timeout: 5000 }).catch(() => {});
    check((await text(toast(page))).includes('Inventur abgeschlossen: 7 Änderungen') && !(await text(toast(page))).includes('auf «'), 'applied without restock');
    const flourOnly = await itemsUntil(page, P.flour, (items) => items[0]?.done === true);
    check(flourOnly.length === 1 && flourOnly[0].done, 'Mehl used up, not on the shopping list');
    await page.evaluate(() => window.Alpine.store('undo').flush());
    await context.setOffline(false);

    // 11. «Alle Orte»: the last scope (none chosen there) is «Alle Orte»; «Inventur verwerfen» with undo.
    await page.evaluate(() => localStorage.removeItem('shoppinglist.inventory-camera'));
    await chooseView(page, 'Alle Orte');
    await switcherMenu(page, 'Inventur starten');
    await page.locator('[data-inventory]').waitFor();
    check((await text(page.locator('#scan-dialog-title'))) === 'Inventur · Alle Orte', 'from «Alle Orte»: «Inventur · Alle Orte»');
    await waitState(page, ['scanning']);
    await scan(page, EAN.rice);
    await shot(page, '08-all-places');
    await page.locator('[data-scan-session-menu]').click();
    await page.getByRole('menuitem', { name: 'Inventur verwerfen' }).click();
    await waitState(page, ['closed']);
    check(await session(page) === null && (await text(toast(page))).includes('Inventur verworfen'), '«Inventur verwerfen»: session gone, toast with undo');
    await toast(page).getByRole('button', { name: 'Rückgängig' }).click();
    check((await session(page))?.counts?.[0]?.name === P.rice, 'undo of «Verwerfen»: the session is back');
    await switcherMenu(page, 'Inventur fortsetzen');
    await page.locator('[data-inventory]').waitFor();
    await page.locator('[data-scan-session-menu]').click();
    await page.getByRole('menuitem', { name: 'Inventur verwerfen' }).click();
    await waitState(page, ['closed']);
    await page.evaluate(() => window.Alpine.store('undo').flush());
    check(await session(page) === null, 'discarded for good');
} finally {
    // Clean up: codes and own products of this run, the place (with its items), the list (with the copies).
    try {
        await context.setOffline(false);
        await page.goto('about:blank');
        await page.goto(`${BASE}/#/pantry`);
        await page.locator('.view-switcher select:visible').waitFor();
        // The products arrive from RxDB after the lists: wait for them before deleting. Pushes left from the steps
        // (offline changes) must be through first, or the server answers the deletions with a conflict.
        await page.waitForFunction((stamp) => window.Alpine.store('data').products.some((each) => each.name.includes(stamp)), STAMP, { timeout: 10000 }).catch(() => {});
        const synced = () => page.waitForFunction(() => window.Alpine.store('sync').status === 'synced', null, { timeout: 20000 }).catch(() => {});
        await synced();
        // Items first (the server keeps the items of a deleted list otherwise), checked again after the sync.
        for (let round = 0; round < 3; round++) {
            const left = await page.evaluate(async (stamp) => {
                const data = window.Alpine.store('data');
                const lists = data.lists.filter((each) => each.name.includes(stamp)).map((each) => each.id);
                const items = data.items.filter((each) => lists.includes(each.shopping_list_id)).map((each) => each.id);
                if (items.length) await window.Alpine.$data(document.body).removeItems(items);
                return items.length;
            }, STAMP);
            if (!left) break;
            await page.waitForTimeout(1500);
            await synced();
        }
        await page.evaluate(async (stamp) => {
            const app = window.Alpine.$data(document.body);
            const data = window.Alpine.store('data');
            const pause = () => new Promise((resolve) => setTimeout(resolve, 300));
            for (const code of data.productcodes.filter((each) => each.is_own && each.product_name.includes(stamp))) await app.removeProductCode(code.id);
            for (const product of data.products.filter((each) => !each.is_public && each.name.includes(stamp))) {
                app.deleteProductWithCodes(product);
                window.Alpine.store('undo').flush();
                await pause();
            }
            localStorage.removeItem('shoppinglist.inventory');
        }, STAMP);
        // Let the deletions sync before the place goes.
        await page.waitForTimeout(1500);
        await synced();
        await chooseView(page, PLACE).then(() => switcherMenu(page, 'Löschen')).catch((error) => console.log(`  place: ${error.message}`));
        await page.waitForTimeout(6000);
        await page.goto(`${BASE}/#/`);
        await page.locator('.view-switcher select:visible').waitFor();
        await chooseView(page, LIST).then(() => switcherMenu(page, 'Löschen')).catch((error) => console.log(`  list: ${error.message}`));
        await page.waitForTimeout(6000);
        const left = await page.evaluate((stamp) => {
            const data = window.Alpine.store('data');
            return {
                codes: data.productcodes.filter((each) => each.product_name.includes(stamp)).length,
                products: data.products.filter((each) => each.name.includes(stamp)).length,
                lists: data.lists.filter((each) => each.name.includes(stamp)).length,
            };
        }, STAMP);
        check(left.codes === 0 && left.products === 0 && left.lists === 0, `test data removed (${JSON.stringify(left)})`);
    } catch (error) {
        console.log(`cleanup failed: ${error.message}`);
        failures++;
    }
    await context.close().catch(() => {});
    await rm(profile, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
