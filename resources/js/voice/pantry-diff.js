// Voice input in the Vorrat (package 3): the operations of the session (from the AI, POST /voice/interpret, or the
// local parser as fallback) compared with the items of the chosen scope. Built on the Inventur (scanner/inventory.js:
// scope, `inversePatch`, `applyInventory`, `restorePatch`), extended for amounts with units and for «not mentioned»
// without its barcode rule. Pure, tests tests/js/voice-pantry-diff.test.js (with the fixtures of tests/Fixtures/voice).
//
// Operations (`entries`, accumulated per product by `addOperations` in session.js):
// - `set` (Inventur): the stock is now this amount → «gesetzt» (amount converted into the item's unit: 0.5 kg → 500 g),
//   0 → «entfällt», the same → «unverändert»; no open item: a used up one comes back («wieder da»), else «neu».
// - `add` (Einräumen): «mehr» (`mergedAmount`), «wieder da», «neu».
// - `consume` (Aufbrauchen; «keine Milch mehr» in any mode): «weniger» by the amount, nothing left or no amount →
//   «entfällt» (used up, never deleted); not there → «unverändert».
// Not mentioned open items of the scope (one place or «Alle Orte», optionally one category via `categoryOf`) are
// proposed as used up only in the mode «Inventur» with «nicht Genanntes entfernen» on (`removal`, default off): the
// separate block `missing`, applied only with its own confirmation (the sheet). Quantities without a number
// («ein paar») go to the note. A spoken name that fits several items asks (`change: 'choose'`).

import { mergedAmount, metricUnit, normalizeName } from '../helpers.js';
import { ALL_PLACES, scopePlaceIds } from '../scanner/inventory.js';
import { inversePatch as inverse } from '../scanner/pantry-scan.js';
import { splitDescriptors, unitStatus } from './classify.js';
import { canonicalName, matchItem, matchReason, nameRelation } from './match.js';
import { editedEntry, rowCorrection, withNote } from './preview.js';
import { ACCEPT, REVERT } from './repair.js';

const round = (value) => Math.round(value * 1000) / 1000;
const unitKey = (unit) => String(unit ?? '').toLowerCase().replace(/\.$/, '');

/**
 * `amount` in `from` expressed in `to`: the same unit (or both none), metric units of one measure (g/kg, ml/cl/dl/l),
 * a piece-like unit of the item when nothing was said («drei Eier» for «Eier 2 Stk.»); null when they do not convert.
 */
export function convertAmount(amount, from, to) {
    if (amount === null || amount === undefined) return null;
    if (unitKey(from) === unitKey(to)) return round(amount);
    if (!from && to && !metricUnit(to)) return round(amount);
    const [source, target] = [metricUnit(from), metricUnit(to)];
    if (!source || !target || source[0] !== target[0]) return null;

    return round((amount * source[1]) / target[1]);
}

/** Items of the scope (places of `scope`, optionally one category). */
export function scopeItems({ items, places, scope, category = null, categoryOf = () => null }) {
    const ids = scopePlaceIds(places, scope ?? ALL_PLACES);

    return (items ?? []).filter((item) => ids.includes(item.shopping_list_id) && (!category || categoryOf(item.name) === category));
}

/** The place new items go to: the scope's place, else the chosen `target` (null: ask). */
export function newItemPlace({ places, scope, target }) {
    const ids = scopePlaceIds(places, scope ?? ALL_PLACES);
    if (scope && scope !== ALL_PLACES) return ids[0] ?? null;

    return ids.includes(target) ? target : null;
}

function fieldsOf(entry, known) {
    const fields = { name: canonicalName(entry.name, known), amount: entry.amount ?? null, unit: entry.amount !== null && entry.amount !== undefined ? entry.unit ?? null : null };
    if (entry.note) fields.note = entry.note;

    return fields;
}

