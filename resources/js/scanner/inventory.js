// Inventur (docs/barcode-scanning-plan.md 4.7, decisions 5 and 6; phase 5): the session of one device and the diff
// between what was scanned and what the app knows. Pure and local (tested in tests/js/inventory.test.js);
// inventory-area.js keeps the session in localStorage, shows the result view in the scan dialog and applies it.
//
// Session (`INVENTORY_KEY`, device only): the scope (one place or «Alle Orte»), the place for new items in «Alle Orte»
// (`target`), the counts per product name, the unknown codes, the choices of the result view (ticks, «Nachkaufen») and
// when it started. Nothing is written to the Vorrat before «Inventur abschliessen».
//
// Diff of the scope's items (`inventoryDiff`):
// - «Gefunden»: scanned names open in the scope. One open item with a piece-like unit: the scanned count replaces its
//   amount (no amount counts as 1); weight/volume units only count as «vorhanden» (nothing changed); several open
//   items of the name (e.g. two places in «Alle Orte») are «vorhanden» too (which one would get the count?).
// - «Neu»: scanned names not open in the scope; a used up item of the name in the scope is opened again (piece-like:
//   amount = count, weight/volume: its stored amount), otherwise a new item (amount = count) goes into the place
//   (in «Alle Orte» the chosen `target`). Ticked by default.
// - «Fehlt»: open items of the scope whose name was not scanned. Ticked (→ used up) by default when the name has a
//   code; names without any code cannot be scanned: unticked, «kein Code: von Hand prüfen». A ticked item is either
//   «Aufgebraucht» (default) or «Aufgebraucht + Nachkaufen» (decision 6).
// - Unknown codes: «Produkt zuordnen» (then counted under its name) or «Ignorieren».

import { normalizeName, sameName } from '../helpers.js';
import { inversePatch, unitKind } from './pantry-scan.js';

/** The open Inventur of this device (localStorage). */
export const INVENTORY_KEY = 'shoppinglist.inventory';
/** Scope of the last Inventur started from «Alle Orte» (device only). */
export const INVENTORY_SCOPE_KEY = 'shoppinglist.inventory-scope';
/** Camera of the Inventur dialog switched off (keyboard-wedge scanner), device only. */
export const INVENTORY_CAMERA_KEY = 'shoppinglist.inventory-camera';
/** Scope value of «Alle Orte». */
export const ALL_PLACES = 'all';

const VERSION = 1;
const MAX_NAMES = 1000;
const MAX_UNKNOWN = 200;
const MAX_COUNT = 9999;

/** A new, empty session of the device's account (`owner`: its address, `shoppinglist.owner`; null for a guest). */
export function newInventory({ scope = ALL_PLACES, target = null, owner = null, now = Date.now() } = {}) {
    return { version: VERSION, owner: owner || null, scope: scope || ALL_PLACES, target: target || null, counts: [], unknown: [], choices: {}, started_at: now };
}

const text = (value, max = 255) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

/**
 * The stored session (JSON) or null when there is none, it cannot be read or it belongs to another account than
 * `owner` (the device's account, null for a guest): on a shared device the next account never sees (or applies) the
 * counted names and codes of the previous one. Bad entries are dropped.
 */
export function parseInventory(json, owner = null) {
    let value;
    try {
        value = typeof json === 'string' ? JSON.parse(json) : json;
    } catch {
        return null;
    }
    if (!value || typeof value !== 'object' || value.version !== VERSION) return null;
    if ((typeof value.owner === 'string' ? value.owner : null) !== (owner || null)) return null;
    const counts = (Array.isArray(value.counts) ? value.counts : [])
        .map((entry) => ({ name: text(entry?.name), count: Math.min(MAX_COUNT, Math.floor(Number(entry?.count))) }))
        .filter((entry) => entry.name && entry.count > 0)
        .slice(0, MAX_NAMES);
    const unknown = (Array.isArray(value.unknown) ? value.unknown : [])
        .filter((entry) => text(entry?.code) && ['gtin', 'other'].includes(entry?.kind))
        .map((entry) => ({ kind: entry.kind, code: text(entry.code), raw: text(entry.raw) || text(entry.code), format: text(entry.format, 20) || null, display: text(entry.display) || text(entry.code) }))
        .slice(0, MAX_UNKNOWN);
    const choices = {};
    for (const [key, choice] of Object.entries(value.choices && typeof value.choices === 'object' ? value.choices : {})) {
        if (typeof key !== 'string' || !choice || typeof choice !== 'object') continue;
        const clean = {};
        if (typeof choice.ticked === 'boolean') clean.ticked = choice.ticked;
        if (typeof choice.restock === 'boolean') clean.restock = choice.restock;
        if (Object.keys(clean).length) choices[key] = clean;
    }

    return {
        version: VERSION,
        owner: owner || null,
        scope: text(value.scope, 64) || ALL_PLACES,
        target: text(value.target, 64) || null,
        counts,
        unknown,
        choices,
        started_at: Number.isFinite(Number(value.started_at)) ? Number(value.started_at) : Date.now(),
    };
}

