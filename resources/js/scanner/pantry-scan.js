// Vorrat scan flows (docs/barcode-scanning-plan.md 4.4, decision 6; phase 3): what a scanned product does to the
// items of the places. Pure and local (tested in tests/js/pantry-scan.test.js); pantry-scan-area.js runs the actions
// on RxDB, shows them as result rows of the scan dialog (or as a toast for keyboard-wedge scans) and undoes them.
//
// Modes (remembered on the device, `MODE_KEY`): «Einlagern» (stock), «Aufbrauchen» (use), «Aufbrauchen + Nachkaufen»
// (use-restock: an item that becomes used up also goes onto a shopping list, the restock action of the Vorrat).
//
// Einlagern (known product):
// - an open item of the name (the target place first; in «Alle Orte» any place): piece-like unit (none, «Stk.»,
//   «Pck.», «Fl.» …) +1 (no amount counts as 1, so it becomes 2); weight/volume unit (g, kg, ml, l …) → nothing is
//   changed silently: «ist schon da» with [+<amount>] (one more package of the stored size) and [Neu erfassen];
// - a used up item of the name → opened again in its place, amount 1 (weight/volume: its stored amount stays);
// - none → a new item in the target place, amount 1 (no target in «Alle Orte»: the place is asked).
// Aufbrauchen: the open item of the name (target place first, then any place): piece-like amount > 1 → −1; at 1,
// without amount or with a weight/volume unit (the package is empty) → used up (+ restock in «+ Nachkaufen»).

import { mergedAmount, sameName } from '../helpers.js';

export const MODES = ['stock', 'use', 'use-restock'];
/** Mode of the Vorrat scan (device only). */
export const MODE_KEY = 'shoppinglist.pantry-scan-mode';

/** A stored mode, or «Einlagern» for nothing/unknown. */
export function scanMode(value) {
    return MODES.includes(value) ? value : 'stock';
}

/** Units that measure weight or volume (lower case, without a trailing dot): never counted up silently. */
export const MEASURE_UNITS = ['mg', 'g', 'gr', 'gramm', 'kg', 'kilo', 'ml', 'cl', 'dl', 'l', 'liter', 'lt', 'el', 'tl', 'prise', 'oz', 'lb'];

/** 'measure' for weight/volume units, 'piece' for everything else (none, «Stk.», «Pck.», «Fl.», «Dose» …). */
export function unitKind(unit) {
    const key = String(unit ?? '').trim().toLowerCase().replace(/\.$/, '');

    return MEASURE_UNITS.includes(key) ? 'measure' : 'piece';
}

const round = (value) => Math.round(value * 1000) / 1000;

/** One more package of a weight/volume item: its stored amount (1 without one). */
export function measureStep(item) {
    return Number(item?.amount) > 0 ? Number(item.amount) : 1;
}

/** Amount after adding `step` (a missing amount counts as one package). */
export function addedAmount(amount, step = 1) {
    return round((amount ?? (step > 0 ? step : 1)) + step);
}

/** Items of the name: the target place first, then (with `everywhere`) the other places. */
function candidates(items, name, placeId, everywhere) {
    const named = (items ?? []).filter((item) => sameName(item.name, name));
    const here = named.filter((item) => placeId && item.shopping_list_id === placeId);
    const elsewhere = everywhere ? named.filter((item) => item.shopping_list_id !== placeId) : [];

    return [...here, ...elsewhere];
}

/** Values of the patched fields before the change (the undo patch). */
export function inversePatch(item, patch) {
    return Object.fromEntries(Object.keys(patch).map((key) => [key, item[key] ?? (key === 'done' ? false : null)]));
}

const change = (kind, item, patch, extra = {}) => ({ kind, item, patch, before: inversePatch(item, patch), ...extra });

/**
 * «Einlagern» of a known product.
 *
 * @param {object} options
 * @param {string} options.name product name of the code
 * @param {object[]} options.items items of all places (without rows waiting for undo)
 * @param {string|null} options.placeId target place (the shown one, or the one chosen in the dialog)
 * @param {boolean} [options.everywhere] «Alle Orte»: open/used up items of any place count
 */
export function decideStock({ name, items, placeId = null, everywhere = false }) {
    const found = candidates(items, name, placeId, everywhere);
    const open = found.find((item) => !item.done);
    if (open) {
        if (unitKind(open.unit) === 'measure') return { kind: 'exists', item: open, step: measureStep(open) };

        return change('increment', open, { amount: addedAmount(open.amount, 1) }, { added: 1 });
    }
    const used = found.find((item) => item.done);
    if (used) {
        const amount = unitKind(used.unit) === 'measure' && Number(used.amount) > 0 ? used.amount : 1;

        return change('reopen', used, { done: false, amount });
    }
    if (!placeId) return { kind: 'ask-place', name };

    return { kind: 'add', placeId, fields: { name, amount: 1, unit: null } };
}

/** [+<amount>] of «ist schon da»: one more package of the stored size. */
export function stepUp(item, step = measureStep(item)) {
    return change('increment', item, { amount: addedAmount(item.amount, step) }, { added: step });
}

