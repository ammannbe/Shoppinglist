#!/usr/bin/env node
// End-to-end check of the shopping scan «Einkauf» (docs/barcode-scanning-plan.md phase 4) with the fake camera of
// fake-camera.mjs (a canvas stream with a real EAN-13, read by the real decoder). Not part of `npm test`.
//
// Runs on the host against the running DDEV site, like barcode-pantry.mjs:
//   node tests/e2e/barcode-shopping.mjs [--viewport 390x800] [--screenshots <dir>]
// Environment: E2E_BASE_URL, E2E_EMAIL, E2E_PASSWORD / E2E_PASSWORD_FILE, CHROMIUM, E2E_SINGLE_PROCESS (see
// barcode-scan.mjs); service workers are blocked (offline is covered there; steps 2–6 run with the network off).
// Creates the list «E2E Einkauf S<time>» with items and the products «E2E … S<time>» with codes, deletes all of them.
//
// Steps: 1. unknown code → «Produkt zuordnen» → the open item (amount 2) counts 1/2; 2. the code again → 2/2 ticked,
// the list behind updates, «Offen/Erledigt» line; 3. «Rückgängig» of the tick, again 2/2; 4. unknown code → «Mit
// offenem Eintrag verbinden» → that item ticks; 5. a known product not on the list waits for a tap → «Hinzufügen
// (erledigt)»; 6. shop chip: an in-store code bound to Migros and Coop resolves per shop, without a shop «Welches
// Produkt?» (radio list, «Nur noch diese Zuordnung») and afterwards resolves directly; 7. a keyboard-wedge scan on the
// list (no dialog) → «Produkt zuordnen» from the notice → ticked (toast); 8. «Alle Listen» offers the target list.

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

const STAMP = `S${new Date().toISOString().slice(11, 19).replaceAll(':', '')}`;
const LIST = `E2E Einkauf ${STAMP}`;
const MILK = `E2E Milch ${STAMP}`;
const CREAM = `E2E Rahm ${STAMP}`;
const EGGS = `E2E Eier ${STAMP}`;
const APPENZELLER = `E2E Appenzeller ${STAMP}`;
const CHIPS = `E2E Chips ${STAMP}`;
const GRUYERE = `E2E Gruyere ${STAMP}`;

/** EAN-13 with a valid check digit from 12 digits. */
function ean13(twelve) {
    const sum = [...twelve].reverse().reduce((total, digit, index) => total + Number(digit) * (index % 2 === 0 ? 3 : 1), 0);
    return `${twelve}${(10 - (sum % 10)) % 10}`;
}
const tail = String(Date.now()).slice(-8);
const EAN = {
    milk: ean13(`7611${tail}`), cream: ean13(`7612${tail}`), chips: ean13(`7613${tail}`), eggs: ean13(`7614${tail}`),
    // In-store code (GS1 prefix 2x): bound to a shop.
    cheese: ean13(`2155${tail}`),
};

let failures = 0;
function check(condition, message) {
    console.log(`${condition ? '✓' : '✗'} ${message}`);
    if (!condition) failures++;
}

async function shot(page, name) {
    if (!SHOTS) return;
    await mkdir(SHOTS, { recursive: true });
    await page.screenshot({ path: join(SHOTS, `barcode4-${WIDTH}-${name}.png`) });
}