/** The scope if it still exists (a place may have been deleted meanwhile), otherwise «Alle Orte». */
export function inventoryScope(places, scope) {
    if (scope === ALL_PLACES || !scope) return ALL_PLACES;

    return (places ?? []).some((place) => place.id === scope) ? scope : ALL_PLACES;
}

/** Ids of the places the scope covers. */
export function scopePlaceIds(places, scope) {
    const ids = (places ?? []).map((place) => place.id);
    if (scope === ALL_PLACES) return ids;

    return ids.includes(scope) ? [scope] : [];
}

/** Count of a name in the session (0 when not scanned). */
export function countOf(session, name) {
    return session?.counts.find((entry) => sameName(entry.name, name))?.count ?? 0;
}

/** The session after `by` more scans of `name` (−1 for undoing one); a name at 0 goes. */
export function countScan(session, name, by = 1) {
    const clean = text(name);
    if (!clean) return session;
    const index = session.counts.findIndex((entry) => sameName(entry.name, clean));
    const counts = [...session.counts];
    if (index < 0) {
        if (by > 0 && counts.length < MAX_NAMES) counts.push({ name: clean, count: Math.min(MAX_COUNT, by) });
    } else {
        const count = Math.min(MAX_COUNT, counts[index].count + by);
        if (count > 0) counts[index] = { ...counts[index], count };
        else counts.splice(index, 1);
    }

    return { ...session, counts };
}

const sameCode = (a, b) => a.kind === b.kind && a.code === b.code;

/** The session with an unknown code (once per code); `added` false when it was there already. */
export function addUnknown(session, code) {
    if (session.unknown.some((entry) => sameCode(entry, code)) || session.unknown.length >= MAX_UNKNOWN) return { session, added: false };
    const entry = { kind: code.kind, code: code.code, raw: code.raw ?? code.code, format: code.format ?? null, display: code.display ?? code.code };

    return { session: { ...session, unknown: [...session.unknown, entry] }, added: true };
}

/** The session without the unknown code (assigned to a product, or «Ignorieren»). */
export function removeUnknown(session, code) {
    return { ...session, unknown: session.unknown.filter((entry) => !sameCode(entry, code)) };
}

/** The session with a choice of the result view (`key` of a row: `ticked`, `restock`). */
export function setChoice(session, key, patch) {
    return { ...session, choices: { ...session.choices, [key]: { ...session.choices[key], ...patch } } };
}

/** «Alle nachkaufen» / «Keine nachkaufen»: `restock` for every ticked missing row. */
export function setAllRestock(session, missing, restock) {
    const choices = { ...session.choices };
    for (const row of missing ?? []) {
        if (row.ticked) choices[row.key] = { ...choices[row.key], restock: Boolean(restock) };
    }

    return { ...session, choices };
}

/** «Gescannt n»: every scan of a known product plus the unknown codes. */
export function scannedCount(session) {
    return (session?.counts ?? []).reduce((sum, entry) => sum + entry.count, 0) + (session?.unknown?.length ?? 0);
}

const amountOf = (item) => (Number(item?.amount) > 0 ? Number(item.amount) : 1);
const newKey = (name) => `new:${normalizeName(name)}`;
const missingKey = (item) => `missing:${item.id}`;