function change(entry, item, { placeId, known }) {
    const op = entry.op;
    const open = item && !item.done ? item : null;
    const used = item && item.done ? item : null;
    if (op === 'consume' || entry.used_up) {
        if (!open) return { change: 'same', reason: 'absent' };
        if (entry.used_up || entry.amount === null || entry.amount === undefined) return { change: 'gone', patch: { done: true } };
        const by = convertAmount(entry.amount, entry.unit, open.unit);
        if (by === null) return { change: 'gone', patch: { done: true } };
        const left = round((Number(open.amount) > 0 ? Number(open.amount) : 1) - by);

        return left > 0 ? { change: 'less', patch: { amount: left }, result: { amount: left, unit: open.unit } } : { change: 'gone', patch: { done: true } };
    }
    if (op === 'set') {
        if (open) {
            if (entry.amount === null || entry.amount === undefined) {
                const noted = withNote({}, entry.note, open);

                return 'note' in noted ? { change: 'set', patch: noted, result: { amount: open.amount, unit: open.unit } } : { change: 'same', reason: 'kept' };
            }
            const converted = convertAmount(entry.amount, entry.unit, open.unit);
            const patch = converted === null ? { amount: entry.amount, unit: entry.unit ?? null } : { amount: converted };
            if (patch.amount === 0) return { change: 'gone', patch: { done: true } };
            const same = converted !== null && Number(open.amount ?? (open.unit ? null : 1)) === converted;

            const noted = withNote(patch, entry.note, open);
            if (same && 'note' in noted) return { change: 'set', patch: { note: noted.note }, result: { amount: open.amount, unit: open.unit } };

            return same ? { change: 'same', reason: 'equal' } : { change: 'set', patch: noted, result: { amount: patch.amount, unit: 'unit' in patch ? patch.unit : open.unit } };
        }
        if (entry.amount === 0) return { change: 'same', reason: 'absent' };
    }
    // add (and set without an open item)
    if (open) {
        const merged = mergedAmount(open, { amount: entry.amount ?? null, unit: entry.amount !== null && entry.amount !== undefined ? entry.unit : open.unit });
        if (merged !== null) return { change: 'more', patch: withNote({ amount: merged }, entry.note, open), result: { amount: merged, unit: open.unit } };

        return { change: 'new', fields: fieldsOf(entry, known), placeId, mismatch: open };
    }
    if (used) {
        const patch = entry.amount !== null && entry.amount !== undefined
            ? { done: false, amount: convertAmount(entry.amount, entry.unit, used.unit) ?? entry.amount, ...(convertAmount(entry.amount, entry.unit, used.unit) === null ? { unit: entry.unit ?? null } : {}) }
            : { done: false };

        return { change: 'reopen', patch: withNote(patch, entry.note, used), result: { amount: patch.amount ?? used.amount, unit: 'unit' in patch ? patch.unit : used.unit } };
    }

    return { change: 'new', fields: fieldsOf(entry, known), placeId };
}

/** «Als neue Einheit anlegen» in the session's unit decisions. */
export const CREATE_UNIT = '__create';

/** Key of a unit decision (case and a trailing dot ignored). */
export function unitChoiceKey(unit) {
    return normalizeName(unit).replace(/\.$/, '');
}

/** Units to create before the writes: the new units the user confirmed in ticked rows. */
export function unitsToCreate(rows) {
    const names = [];
    for (const row of rows ?? []) {
        if (row.selected && row.unitStatus?.decision === CREATE_UNIT && !names.some((each) => unitChoiceKey(each) === unitChoiceKey(row.unitStatus.unit))) names.push(row.unitStatus.unit);
    }

    return names;
}

/**
 * Rows of the preview and the block of not mentioned items.
 *
 * @param {object} options
 * @param {object[]} options.entries accumulated operations (session.js `addOperations`)
 * @param {object[]} options.items items of all places (not hidden ones)
 * @param {object[]} options.places the places, in the user's order
 * @param {string} options.scope place id or 'all'
 * @param {string|null} [options.target] place of new items in «Alle Orte»
 * @param {string} [options.mode] add | use | inventory
 * @param {boolean} [options.removal] «nicht Genanntes entfernen» (Inventur only)
 * @param {string|null} [options.category] only this category (`categoryOf`)
 * @param {(name: string) => string|null} [options.categoryOf]
 * @param {object} [options.choices] { key: { selected, item } } (`item`: an id chosen for an ambiguous name)
 * @param {object} [options.edits] { key: { name, amount, unit, note } }
 * @param {string[]} [options.known] product names (synonyms keep the user's own name)
 * @param {object} [options.repairs] decisions on corrections { id: 'accept' | 'revert' | name } (session `repairs`)
 * @param {string[]|null} [options.units] the app's and the user's units: rows get `unitStatus` (null: not checked)
 * @param {object} [options.unitChoices] decisions on new units { folded unit: 'create' | a known unit } (session `units`)
 */
