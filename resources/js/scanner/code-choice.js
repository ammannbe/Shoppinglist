// «Welches Produkt?» (docs/barcode-scanning-plan.md 3.5, 4.6; phase 4): a scanned code that several products have.
// Pure helpers (tested in tests/js/code-choice.test.js); the dialog lives in the app shell (product-codes-area.js
// `chooseScanProduct`) and is used by the shopping scan, the Vorrat scan and keyboard-wedge scans.
//
// The dialog lists the products the resolver found ambiguous (radio list) with where their codes apply (shop or
// «überall») and whose they are (the user's own assignment or a household member's e-mail). Picking one applies the
// scan to it. «Nur noch diese Zuordnung (für dich)» deletes the user's OTHER own rows of the code (never a household
// member's: those are read only) and, when the picked product only has a household member's row, adds an own one so
// the next scan resolves (own codes win). For an in-store code (EAN «2…») scanned with a current shop, «Nur bei
// <Laden> merken» binds the picked assignment to that shop.

import { isInStore } from '../barcodes.js';
import { sameName } from '../helpers.js';

const live = (rows) => (rows ?? []).filter((row) => !row._deleted);
const atStore = (row, store) => Boolean(store && row.store && sameName(row.store, store));

/**
 * Options of the dialog: one per product name the resolver offers (`names`, in its order: own first), with all rows
 * of the code for that name.
 *
 * @param {object[]} rows the live codes with the scanned code (any shop, own and household members')
 * @param {string[]} names product names to offer
 * @param {{ store?: string|null }} [context] current shop: options bound to it come first
 * @returns {{ name: string, own: boolean, owners: string[], stores: (string|null)[], here: boolean }[]}
 */
export function choiceOptions(rows, names, { store = null } = {}) {
    const options = (names ?? []).map((name, index) => {
        const named = live(rows).filter((row) => sameName(row.product_name, name));

        return {
            name,
            index,
            own: named.some((row) => row.is_own),
            owners: [...new Set(named.filter((row) => !row.is_own).map((row) => row.owner_email).filter(Boolean))],
            stores: [...new Set(named.map((row) => row.store ?? null))],
            here: named.some((row) => atStore(row, store)),
        };
    });

    return options.sort((a, b) => Number(b.here) - Number(a.here) || a.index - b.index).map(({ index, ...option }) => option);
}

/** Whether «Nur bei <Laden> merken» is offered: an in-store GTIN, a current shop, and the product not bound there yet. */
export function canBindCode({ kind, code }, rows, name, store) {
    if (kind !== 'gtin' || !store || !name || !isInStore(code)) return false;

    return !live(rows).some((row) => sameName(row.product_name, name) && atStore(row, store));
}

/**
 * Writes of a choice on the user's own rows of the code.
 *
 * @param {object[]} rows the live codes with the scanned code
 * @param {object} choice
 * @param {string} choice.name the picked product
 * @param {boolean} [choice.only] «Nur noch diese Zuordnung (für dich)»
 * @param {string|null} [choice.bindStore] «Nur bei <Laden> merken»: the shop tag
 * @returns {{ remove: string[], patch: { id: string, store: string }[], insert: { product_name: string, store: string|null }[] }}
 */
export function choiceWrites(rows, { name, only = false, bindStore = null }) {
    const own = live(rows).filter((row) => row.is_own);
    const mine = own.filter((row) => sameName(row.product_name, name));
    const remove = only ? own.filter((row) => !sameName(row.product_name, name)).map((row) => row.id) : [];
    const patch = [];
    const insert = [];
    if (bindStore) {
        if (!mine.some((row) => atStore(row, bindStore))) {
            const everywhere = mine.find((row) => !row.store);
            if (everywhere) patch.push({ id: everywhere.id, store: bindStore });
            else insert.push({ product_name: name, store: bindStore });
        }
    } else if (only && !mine.length) {
        // Only a household member's row names the product: an own one makes the choice stick (own codes win).
        insert.push({ product_name: name, store: null });
    }

    return { remove, patch, insert };
}