/**
 * Result of the Inventur (see the top of the file).
 *
 * @param {object} options
 * @param {object} options.session the Inventur session
 * @param {object[]} options.items items of all places (without rows waiting for undo), in the shown order
 * @param {object[]} options.places the places (pantry lists), in the user's order
 * @param {(name: string) => boolean} [options.hasCode] whether the product name has any code (own or household)
 * @returns {{ found: object[], added: object[], missing: object[], unknown: object[], scanned: number, placeIds: string[] }}
 */
export function inventoryDiff({ session, items, places, hasCode = () => true }) {
    const placeIds = scopePlaceIds(places, session.scope);
    const inScope = (items ?? []).filter((item) => placeIds.includes(item.shopping_list_id));
    const open = inScope.filter((item) => !item.done);
    const target = session.scope === ALL_PLACES
        ? (placeIds.includes(session.target) ? session.target : null)
        : (placeIds[0] ?? null);
    const found = [];
    const added = [];
    for (const { name, count } of session.counts) {
        const matches = open.filter((item) => sameName(item.name, name));
        if (matches.length) {
            const measure = matches.some((item) => unitKind(item.unit) === 'measure');
            const item = matches[0];
            const app = matches.reduce((sum, each) => sum + amountOf(each), 0);
            const patch = !measure && matches.length === 1 && count !== app ? { amount: count } : null;
            found.push({
                key: `found:${normalizeName(name)}`, name: item.name, count, items: matches, item, app,
                kind: measure ? 'measure' : 'piece', several: matches.length > 1,
                patch, before: patch ? inversePatch(item, patch) : null,
            });
            continue;
        }
        const used = inScope.find((each) => each.done && sameName(each.name, name)) ?? null;
        const key = newKey(name);
        const ticked = session.choices[key]?.ticked ?? true;
        if (used) {
            const amount = unitKind(used.unit) === 'measure' ? (Number(used.amount) > 0 ? used.amount : null) : count;
            const patch = { done: false, amount };
            added.push({ key, name: used.name, count, ticked, reopen: used, placeId: used.shopping_list_id, patch, before: inversePatch(used, patch) });
        } else {
            added.push({ key, name, count, ticked, reopen: null, placeId: target, fields: { name, amount: count, unit: null } });
        }
    }
    const missing = open
        .filter((item) => !session.counts.some((entry) => sameName(entry.name, item.name)))
        .map((item) => {
            const key = missingKey(item);
            const coded = Boolean(hasCode(item.name));
            const ticked = session.choices[key]?.ticked ?? coded;

            return { key, item, hasCode: coded, ticked, restock: ticked && (session.choices[key]?.restock ?? false) };
        });

    return { found, added, missing, unknown: [...session.unknown], scanned: scannedCount(session), placeIds, target };
}

/**
 * What «Inventur abschliessen» writes (pure): `updates` (counts of «Gefunden», re-opened «Neu», used up «Fehlt»:
 * { id, patch, before }), `adds` (new items: { placeId, fields }), `restock` (used up items that also go onto a
 * shopping list), `needsPlace` (ticked new names without a place: «Alle Orte» without `target`).
 */
export function inventoryWrites(diff) {
    const updates = [];
    const adds = [];
    const restock = [];
    const needsPlace = [];
    for (const row of diff.found) {
        if (row.patch) updates.push({ id: row.item.id, patch: row.patch, before: row.before, kind: 'count' });
    }
    for (const row of diff.added) {
        if (!row.ticked) continue;
        if (row.reopen) updates.push({ id: row.reopen.id, patch: row.patch, before: row.before, kind: 'reopen' });
        else if (row.placeId) adds.push({ placeId: row.placeId, fields: row.fields });
        else needsPlace.push(row.name);
    }
    for (const row of diff.missing) {
        if (!row.ticked) continue;
        updates.push({ id: row.item.id, patch: { done: true }, before: { done: false }, kind: 'used-up' });
        if (row.restock) restock.push(row.item);
    }

    return { updates, adds, restock, needsPlace };
}

/** Number of item changes of the writes (for the button and the toast). */
export function writesCount(writes) {
    return writes.updates.length + writes.adds.length;
}