export function pantryRows({
    entries, items, places, scope, target = null, mode = 'add', removal = false, category = null, categoryOf = () => null,
    choices = {}, edits = {}, known = [], repairs = {}, units = null, unitChoices = {},
}) {
    const pool = scopeItems({ items, places, scope });
    const placeId = newItemPlace({ places, scope, target });
    const matched = new Set();
    const rows = (entries ?? []).map((given) => {
        // A correction the user reverted («Sanft» behalten) or answered with another name: the entry is that name and
        // matched again by it (the AI's ref belonged to the corrected name).
        const decision = given.correction ? repairs[given.correction.id] ?? null : null;
        const original = decision === REVERT ? { ...given, name: given.correction.heard, itemId: null }
            : decision && decision !== ACCEPT ? { ...given, name: decision, itemId: null } : given;
        const edit = edits[original.key];
        const said = editedEntry(original, edit);
        const correction = edit ? null : rowCorrection(given.correction ?? null, { decision, uncertain: Boolean(given.uncertain), applied: original.name });
        const byId = original.itemId ? pool.find((item) => item.id === original.itemId) ?? null : null;
        let found = byId ? { item: byId, reason: original.match ?? nameRelation(said.name, byId.name) ?? 'model' }
            : matchItem({ name: said.name, items: [...pool].sort((a, b) => Number(a.done) - Number(b.done)), chosen: choices[original.key]?.item ?? null });
        // A second amount in a unit that does not convert: a new item, never a second change of the same one.
        if (original.separate && found.item && matched.has(found.item.id)) found = { item: null };
        // The unit: known (the app's, the user's, or the one the matched item uses already) or new; a new unit mapped
        // to a known one by the user («Säckli» → «Pck.») is read with that unit.
        const unitList = units && found.item?.unit ? [...units, found.item.unit] : units;
        const status = unitList && said.amount !== null && said.amount !== undefined ? unitStatus(said.unit, unitList) : null;
        const decided = status?.status === 'new' ? unitChoices[unitChoiceKey(status.unit)] ?? null : null;
        const entry = decided && decided !== CREATE_UNIT ? { ...said, unit: decided } : status?.status === 'known' ? { ...said, unit: status.unit } : said;
        const base = {
            key: original.key, name: found.item && !edit ? found.item.name : entry.name, amount: entry.amount ?? null, unit: entry.unit ?? null, note: entry.note ?? null,
            op: entry.op, edited: Boolean(edit), from: original.from ?? [], correction, review: Boolean(correction?.review),
            // What was said for it and why it matched (exact, synonym, related, model), the amounts added up.
            said: original.name, match: found.item ? found.reason ?? null : null, parts: !edit && original.parts?.length > 1 ? original.parts : null,
            unitStatus: decided ? { ...status, decision: decided } : status,
        };
        if (found.ambiguous) {
            return { ...base, change: 'choose', options: found.ambiguous, item: null, selected: false };
        }
        if (found.item) matched.add(found.item.id);
        const result = change(entry, found.item, { placeId, known });
        const row = { ...base, item: found.item && result.change !== 'new' ? found.item : null, ...result };
        // A new item gets the synonym's main name («Pasta» → «Teigwaren»): shown so, with what was said.
        if (row.change === 'new') {
            row.name = row.fields?.name ?? row.name;
            row.match = null;
        }
        if (row.patch && row.item) row.before = inverse(row.item, row.patch);
        if (row.change === 'new' && !row.placeId) row.needsPlace = true;
        // A unit the app does not know: unticked («bitte prüfen») until mapped or confirmed as a new unit.
        if (row.unitStatus?.status === 'new' && !row.unitStatus.decision && row.change !== 'same') row.review = true;
        row.selected = row.change === 'same' ? false : (choices[original.key]?.selected ?? !row.review);

        return row;
    });
    const missing = mode === 'inventory' && removal
        ? scopeItems({ items, places, scope, category, categoryOf })
            .filter((item) => !item.done && !matched.has(item.id))
            .map((item) => {
                const key = `missing:${item.id}`;

                return { key, name: item.name, amount: item.amount ?? null, unit: item.unit ?? null, item, change: 'gone', patch: { done: true }, before: { done: false }, selected: choices[key]?.selected ?? true };
            })
        : [];

    return { rows, missing, placeId };
}

/** Counts of the ticked rows (and the ticked not mentioned items) for «Übernehmen (…)». */
export function pantrySummary(rows, missing = []) {
    const ticked = (rows ?? []).filter((row) => row.selected && !['same', 'choose'].includes(row.change));
    const gone = (missing ?? []).filter((row) => row.selected);

    return {
        added: ticked.filter((row) => row.change === 'new').length,
        changed: ticked.filter((row) => ['more', 'less', 'set', 'reopen'].includes(row.change)).length,
        removed: ticked.filter((row) => row.change === 'gone').length + gone.length,
        missing: gone.length,
        total: ticked.length + gone.length,
        needsPlace: ticked.some((row) => row.needsPlace),
    };
}