/**
 * «Aufbrauchen» of a known product (`restock`: mode «Aufbrauchen + Nachkaufen», the item that becomes used up goes
 * onto a shopping list).
 */
export function decideUse({ name, items, placeId = null, restock = false }) {
    const found = candidates(items, name, placeId, true);
    const open = found.find((item) => !item.done);
    if (!open) {
        const used = found.find((item) => item.done);

        return used ? { kind: 'already-used-up', item: used } : { kind: 'missing', name };
    }
    if (unitKind(open.unit) === 'piece' && Number(open.amount) > 1) {
        return change('decrement', open, { amount: round(open.amount - 1) });
    }

    return change('use-up', open, { done: true }, { restock: Boolean(restock) });
}

/**
 * «Neues Produkt» / «Neu erfassen» dialog submitted (Einlagern): the entered amount goes into the place. An open item
 * of the name there takes it when the units fit (`mergedAmount`), a used up one is opened again with it, otherwise
 * (or with `separate`, «Neu erfassen») a new item.
 */
export function stockFromDialog({ name, items, placeId, amount = 1, unit = null, separate = false }) {
    const fields = { name, amount: amount ?? null, unit: unit || null };
    if (!separate) {
        const here = candidates(items, name, placeId, false);
        const open = here.find((item) => !item.done);
        if (open) {
            const merged = mergedAmount(open, fields);
            if (merged !== null) return change('increment', open, { amount: merged }, { added: fields.amount ?? 1, addedUnit: fields.unit });
        } else {
            const used = here.find((item) => item.done);
            if (used) return change('reopen', used, { done: false, amount: fields.amount, unit: fields.unit });
        }
    }

    return { kind: 'add', placeId, fields };
}

/** Amount typed in the dialog («1,5» too); empty or not positive → null. */
export function dialogAmount(value) {
    const number = Number(String(value ?? '').trim().replace(',', '.'));

    return Number.isFinite(number) && number > 0 ? round(number) : null;
}

/** Where a scan's new item goes in «Alle Orte»: the remembered place if it exists, the only place, else null (ask). */
export function scanPlace(places, lastId = null) {
    if (lastId && places.some((place) => place.id === lastId)) return lastId;

    return places.length === 1 ? places[0].id : null;
}

/**
 * Text of a result row (translation keys, `t` = $t). `amountText({ amount, unit })` formats an amount ('' without),
 * `placeName(id)` the name of a place; `restocked` = { list, open } after «Nachkaufen».
 */
export function rowText(action, { t, amountText, placeName = () => '', restocked = null }) {
    const name = action.item?.name ?? action.name ?? action.fields?.name ?? '';
    const amount = (patch) => amountText({ amount: patch.amount ?? null, unit: patch.unit ?? action.item?.unit ?? null });
    switch (action.kind) {
        case 'increment':
            return t(':name +:added → :amount', {
                name,
                added: amountText({ amount: action.added ?? 1, unit: action.addedUnit ?? (unitKind(action.item.unit) === 'measure' ? action.item.unit : null) }) || '1',
                amount: amount(action.patch),
            });
        case 'decrement':
            return t(':name −1 → :amount', { name, amount: amount(action.patch) });
        case 'exists':
            return t('“:name” (:amount) is already there', { name, amount: amountText(action.item) || action.item.unit || '' });
        case 'reopen':
            return t(':name back in “:place”', { name, place: placeName(action.item.shopping_list_id) });
        case 'add':
            return t(':name new in “:place”', { name, place: placeName(action.placeId) });
        case 'use-up':
            if (restocked?.open) return t(':name used up · already on “:list”', { name, list: restocked.list });
            if (restocked) return t(':name used up · on the shopping list “:list”', { name, list: restocked.list });

            return t(':name used up', { name });
        case 'already-used-up':
            return t(':name is used up already', { name });
        case 'missing':
            return t(':name is not in the pantry', { name });
        default:
            return name;
    }
}

/** Whether a result changed data (then the row offers «Rückgängig»). */
export function changesData(action) {
    return ['increment', 'decrement', 'reopen', 'add', 'use-up'].includes(action?.kind);
}

/**
 * Shop of an in-store code (GTIN-13 prefixes 02/04/20–29, EAN-8 starting with 0 or 2; only unique within one retailer)
 * in the «Neues Produkt» dialog of the Vorrat and the Inventur (phase 6, plan 3.6): there is no current shop there, so
 * the dialog asks («Gilt: Nur bei <Laden> | Überall»), preset with the shop last chosen in a scan dialog
 * (`shoppinglist.scan-store`) if it still exists; '' = everywhere. Other codes: always ''.
 *
 * @param {{ kind: string, code: string }|null} normalized @param {boolean} inStore isInStore(normalized.code)
 * @param {string|null} storedTag @param {string[]} knownTags tags of the choosable shops
 */
export function inStoreShop(normalized, inStore, storedTag, knownTags) {
    if (normalized?.kind !== 'gtin' || !inStore || !storedTag) return '';

    return (knownTags ?? []).includes(storedTag) ? storedTag : '';
}
