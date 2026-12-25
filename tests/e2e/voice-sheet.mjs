#!/usr/bin/env node
// E2E check of the voice input (packages 1–3, AGENTS.md «Voice input»), not part of `npm test`: headless Chromium with
// a fake microphone (`--use-file-for-fake-audio-capture`, a WAV with silence, a sentence, silence; looped by Chromium),
// so the real MediaRecorder, the level meter and the pause detection run. `/voice/transcribe` and `/voice/interpret`
// are intercepted with scripted answers (no AI request) unless `--real` (then a few clips go to the real provider).
//
// Steps: the composer reads an enumeration in words (preview, «3 hinzufügen»), the microphone in the composer, the
// opt-in with the privacy text, recording → sentences → preview, the session survives a reload, the mode Inventur with
// «nicht Genanntes entfernen» and its confirmation, «Übernehmen» → one undo, a denied microphone, offline (microphone
// greyed out, typing works, applied offline), the settings block and «Inventur per Sprache» in the «…».
// Creates «E2E Ort V<time>» and deletes it again.
//
//   node tests/e2e/voice-sheet.mjs --audio /tmp/fake-mic.wav [--viewport 390x800] [--screenshots tmp/voice] [--real]
// Environment like barcode-pantry.mjs: E2E_BASE_URL, E2E_EMAIL, E2E_PASSWORD / E2E_PASSWORD_FILE, CHROMIUM.

import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const args = process.argv.slice(2);
const option = (name, fallback = null) => {
    const index = args.indexOf(`--${name}`);
    return index >= 0 ? args[index + 1] : fallback;
};
const REAL = args.includes('--real');
const BASE = process.env.E2E_BASE_URL ?? 'https://shoppinglist.ddev.site';
const EMAIL = process.env.E2E_EMAIL ?? 'test@shoppinglist.ddev.site';
const PASSWORD = process.env.E2E_PASSWORD ?? readFileSync(process.env.E2E_PASSWORD_FILE ?? '/tmp/shoppinglist-test-pw', 'utf8').trim();
const AUDIO = option('audio');
const [WIDTH, HEIGHT] = option('viewport', '390x800').split('x').map(Number);
const SHOTS = option('screenshots');
const HOST = new URL(BASE).hostname;
const PLACE = `E2E Ort V${new Date().toISOString().slice(11, 19).replaceAll(':', '')}`;

if (!AUDIO) throw new Error('--audio <wav> is needed (silence, a sentence, silence)');

let failures = 0;
function check(condition, message) {
    console.log(`${condition ? '✓' : '✗'} ${message}`);
    if (!condition) failures++;
}
async function shot(page, name) {
    if (!SHOTS) return;
    await mkdir(SHOTS, { recursive: true });
    await page.screenshot({ path: join(SHOTS, `voice-${WIDTH}-${name}.png`) });
}

const profile = await mkdtemp(join(tmpdir(), 'shoppinglist-voice-'));
const context = await chromium.launchPersistentContext(profile, {
    viewport: { width: WIDTH, height: HEIGHT }, ignoreHTTPSErrors: true, locale: 'de-CH', serviceWorkers: 'block',
    executablePath: process.env.CHROMIUM ?? '/usr/bin/chromium',
    headless: true,
    args: [
        `--host-resolver-rules=MAP ${HOST} 127.0.0.1`, '--ignore-certificate-errors', '--autoplay-policy=no-user-gesture-required',
        '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${AUDIO}`,
        '--disable-gpu', '--disable-dev-shm-usage', '--renderer-process-limit=1', '--disable-extensions', '--mute-audio',
        '--js-flags=--max-old-space-size=192', '--disable-background-networking',
        ...(process.env.E2E_SINGLE_PROCESS ? ['--single-process', '--no-zygote'] : []),
    ],
});
const page = context.pages()[0] ?? await context.newPage();
page.on('pageerror', (error) => console.log(`page error: ${error.message}`));
page.on('dialog', (dialog) => dialog.accept());