const camera = (page, settings) => page.evaluate((values) => Object.assign(window.__fakeCamera, { mode: 'ean', ean: '', svg: '', delay: 0, features: false, ...values }), settings);
const waitState = (page, states, timeout = 15000) => page.waitForFunction(
    (wanted) => wanted.includes(document.querySelector('[data-scan-dialog]')?.dataset.state), states, { timeout },
);
const rows = (page) => page.locator('[data-scan-rows] > li');
const firstRow = (page) => rows(page).first();
const rowCount = (page) => page.evaluate(() => document.querySelectorAll('[data-scan-rows] > li').length);
const text = async (locator) => (await locator.textContent()).replace(/\s+/g, ' ').trim();
/** Shows a code after a blank pause (the dialog ignores a code while it stays in view). */
async function present(page, ean) {
    await camera(page, { mode: 'blank' });
    await page.waitForTimeout(2300);
    await camera(page, { ean });
}
/** Shows a code and waits for a new result row. */
async function scanRow(page, ean) {
    const before = await rowCount(page);
    await present(page, ean);
    await page.waitForFunction((count) => document.querySelectorAll('[data-scan-rows] > li').length > count, before, { timeout: 15000 });
    return text(firstRow(page));
}
/** The item row of a name on the list page: done or open (aria-checked of its checkbox). */
const itemDone = (page, name) => page.evaluate((wanted) => {
    const box = [...document.querySelectorAll('main [role=checkbox]')].find((each) => (each.getAttribute('aria-label') ?? '').includes(wanted));
    return box ? box.getAttribute('aria-checked') === 'true' : null;
}, name);
/** Waits (up to 3 s, the RxDB subscription updates the page asynchronously) until the item is done/open; its state. */
async function doneState(page, name, wanted) {
    const reached = await page.waitForFunction(([label, state]) => {
        // Done rows only exist while «Erledigt (n)» is expanded.
        if (state) [...document.querySelectorAll('main button')].find((button) => button.offsetParent && /^Erledigt \(\d+\) ▸/.test(button.textContent.trim()))?.click();
        const boxes = [...document.querySelectorAll('main [role=checkbox]')].filter((box) => (box.getAttribute('aria-label') ?? '').includes(label));
        return boxes.length > 0 && boxes.every((box) => box.getAttribute('aria-checked') === String(state));
    }, [name, wanted], { timeout: 3000 }).then(() => true).catch(() => false);
    return reached ? wanted : itemDone(page, name);
}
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
// Adding goes through the quick add composer (the «+» at the bottom right, <x-quick-add>), closed again afterwards.
async function addItem(page, entry) {
    await page.locator('[data-quick-add-fab]:visible').click();
    const input = page.locator('[data-quick-input]:visible');
    await input.fill(entry);
    await input.evaluate((field) => field.form.requestSubmit());
    await page.waitForTimeout(300);
    await page.locator('[data-quick-close]:visible').click();
}
async function deleteShown(page) {
    await page.locator('.view-switcher:visible button[aria-label^="Menü für"]').click();
    await page.getByRole('menuitem', { name: 'Löschen' }).or(page.getByRole('button', { name: 'Löschen' })).first().click();
}
const setShop = (page, value) => page.locator('[data-scan-shop] select').selectOption(value);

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
    // A fresh device: no shop chosen in the scan dialog yet, no list filter.
    await page.evaluate(() => {
        localStorage.removeItem('shoppinglist.scan-store');
        localStorage.removeItem('shoppinglist.scan-list');
    });

    // The list of this run with its items.
    await page.goto(`${BASE}/#/`);
    await page.locator('.view-switcher select:visible').waitFor();
    await createViaSwitcher(page, 'Neue Liste …', LIST);
    for (const entry of [`2 ${MILK}`, CREAM, EGGS, APPENZELLER]) await addItem(page, entry);
    await page.locator(`main [role=checkbox][aria-label*="${APPENZELLER}"]:visible`).waitFor({ timeout: 5000 });
    check(await page.locator('[data-shopping-scan]').isVisible(), 'scan button next to the list switcher');
    await shot(page, '01-list-with-scan-button');

    // 1. Unknown code → «Produkt zuordnen» (shopping variant) → the open item with amount 2 counts 1/2.
    await camera(page, { ean: EAN.milk });
    await page.locator('[data-shopping-scan]').click();
    await page.locator('[data-scan-session]').waitFor();
    check(await page.locator('[data-scan-shop]').isVisible(), 'shop chip in the dialog');
    check((await text(page.locator('[data-scan-summary]'))) === 'Offen: 4 · Erledigt: 0', 'summary «Offen: 4 · Erledigt: 0»');
    await page.locator('[data-scan-row=unknown]').waitFor({ timeout: 20000 });
    const unknownRow = firstRow(page);
    check((await text(unknownRow)).includes('Unbekannter Code'), 'unknown code → row «Unbekannter Code …»');
    check(await unknownRow.getByRole('button', { name: 'Produkt zuordnen' }).isVisible()
        && await unknownRow.getByRole('button', { name: 'Mit offenem Eintrag verbinden' }).isVisible(), 'row offers «Produkt zuordnen» and «Mit offenem Eintrag verbinden»');
    await shot(page, '02-unknown-code');
    await unknownRow.getByRole('button', { name: 'Produkt zuordnen' }).click();
    const assign = page.locator('dialog[data-shop-product-dialog][open]');
    await assign.waitFor();
    check(await page.evaluate(() => document.querySelector('[data-scan-dialog]').dataset.state) === 'paused', 'camera paused while «Produkt zuordnen» is open');
    check(await assign.locator('[data-scan-product-place]').count() === 0 && await assign.locator('[data-scan-product-amount]').count() === 0, 'shopping variant: no place, no amount');
    await assign.locator('[data-scan-product-name]').fill(MILK);
    await assign.locator('[data-scan-product-name]').evaluate((input) => input.blur());
    await shot(page, '03-assign-product');
    await assign.getByRole('button', { name: 'Auf die Liste (erledigt)' }).click();
    await page.locator('[data-scan-row=count]').waitFor({ timeout: 10000 });
    check((await text(firstRow(page))).includes(`${MILK} 1/2`), `counter «${MILK} 1/2»`);
    await waitState(page, ['scanning']);

    // 2.–6. offline: everything works on the local data.
    await context.setOffline(true);
    check(!(await page.evaluate(() => navigator.onLine)), 'offline from here on (steps 2–6)');

    // 2. The same code again → 2/2 ticked; the list behind the dialog updates.
    check((await scanRow(page, EAN.milk)).includes(`${MILK} 2/2 erledigt`), 'second package → «2/2 erledigt»');
    await page.waitForFunction(() => document.querySelector('[data-scan-summary]')?.textContent.includes('Erledigt: 1'), null, { timeout: 3000 }).catch(() => {});
    check((await text(page.locator('[data-scan-summary]'))) === 'Offen: 3 · Erledigt: 1', 'summary updated live «Offen: 3 · Erledigt: 1»');
    check(await doneState(page, MILK, true) === true, 'the list behind the dialog shows the item done');
    await shot(page, '04-counted-and-ticked');

    // 3. «Rückgängig» of the tick → open again; the next package ticks it again (counter one back).
    await firstRow(page).getByRole('button', { name: 'Rückgängig' }).click();
    await page.waitForFunction(() => document.querySelector('[data-scan-rows] > li')?.dataset.undone === 'true');
    check(await doneState(page, MILK, false) === false, '«Rückgängig»: the item is open again');
    check((await scanRow(page, EAN.milk)).includes(`${MILK} 2/2 erledigt`), 'after «Rückgängig» the next scan is 2/2 again');

    // 4. Unknown code → «Mit offenem Eintrag verbinden» → that item ticks, the code is remembered.
    await scanRow(page, EAN.cream);
    check(await firstRow(page).getAttribute('data-scan-row') === 'unknown', 'second unknown code → row');
    await firstRow(page).getByRole('button', { name: 'Mit offenem Eintrag verbinden' }).click();
    const connect = page.locator('dialog[data-connect-dialog][open]');
    await connect.waitFor();
    const options = await connect.locator('[data-connect-option]').allTextContents();
    check(options.some((each) => each.includes(CREAM)) && !options.some((each) => each.includes(MILK)), 'picker lists the open items only');
    await shot(page, '05-connect');
    await connect.locator('[data-connect-option]', { hasText: CREAM }).click();
    await page.locator('[data-scan-row=tick]', { hasText: CREAM }).waitFor({ timeout: 10000 });
    check((await text(firstRow(page))).includes(`${CREAM} erledigt`), `connected: «${CREAM} erledigt»`);
    await waitState(page, ['scanning']);
    check((await scanRow(page, EAN.cream)).includes(`${CREAM} ist schon erledigt`), 'the remembered code resolves to the item now');

    // 5. A known product not on the list: nothing happens without a tap; «Hinzufügen (erledigt)».
    await scanRow(page, EAN.chips);
    await firstRow(page).getByRole('button', { name: 'Produkt zuordnen' }).click();
    await assign.waitFor();
    await assign.locator('[data-scan-product-name]').fill(CHIPS);
    await assign.locator('[data-scan-product-name]').evaluate((input) => input.blur());
    await assign.getByRole('button', { name: 'Auf die Liste (erledigt)' }).click();
    await page.locator('[data-scan-row=add-done]', { hasText: CHIPS }).waitFor({ timeout: 10000 });
    await firstRow(page).getByRole('button', { name: 'Rückgängig' }).click();
    await page.waitForFunction(() => document.querySelector('[data-scan-rows] > li')?.dataset.undone === 'true');
    await waitState(page, ['scanning']);
    const notOnList = await scanRow(page, EAN.chips);
    check(notOnList.includes(`${CHIPS} ist nicht auf «${LIST}»`), 'known product not on the list → «ist nicht auf …»');
    check(await itemDone(page, CHIPS) === null, 'nothing was added without a tap');
    check(await firstRow(page).getByRole('button', { name: 'Ignorieren' }).isVisible(), '«Ignorieren» offered');
    await shot(page, '06-not-on-list');
    await firstRow(page).getByRole('button', { name: 'Hinzufügen (erledigt)' }).click();
    await page.waitForFunction(() => document.querySelector('[data-scan-rows] > li')?.dataset.scanRow === 'add-done', null, { timeout: 5000 });
    check((await text(firstRow(page))).includes(`${CHIPS} auf «${LIST}» hinzugefügt (erledigt)`) && await doneState(page, CHIPS, true) === true, '«Hinzufügen (erledigt)» adds it ticked');

    // 6. Shop chip: an in-store code bound to Migros (Gruyère) and to Coop (Appenzeller) resolves per shop.
    await setShop(page, 'M');
    check((await text(page.locator('[data-scan-shop]'))).startsWith('Laden: Migros'), 'shop chip «Laden: Migros»');
    await scanRow(page, EAN.cheese);
    await firstRow(page).getByRole('button', { name: 'Produkt zuordnen' }).click();
    await assign.waitFor();
    check(await assign.locator('[data-scan-product-bind]').isChecked(), 'in-store code with a shop: «Nur bei Migros merken» on');
    await assign.locator('[data-scan-product-name]').fill(GRUYERE);
    await assign.locator('[data-scan-product-name]').evaluate((input) => input.blur());
    await assign.getByRole('button', { name: 'Auf die Liste (erledigt)' }).click();
    await page.locator('[data-scan-row=add-done]', { hasText: GRUYERE }).waitFor({ timeout: 10000 });
    await firstRow(page).getByRole('button', { name: 'Rückgängig' }).click();
    await waitState(page, ['scanning']);
    await setShop(page, 'C');
    const atCoop = await scanRow(page, EAN.cheese);
    check(atCoop.includes(`${GRUYERE} ist nicht auf`), 'at Coop the Migros code still names its only product (tier 3)');
    await firstRow(page).getByRole('button', { name: 'Mit offenem Eintrag verbinden' }).click();
    await connect.waitFor();
    check((await text(connect)).includes('gilt dann nur bei Coop'), 'connect: the in-store code is bound to Coop');
    await connect.locator('[data-connect-option]', { hasText: APPENZELLER }).click();
    await page.locator('[data-scan-row=tick]', { hasText: APPENZELLER }).waitFor({ timeout: 10000 });
    await waitState(page, ['scanning']);
    check((await scanRow(page, EAN.cheese)).includes(APPENZELLER), 'shop Coop: the code resolves to Appenzeller');
    await setShop(page, 'M');
    check((await scanRow(page, EAN.cheese)).includes(GRUYERE), 'shop Migros: the same code resolves to Gruyère');
    await shot(page, '07-shop-chip');

    // Without a shop both bindings count the same: «Welches Produkt?».
    await setShop(page, '');
    await present(page, EAN.cheese);
    const choice = page.locator('dialog[data-product-choice-dialog][open]');
    await choice.waitFor({ timeout: 15000 });
    const choiceText = await text(choice);
    check(await choice.locator('[data-choice-option]').count() === 2 && choiceText.includes('Migros · deine Zuordnung') && choiceText.includes('Coop · deine Zuordnung'),
        '«Welches Produkt?»: both products with shop and owner');
    check(await page.evaluate(() => document.querySelector('[data-scan-dialog]').dataset.state) === 'paused', 'camera paused while «Welches Produkt?» is open');
    await choice.locator('[data-choice-option]', { hasText: GRUYERE }).click();
    await choice.locator('[data-choice-only]').check();
    await shot(page, '08-which-product');
    await choice.getByRole('button', { name: 'Übernehmen' }).click();
    await page.waitForFunction((name) => document.querySelector('[data-scan-rows] > li')?.textContent.includes(name) && document.querySelector('[data-scan-rows] > li')?.dataset.scanRow === 'not-on-list', GRUYERE, { timeout: 10000 });
    check(true, 'the choice applies the scan to Gruyère');
    await waitState(page, ['scanning']);
    const direct = await scanRow(page, EAN.cheese);
    check(direct.includes(GRUYERE) && await page.locator('dialog[data-product-choice-dialog][open]').count() === 0, '«Nur noch diese Zuordnung»: the next scan resolves directly');
    await page.locator('[data-scan-dialog] .dialog-footer button').click();
    await waitState(page, ['closed']);
    await context.setOffline(false);

    // 7. Keyboard-wedge scan on the list (no dialog): unknown → «Produkt zuordnen» from the notice → ticked (toast).
    const notice = page.locator('[data-notice]');
    // A burst like a scanner (≤ 35 ms between keys); a loaded single-process browser may stretch one, so once more.
    for (let attempt = 0; attempt < 2; attempt++) {
        await page.evaluate(() => document.activeElement?.blur());
        await page.keyboard.type(EAN.eggs);
        await page.keyboard.press('Enter');
        if (await notice.getByRole('button').waitFor({ timeout: 4000 }).then(() => true).catch(() => false)) break;
    }
    check((await text(notice)).includes('Unbekannter Code'), 'keyboard-wedge scan on the list: «Unbekannter Code» notice');
    await notice.getByRole('button').click();
    await assign.waitFor();
    await assign.locator('[data-scan-product-name]').fill(EGGS);
    await assign.locator('[data-scan-product-name]').evaluate((input) => input.blur());
    await assign.getByRole('button', { name: 'Auf die Liste (erledigt)' }).click();
    await page.waitForFunction((name) => document.querySelector('[data-undo-toast]')?.textContent.includes(`${name} erledigt`), EGGS, { timeout: 5000 }).catch(() => {});
    check((await text(page.locator('[data-undo-toast]'))).includes(`${EGGS} erledigt`) && await doneState(page, EGGS, true) === true, 'wedge flow: item ticked, result in the undo toast');
    await shot(page, '09-wedge-toast');

    // 8. «Alle Listen»: the dialog asks for the target list (the last used one remembered).
    await chooseView(page, 'Alle Listen');
    await camera(page, { mode: 'blank' });
    await page.locator('[data-shopping-scan]').click();
    await page.locator('[data-scan-target]').waitFor();
    await page.locator('[data-scan-target]').selectOption({ label: LIST });
    check(await page.evaluate(() => localStorage.getItem('shoppinglist.scan-list')) !== null, '«Alle Listen»: target list chosen and remembered');
    check((await text(page.locator('[data-scan-summary]'))).startsWith('Offen: 0'), 'summary of the chosen list');
    await waitState(page, ['scanning']);
    await shot(page, '10-all-lists-dialog');
    await page.keyboard.press('Escape');
    await waitState(page, ['closed']);
} finally {
    // Clean up: the list (with its items) and the products of this run with their codes.
    try {
        await context.setOffline(false);
        await page.goto('about:blank');
        await page.goto(`${BASE}/#/`);
        await page.locator('.view-switcher select:visible').waitFor();
        await chooseView(page, LIST).then(() => deleteShown(page)).catch((error) => console.log(`  list: ${error.message}`));
        await page.waitForTimeout(6000);
        await page.goto(`${BASE}/#/products`);
        await page.locator('input[x-model="catalogSearch"]').fill(STAMP);
        for (let round = 0; round < 10; round++) {
            const button = page.getByRole('button', { name: new RegExp(`E2E \\S+ ${STAMP}`) }).first();
            if (!(await button.count())) break;
            await button.click({ button: 'right' });
            await page.getByRole('menuitem', { name: 'Löschen' }).or(page.getByRole('button', { name: 'Löschen' })).first().click();
            await page.waitForTimeout(6500);
        }
        await page.waitForTimeout(3000);
        check(await page.getByRole('button', { name: new RegExp(`E2E \\S+ ${STAMP}`) }).count() === 0, 'test products and their codes removed');
    } catch (error) {
        console.log(`cleanup failed: ${error.message}`);
        failures++;
    }
    await context.close().catch(() => {});
    await rm(profile, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
