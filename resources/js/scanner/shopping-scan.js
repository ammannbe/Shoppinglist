// Shopping scan «Einkauf» (docs/barcode-scanning-plan.md 3.6, 3.7, 4.5; phase 4): what a scanned product does to the
// items of a shopping list. Pure and local (tested in tests/js/shopping-scan.test.js); shopping-scan-area.js runs the
// actions on RxDB, shows them as result rows of the scan dialog (or as a toast for keyboard-wedge scans) and undoes
// them.
//
// Decision table (`decideShopping`, items of the target list in the shown order):
// - an open item of the name: piece-like unit (none, «Stk.», «Pck.» …, see pantry-scan.js `unitKind`) with a whole
//   amount n > 1 → counts 1/n, 2/n … (counter per item, device only, kept for the scan session) and ticks it at n;
//   otherwise (no amount, 1, weight/volume) ticks it at once;
// - only a done item of the name → «ist schon erledigt» (nothing changes);
// - none → «nicht auf der Liste»: nothing happens without a tap («Hinzufügen (erledigt)», «Mit offenem Eintrag
//   verbinden», «Ignorieren»; Benjamin's decision 5 / question 7).
// Current shop (`currentScanStore`): the list's shop filter when exactly one shop is filtered, else the shop picker of
// the quick entry, else the shop last chosen in the scan dialog (`SCAN_STORE_KEY`, device only), else none. It
// scopes in-store codes in the resolver (code-resolver.js tier 1) and is never written back to the list's filter or
// the quick entry.

import { sameName } from '../helpers.js';
import { inversePatch, unitKind } from './pantry-scan.js';

/** Shop chosen in the scan dialog (device only). */
export const SCAN_STORE_KEY = 'shoppinglist.scan-store';
/** Target list of a scan in «Alle Listen» (device only, last used). */
export const SCAN_LIST_KEY = 'shoppinglist.scan-list';
/** Amounts counted package by package (larger ones tick at once: nobody scans 200 packages). */
export const MAX_COUNTED = 99;

/** Packages to scan for an item: a whole piece-like amount of 2 to MAX_COUNTED, else 1 (ticks at once). */
export function packagesOf(item) {
    const amount = Number(item?.amount);
    if (unitKind(item?.unit) !== 'piece' || !Number.isInteger(amount) || amount < 2 || amount > MAX_COUNTED) return 1;

    return amount;
}

/**
 * A scanned product name on the target list.
 *
 * @param {object} options
 * @param {string} options.name product name of the code
 * @param {object[]} options.items items of the target list in the shown order (without rows waiting for undo)
 * @param {Record<string, number>} [options.counters] packages counted so far per item id (this session)
 * @returns {{ kind: 'count'|'tick'|'already-done'|'not-on-list', item?: object, name?: string, count?: number, total?: number,
 *            patch?: object, before?: object }}
 */
export function decideShopping({ name, items, counters = {} }) {
    const named = (items ?? []).filter((item) => sameName(item.name, name));
    const open = named.find((item) => !item.done);
    if (open) return countPackage(open, counters);
    const done = named.find((item) => item.done);

    return done ? { kind: 'already-done', item: done } : { kind: 'not-on-list', name };
}

/**
 * One package of an open item: 1/n … (n-1)/n counted, n/n ticks it. A counter at or above n (the item was ticked by
 * a scan and unticked by hand since) starts again.
 */
export function countPackage(item, counters = {}) {
    const total = packagesOf(item);
    const previous = Number(counters[item.id] ?? 0);
    const count = (previous >= total ? 0 : previous) + 1;
    if (count < total) return { kind: 'count', item, count, total };
    const patch = { done: true };

    return { kind: 'tick', item, count, total, patch, before: inversePatch(item, patch) };
}

/** Counter of the item after an action, and after undoing it. */
export function countersAfter(action, counters = {}) {
    if (!['count', 'tick'].includes(action?.kind)) return counters;

    return { ...counters, [action.item.id]: action.count };
}
export function countersUndone(action, counters = {}) {
    if (!['count', 'tick'].includes(action?.kind)) return counters;

    return { ...counters, [action.item.id]: action.count - 1 };
}

/** Fields of «Hinzufügen (erledigt)»: the product, ticked, with the current shop (where it was bought). */
export function addDoneFields(name, store = null) {
    return { name: String(name ?? '').trim().slice(0, 255), done: true, amount: null, unit: null, stores: store ? [store] : [] };
}

/**
 * The current shop of a scan: the list's shop filter when exactly one shop is filtered, else the shop of the quick
 * entry, else the one last chosen in the scan dialog (when it still exists), else '' (none).
 */
export function currentScanStore({ filter = [], quickStore = '', stored = null, known = [] } = {}) {
    if (filter?.length === 1) return filter[0];
    if (quickStore) return quickStore;
    if (stored && known.some((tag) => sameName(tag, stored))) return known.find((tag) => sameName(tag, stored));

    return '';
}

/** Target list in «Alle Listen»: the last used one if it still exists, else the first list (in the user's order). */
export function scanTargetList(lists, stored = null) {
    if (stored && (lists ?? []).some((list) => list.id === stored)) return stored;

    return lists?.[0]?.id ?? null;
}

/** «Offen: n · Erledigt: m» of a list. */
export function shoppingSummary(items) {
    const all = items ?? [];

    return { open: all.filter((item) => !item.done).length, done: all.filter((item) => item.done).length };
}

/**
 * «Mit offenem Eintrag verbinden»: the open items of the list, those of the same category first (the category of the
 * scanned product; unknown codes have none, then the shown order stays).
 */
export function connectOptions(items, category = null, categoryOf = () => null) {
    const open = (items ?? []).filter((item) => !item.done);
    if (!category) return open;

    return [...open.filter((item) => categoryOf(item.name) === category), ...open.filter((item) => categoryOf(item.name) !== category)];
}

/** Whether a result changed data (then the row offers «Rückgängig»; counting only changes the counter). */
export function changesShopping(action) {
    return ['count', 'tick', 'add-done'].includes(action?.kind);
}

/** Text of a result row (translation keys, `t` = $t); `listName` is the target list's name. */
export function shoppingRowText(action, { t, listName = '' }) {
    const name = action.item?.name ?? action.name ?? action.fields?.name ?? '';
    switch (action.kind) {
        case 'count':
            return t(':name :count/:total', { name, count: action.count, total: action.total });
        case 'tick':
            return action.total > 1
                ? t(':name :count/:total done', { name, count: action.count, total: action.total })
                : t(':name done', { name });
        case 'already-done':
            return t(':name is done already', { name });
        case 'not-on-list':
            return t(':name is not on “:list”', { name, list: listName });
        case 'add-done':
            return t(':name added to “:list” (done)', { name, list: listName });
        default:
            return name;
    }
}