// Scripted AI answers (no real request).
const transcripts = ['Drei Eier und ein halbes Kilo Mehl.', 'Keine Butter mehr.'];
const interpretBodies = [];
let transcribeCalls = 0;
if (!REAL) {
    await page.route('**/voice/transcribe', (route) => {
        transcribeCalls++;
        route.fulfill({ json: { text: transcripts[(transcribeCalls - 1) % transcripts.length] } });
    });
    await page.route('**/voice/interpret', (route) => {
        const body = route.request().postDataJSON();
        interpretBodies.push(body);
        const refOf = (name) => body.items.find((item) => item.name === name)?.ref ?? null;
        const op = body.mode === 'inventory' ? 'set' : body.mode === 'use' ? 'consume' : 'add';
        const operations = [];
        for (const sentence of body.sentences) {
            if (/Eier/.test(sentence)) operations.push({ op, ref: refOf('Eier'), name: 'Eier', amount: 3, unit: null, note: null, used_up: false });
            if (/Mehl/.test(sentence)) operations.push({ op, ref: refOf('Mehl'), name: 'Mehl', amount: 0.5, unit: 'kg', note: null, used_up: false });
            if (/Keine Butter/.test(sentence)) operations.push({ op: 'consume', ref: refOf('Butter'), name: 'Butter', amount: null, unit: null, note: null, used_up: true });
        }
        route.fulfill({ json: { operations } });
    });
} else {
    page.on('response', (response) => { if (response.url().endsWith('/voice/transcribe')) transcribeCalls++; });
}

const sheet = () => page.locator('[data-voice-sheet]');
const phase = () => sheet().getAttribute('data-phase');
const itemsOfPlace = () => page.evaluate((name) => {
    const data = window.Alpine.store('data');
    const place = data.lists.find((list) => list.name === name);

    return data.items.filter((item) => item.shopping_list_id === place?.id).map(({ name: n, amount, unit, done }) => [n, amount, unit, done]).sort();
}, PLACE);
async function openComposer() {
    if (await page.locator('[data-quick-input]:visible').count()) return;
    await page.locator('[data-quick-add-fab]:visible').click();
    await page.locator('[data-quick-input]:visible').waitFor();
}
async function openSheetFromComposer() {
    await openComposer();
    await page.locator('[data-quick-voice]:visible').click();
    await sheet().waitFor({ state: 'visible' });
}