/** What «Übernehmen» writes (`applyInventory` shape); the not mentioned ones only with `confirmed`. */
export function pantryWrites(rows, missing = [], { confirmed = false } = {}) {
    const updates = [];
    const adds = [];
    for (const row of rows ?? []) {
        if (!row.selected || ['same', 'choose'].includes(row.change)) continue;
        if (row.change === 'new') {
            if (row.placeId) adds.push({ placeId: row.placeId, fields: row.fields });
        } else if (row.item && row.patch) {
            updates.push({ id: row.item.id, patch: row.patch, before: row.before, kind: row.change });
        }
    }
    if (confirmed) {
        for (const row of missing ?? []) if (row.selected) updates.push({ id: row.item.id, patch: row.patch, before: row.before, kind: 'used-up' });
    }

    return { updates, adds, restock: [] };
}

/** Local fallback (no AI, offline or failed): parsed items → operations of the mode («keine …» = used up). */
export function localOperations(parsed, mode, { known = [] } = {}) {
    const op = mode === 'inventory' ? 'set' : mode === 'use' ? 'consume' : 'add';

    return (parsed ?? []).map((item) => {
        // «Bio Eier aus dem Tessin»: Eier, Notiz «Bio, aus dem Tessin» (classify.js; known names stay).
        const { name, note } = splitDescriptors(item.name, { known, note: item.note ?? null });

        return {
            op: item.none ? 'consume' : op,
            ref: null,
            name,
            amount: item.none ? null : item.amount ?? null,
            unit: item.none ? null : item.unit ?? null,
            note,
            used_up: Boolean(item.none) || (op === 'consume' && (item.amount === null || item.amount === undefined)),
            ...(item.more ? { more: true } : {}),
            ...(item.fix ? { fix: true } : {}),
        };
    });
}

/**
 * The model's operations made safe for the mode (deterministic, also for older servers and other providers): in the
 * mode Inventur a mention is the stock, so an `add` becomes a `set` marked `more` (`addOperations` sums the mentions
 * up, a first mention sets), in the mode Einräumen a `set` an `add`; a used up `consume` carries no amount or unit (the real run of 2026-12-27 read «Keine
 * Milch mehr» as «2 l»).
 *
 * @param {object[]} operations
 * @param {'add'|'use'|'inventory'} mode
 */
export function modeOperations(operations, mode) {
    return (operations ?? []).map((op) => {
        let next = op;
        if (mode === 'inventory' && op.op === 'add') next = { ...next, op: 'set', more: true };
        if (mode === 'add' && op.op === 'set') next = { ...next, op: 'add' };
        if (next.op === 'consume' && next.used_up) next = { ...next, amount: null, unit: null };

        return next;
    });
}

/**
 * The scope's item of every operation and why (match.js): with the model's ref (`itemId`) the reason from the
 * sentences (`matchReason`: said, synonym, general name or only the model), without one the item the name means
 * (exact, synonym, general name; several fitting items stay unresolved, the row asks). So mentions of one product
 * under different names add up in `addOperations` («Pasta» + «Teigwaren»).
 *
 * @param {object[]} operations
 * @param {{ items: object[], text?: string }} options the scope's items, the sentences of the operations
 */
export function resolveOperations(operations, { items, text = '' }) {
    const ordered = [...(items ?? [])].sort((a, b) => Number(a.done) - Number(b.done));

    return (operations ?? []).map((op) => {
        if (op.itemId) {
            const item = ordered.find((each) => each.id === op.itemId);

            return item && !op.match ? { ...op, match: matchReason(item.name, text) } : op;
        }
        if (!op.name) return op;
        const found = matchItem({ name: op.name, items: ordered });

        return found.item ? { ...op, itemId: found.item.id, match: found.reason } : op;
    });
}

/** Short form of the accumulated operations for the AI's context («earlier»): refs instead of ids. */
export function previewContext(entries, refOf) {
    return (entries ?? []).slice(-100).map((entry) => ({
        ref: entry.itemId ? refOf(entry.itemId) ?? null : null,
        name: entry.name,
        op: entry.op,
        amount: entry.amount ?? null,
        unit: entry.unit ?? null,
    }));
}

export const entryKey = (name, itemId = null) => (itemId ? `item:${itemId}` : `n:${normalizeName(name)}`);