/** Ticked missing rows and how many of them are restocked (the bulk control). */
export function restockState(missing) {
    const ticked = (missing ?? []).filter((row) => row.ticked);
    const restocked = ticked.filter((row) => row.restock).length;

    return { ticked: ticked.length, restocked, all: ticked.length > 0 && restocked === ticked.length, none: restocked === 0 };
}

const sameValue = (a, b) => (a ?? null) === (b ?? null);

/**
 * The fields of `before` to put back on undo: only the ones still holding what the apply wrote (`patch`), so a later
 * change (another device, the user) is never overwritten by the undo.
 */
export function restorePatch(current, patch, before) {
    const restore = {};
    for (const [key, value] of Object.entries(before ?? {})) {
        if (sameValue(current?.[key], patch?.[key])) restore[key] = value;
    }

    return Object.keys(restore).length ? restore : null;
}

/**
 * A list created by the apply goes again on undo/rollback only while it is still unused: own, not shared (members,
 * households) and without items besides the ones the apply created (`removedIds`, they may not have left the store yet).
 */
export function listUnused(list, items, removedIds = []) {
    if (!list) return false;
    if (list.is_owner === false || (list.members ?? []).length || (list.households ?? []).length) return false;

    return !(items ?? []).some((item) => item.shopping_list_id === list.id && !removedIds.includes(item.id));
}

/**
 * Writes the result of «Inventur abschliessen» (all or nothing) and returns its undo.
 *
 * Every update's `before` is read from the item right before it is written (the diff may be older: the item may have
 * changed meanwhile); an item gone meanwhile is skipped. A shopping list that has to be created for the restock copies
 * (`listId` '': «+ Neue Einkaufsliste» of the restock dialog) is created first and tracked, so the rollback of an error
 * and the undo remove it again (only while unused, `ops.removeList` decides). An error takes back what was written
 * and is thrown again.
 *
 * @param {{ updates: object[], adds: object[], restock: object[] }} writes `inventoryWrites`
 * @param {string|null} listId the restock list ('' = a new one, null without restock)
 * @param {object} ops
 * @param {(id: string) => Promise<object|null>} ops.getItem the current item (plain), null when gone
 * @param {(id: string, patch: object) => Promise<void>} ops.updateItem
 * @param {(placeId: string, fields: object) => Promise<string>} ops.addItem returns the new id
 * @param {(ids: string[]) => Promise<void>} ops.removeItems
 * @param {() => Promise<string>} ops.createList a new shopping list for the restock copies, returns its id
 * @param {(item: object, listId: string) => Promise<{ listId: string, list: string, copyId: string|null }>} ops.restockCopy
 * @param {(listId: string, removedIds: string[]) => Promise<void>} ops.removeList removes a created list if unused
 * @returns {Promise<{ undo: () => Promise<void>, restocked: number, listName: string }>}
 */
export async function applyInventory(writes, listId, ops) {
    const applied = [];
    const created = [];
    const createdLists = [];
    let restocked = 0;
    let listName = '';
    const undo = async () => {
        for (const { id, patch, before } of [...applied].reverse()) {
            const restore = restorePatch(await ops.getItem(id), patch, before);
            if (restore) await ops.updateItem(id, restore);
        }
        if (created.length) await ops.removeItems([...created]);
        for (const id of createdLists) await ops.removeList(id, [...created]);
    };
    try {
        for (const update of writes.updates) {
            const current = await ops.getItem(update.id);
            if (!current) continue;
            const before = inversePatch(current, update.patch);
            applied.push({ id: update.id, patch: update.patch, before });
            await ops.updateItem(update.id, update.patch);
        }
        for (const add of writes.adds) created.push(await ops.addItem(add.placeId, add.fields));
        let target = listId;
        if (writes.restock.length && !target) {
            target = await ops.createList();
            createdLists.push(target);
        }
        for (const item of writes.restock) {
            const result = await ops.restockCopy({ ...item, done: true }, target);
            target = result.listId;
            listName = result.list;
            if (result.copyId) {
                created.push(result.copyId);
                restocked++;
            }
        }
    } catch (error) {
        await undo().catch((failure) => console.error(failure));
        throw error;
    }

    return { undo, restocked, listName };
}