try {
    await page.goto(`${BASE}/login`);
    await page.fill('input[name=email]', EMAIL);
    await page.fill('input[name=password]', PASSWORD);
    await Promise.all([page.waitForURL((url) => url.pathname === '/'), page.locator('form[action$="/login"] button[type=submit]').click()]);
    await page.goto(`${BASE}/#/pantry`);
    await page.locator('.view-switcher select:visible').waitFor();
    await page.waitForFunction(() => window.Alpine?.store('sync')?.user?.email);
    await page.locator('.view-switcher select:visible').selectOption({ label: 'Neuer Ort …' });
    const naming = page.locator('dialog[open]').filter({ has: page.locator('input[x-model="naming.value"]') });
    await naming.locator('input').fill(PLACE);
    await naming.locator('input').press('Enter');
    await page.waitForFunction((text) => [...document.querySelectorAll('.view-switcher select option:checked')].some((o) => o.textContent.startsWith(text)), PLACE);
    console.log(`  place ${PLACE}`);

    // 1. Package 1: an enumeration in words in the composer → preview → «3 hinzufügen».
    await openComposer();
    await page.locator('[data-quick-input]:visible').fill('zwei Eier, ein Kilo Mehl, Butter und Senf');
    await page.locator('[data-quick-input]:visible').press('Enter');
    await page.locator('[data-quick-batch]').waitFor();
    check(await page.locator('[data-quick-batch-row]').count() === 4, 'the composer shows four recognised items');
    await shot(page, '01-composer-batch');
    await page.locator('[data-quick-batch-add]').click();
    await page.waitForFunction((name) => window.Alpine.store('data').items.filter((i) => i.shopping_list_id === window.Alpine.store('data').lists.find((l) => l.name === name)?.id).length === 4, PLACE);
    check(JSON.stringify(await itemsOfPlace()) === JSON.stringify([['Butter', null, null, false], ['Eier', 2, null, false], ['Mehl', 1, 'kg', false], ['Senf', null, null, false]]), 'added as «2 Eier», «1 kg Mehl», «Butter», «Senf»');

    // 2. The microphone in the composer, the opt-in with the privacy text.
    const voice = await page.evaluate(() => window.Alpine.store('sync').user.voice);
    check(Boolean(voice), `/me voice: ${JSON.stringify(voice)}`);
    await page.evaluate(() => { window.Alpine.store('prefs').set('voice_input', false); window.Alpine.store('sync').user.voice.enabled = false; });
    await openComposer();
    check(await page.locator('[data-quick-voice]:visible').count() === 1, 'microphone in the composer');
    await shot(page, '02-composer-mic');
    await page.locator('[data-quick-voice]:visible').click();
    await sheet().waitFor({ state: 'visible' });
    check(await phase() === 'intro', 'first use: the opt-in');
    const privacy = await page.locator('[data-voice-privacy]').textContent();
    const names = (voice?.providers ?? []).map((provider) => provider.name);
    check((names.length ? names.every((name) => privacy.includes(name)) : privacy.includes(`aktuell ${voice?.provider}`)) && privacy.includes('nicht gespeichert'), `privacy text names the provider(s): «${privacy.trim().slice(0, 90)}…»`);
    await shot(page, '03-intro');
    await page.locator('[data-voice-enable]').click();
    check(await phase() === 'ready', 'opted in: ready');
    check(await page.locator('[data-voice-mode="add"][aria-pressed="true"]').count() === 1, 'mode «Einräumen» by default');
    await shot(page, '04-idle');

    // 3. Recording with the fake microphone: clips at the speech pauses → sentences → preview.
    const started = Date.now();
    await page.locator('[data-voice-mic]').click();
    await page.waitForFunction(() => document.querySelector('[data-voice-sheet]')?.dataset.phase === 'listening', null, { timeout: 10000 });
    check(await page.locator('[data-voice-mic][aria-pressed="true"]').count() === 1, 'recording: aria-pressed');
    await page.waitForTimeout(1500);
    await shot(page, '05-recording');
    await page.waitForFunction(() => document.querySelectorAll('[data-voice-transcript] [data-status="final"]').length >= 1, null, { timeout: 20000 });
    console.log(`  first sentence after ${Date.now() - started} ms (clip cut at the pause + transcription${REAL ? ', real provider' : ''})`);
    if (REAL) {
        await page.locator('[data-voice-done]').click();
        console.log(`  real transcript: «${(await page.locator('[data-voice-transcript] [data-status="final"]').first().textContent()).trim()}»`);
        await page.waitForTimeout(3000);
        await shot(page, '05-real');
        check(transcribeCalls >= 1, `real clips sent: ${transcribeCalls}`);
    } else {
        await page.waitForFunction(() => document.querySelectorAll('[data-voice-transcript] [data-status="final"]').length >= 2, null, { timeout: 25000 });
        await page.locator('[data-voice-done]').click();
        check(await phase() === 'ready', '«Fertig» stops the recording');
        await page.waitForFunction(() => document.querySelectorAll('[data-voice-row]').length >= 3);
        const rows = await page.locator('[data-voice-row]').evaluateAll((els) => els.map((el) => `${el.textContent.replace(/\s+/g, ' ').trim()} [${el.dataset.change}]`));
        console.log(`  preview: ${rows.join(' | ')}`);
        check(rows.some((row) => row.includes('Eier') && row.includes('[more]')) && rows.some((row) => row.includes('Mehl') && row.includes('[more]')) && rows.some((row) => row.includes('Butter') && row.includes('[gone]')), 'preview: Eier mehr, Mehl mehr, Butter entfällt');
        check(interpretBodies.length >= 1 && interpretBodies.every((body) => !JSON.stringify(body).match(/"id"|@|shopping_list_id/)), `interpret got short refs only (${interpretBodies.length} calls, sentences ${interpretBodies.map((b) => b.sentences.length).join('+')})`);
        check(JSON.stringify(await itemsOfPlace()) === JSON.stringify([['Butter', null, null, false], ['Eier', 2, null, false], ['Mehl', 1, 'kg', false], ['Senf', null, null, false]]), 'nothing written before «Übernehmen»');
        await shot(page, '06-preview');

        // The session survives a reload (device only).
        await page.reload();
        await page.locator('.view-switcher select:visible').waitFor();
        await page.waitForFunction(() => window.Alpine?.store('sync')?.user?.voice);
        await openSheetFromComposer();
        check(await page.locator('[data-voice-transcript] [data-status="final"]').count() >= 2, 'after a reload the sentences are still there');

        // 4. Inventur with «nicht Genanntes entfernen» and its own confirmation.
        await page.locator('[data-voice-mode="inventory"]').click();
        await page.waitForFunction(() => [...document.querySelectorAll('[data-voice-row]')].some((el) => el.dataset.change === 'set'));
        await page.locator('[data-voice-removal-toggle]').check();
        await page.locator('[data-voice-missing]').waitFor().catch(() => {});
        await page.locator('[data-voice-removal]').scrollIntoViewIfNeeded();
        await shot(page, '07-inventory-removal');
        const blocked = await page.locator('[data-voice-apply]').isDisabled();
        const missingCount = await page.locator('[data-voice-missing] li').count();
        check(missingCount === 1 && blocked, `removal block: ${missingCount} not mentioned (Senf), «Übernehmen» waits for the confirmation`);
        if (missingCount) await page.locator('[data-voice-removal-confirm]').check();
        await page.locator('[data-voice-apply]').scrollIntoViewIfNeeded();
        await shot(page, '08-confirm');
        const label = (await page.locator('[data-voice-apply]').textContent()).trim();
        console.log(`  ${label}`);
        await page.locator('[data-voice-apply]').click();
        await page.locator('[data-undo-toast]').waitFor({ state: 'visible' });
        await page.waitForTimeout(300);
        check(JSON.stringify(await itemsOfPlace()) === JSON.stringify([['Butter', null, null, true], ['Eier', 3, null, false], ['Mehl', 0.5, 'kg', false], ['Senf', null, null, true]]), `applied at once: ${JSON.stringify(await itemsOfPlace())}`);
        await shot(page, '09-undo');
        await page.locator('[data-undo-toast]').getByRole('button', { name: 'Rückgängig' }).click();
        await page.waitForTimeout(500);
        check(JSON.stringify(await itemsOfPlace()) === JSON.stringify([['Butter', null, null, false], ['Eier', 2, null, false], ['Mehl', 1, 'kg', false], ['Senf', null, null, false]]), 'one «Rückgängig» restores everything');
    }

    // 5. A denied microphone (like the camera).
    await page.keyboard.press('Escape').catch(() => {});
    if (await sheet().isVisible()) await sheet().locator('button[aria-label="Schliessen"]').first().click();
    await page.evaluate(() => {
        navigator.mediaDevices.getUserMedia = () => Promise.reject(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
    });
    await openSheetFromComposer();
    await page.locator('[data-voice-mic]').click();
    await page.waitForFunction(() => document.querySelector('[data-voice-sheet]')?.dataset.phase === 'unavailable');
    check((await page.locator('[data-voice-unavailable]').getAttribute('data-reason')) === 'denied', 'denied microphone: reason and help');
    await shot(page, '10-denied');
    await sheet().locator('button[aria-label="Schliessen"]').first().click();

    // 6. Offline: the microphone greyed out with the tip, typing works and applies (RxDB only).
    await context.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await page.waitForFunction(() => window.Alpine.store('sync').online === false);
    await openSheetFromComposer();
    await page.locator('[data-voice-mic]').click({ force: true });
    check(await page.locator('[data-voice-mic][aria-disabled="true"]').count() === 1 && await page.locator('[data-voice-controls] [role=status]').filter({ hasText: 'Internetverbindung' }).isVisible(), 'offline: microphone greyed out with the tip');
    // The session of before is back (its undo); «Einräumen» reads its sentences again, offline with the local parser.
    await page.locator('[data-voice-mode="add"]').click();
    await page.locator('[data-voice-typed] input').fill('noch zwei Eier');
    await page.locator('[data-voice-typed] input').press('Enter');
    await page.waitForFunction(() => document.querySelectorAll('[data-voice-row]').length >= 1);
    await shot(page, '11-offline');
    await page.locator('[data-voice-apply]').click();
    await page.locator('[data-undo-toast]').waitFor({ state: 'visible' });
    check((await itemsOfPlace()).some(([name, amount]) => name === 'Eier' && amount >= 4), 'offline: the typed preview was applied');
    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));

    // 7. Settings and «Inventur per Sprache» in the «…».
    await page.locator('.view-switcher:visible button[aria-label^="Menü für"]').click();
    check(await page.getByText('Inventur per Sprache').first().isVisible(), '«Inventur per Sprache» in the «…» of a place');
    await shot(page, '12-menu');
    await page.keyboard.press('Escape');
    await page.goto(`${BASE}/#/settings`);
    await page.locator('[data-voice-setting]').waitFor();
    await page.locator('[data-voice-setting]').scrollIntoViewIfNeeded();
    await shot(page, '13-settings');
    check(await page.locator('[data-voice-setting]').isChecked(), 'settings: «Spracheingabe» is on');
} finally {
    // Clean up: the place of this run.
    try {
        await page.goto(`${BASE}/#/pantry`);
        await page.locator('.view-switcher select:visible').waitFor();
        const value = await page.evaluate((name) => window.Alpine.store('data').lists.find((list) => list.name === name)?.id ?? null, PLACE);
        if (value) {
            await page.goto(`${BASE}/#/pantry/${value}`);
            await page.locator('.view-switcher:visible button[aria-label^="Menü für"]').click();
            await page.getByRole('menuitem', { name: 'Löschen' }).or(page.getByRole('button', { name: 'Löschen' })).first().click();
            await page.waitForTimeout(6500);
        }
    } catch (error) {
        console.log(`cleanup: ${error.message}`);
    }
    await context.close();
}
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
