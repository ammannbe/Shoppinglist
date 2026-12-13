// Product codes in the product dialog and the item edit dialog (pure helpers, tested in tests/js/product-codes.test.js):
// the rows of a product name, adding a typed/pasted/scanned code (with the «move it?» question when the user's own
// code points to another product), the renaming hooks and the search by code of #/products.

import { codeReadings, displayCode, formatLabel, isInStore, isInStoreCode, normalizeCode, searchDigits } from './barcodes.js';
import { normalizeName, sameName, uuid7 } from './helpers.js';

/** Codes (own and the household members') of a product name, own ones first. */
export function codeRows(codes, name) {
    return (codes ?? [])
        .filter((code) => !code._deleted && sameName(code.product_name, name))
        .map((code) => ({
            id: code.id,
            own: Boolean(code.is_own),
            kind: code.kind,
            code: code.code,
            display: code.kind === 'gtin' ? displayCode(code.code, code.format) : code.code,
            format: code.kind === 'gtin' ? formatLabel(code.code, code.format) : null,
            store: code.store ?? null,
            inStore: code.kind === 'gtin' && isInStore(code.code),
            owner_email: code.owner_email ?? null,
        }))
        .sort((a, b) => Number(b.own) - Number(a.own) || a.display.localeCompare(b.display));
}

/**
 * Public standard codes (`standardcodes`, phase 6) of a product name for the product dialog: read only rows
 * («Standard» with the brand), sorted by the shown code.
 */
export function standardCodeRows(standardCodes, name) {
    return (standardCodes ?? [])
        .filter((row) => !row._deleted && row.code && sameName(row.product_name, name))
        .map((row) => ({
            id: row.id, own: false, standard: true, brand: row.brand ?? null, kind: 'gtin', code: row.code,
            display: displayCode(row.code, null), format: formatLabel(row.code, null), store: null, inStore: false, owner_email: null,
        }))
        .sort((a, b) => a.display.localeCompare(b.display));
}

/** Number of codes per product name (normalised), for the badge in #/products. */
export function codeCounts(codes) {
    const counts = new Map();
    for (const code of codes ?? []) {
        if (code._deleted) continue;
        const key = normalizeName(code.product_name);
        counts.set(key, (counts.get(key) ?? 0) + 1);
    }

    return counts;
}

const sameStore = (a, b) => (a ?? null) === (b ?? null) || (a && b && sameName(a, b));

/**
 * A code to add to a product name.
 *
 * @returns {{ error: 'empty'|'check'|'invalid' } | { doc: object, replaces: string[], moveFrom: string|null, already: boolean, inStore: boolean }}
 *   `replaces`: the user's own codes with the same code and shop (one per code and shop, also on the server);
 *   `moveFrom`: the product they point to now (ask before moving); `already`: the product has it already
 */
export function codeToAdd({ raw, name, store = null, format = null, codes = [], ownerEmail = null }) {
    const text = String(raw ?? '').trim();
    if (!text) return { error: 'empty' };
    // A code typed with spaces or dashes («7610200 000002»): the digits.
    const stripped = /^[\d\s-]+$/.test(text) ? text.replace(/[\s-]/g, '') : text;
    const value = normalizeCode(stripped, format);
    if (!value) return { error: /^\d+$/.test(stripped) && [8, 12, 13, 14].includes(stripped.length) ? 'check' : 'invalid' };
    store = String(store ?? '').trim() || null;
    // An 8-digit code valid as EAN-8 and as UPC-E: the reading already known on the device (own or household) is
    // kept, so one product does not get the same pack under two codes.
    const known = codeReadings(value).find((reading) => (codes ?? []).some((code) => !code._deleted && code.kind === value.kind && code.code === reading));
    const codeValue = known ?? value.code;
    const same = (codes ?? []).filter((code) => !code._deleted && code.is_own && code.kind === value.kind && code.code === codeValue && sameStore(code.store, store));
    const already = same.some((code) => sameName(code.product_name, name));
    const other = same.find((code) => !sameName(code.product_name, name));

    return {
        doc: {
            id: uuid7(), kind: value.kind, code: codeValue, format: codeValue === value.code ? value.format : null, product_name: String(name).trim().slice(0, 255),
            store, match: null, is_own: true, owner_email: ownerEmail,
        },
        replaces: same.map((code) => code.id),
        moveFrom: other?.product_name ?? null,
        already,
        inStore: isInStoreCode(value),
    };
}

/** The user's own codes of a product name (renaming and deleting the product take them along). */
export function ownCodesOf(codes, name) {
    return (codes ?? []).filter((code) => !code._deleted && code.is_own && sameName(code.product_name, name));
}

/** The user's own codes bound to a shop tag (a renamed shop tag takes them along). */
export function ownCodesAt(codes, tag) {
    return (codes ?? []).filter((code) => !code._deleted && code.is_own && code.store && sameName(code.store, tag));
}

/**
 * Product names (normalised) with a code matching the search of #/products: at least 4 digits found in a GTIN
 * (stored or shown form), or the exact text of another code. Null when the search is no code.
 */
export function namesWithCode(codes, query) {
    const digits = searchDigits(query);
    const text = String(query ?? '').trim();
    if (!digits && text.length < 4) return null;
    const names = new Set();
    for (const code of codes ?? []) {
        if (code._deleted) continue;
        const hit = digits
            ? (code.kind === 'gtin' ? code.code.includes(digits) : code.code.replace(/[\s-]/g, '').includes(digits))
            : code.kind === 'other' && code.code === text;
        if (hit) names.add(normalizeName(code.product_name));
    }

    return digits || names.size ? names : null;
}

/**
 * Names that have codes but no product of the user (e.g. a household member's product, or a product deleted
 * meanwhile): listed in #/products under «Codes ohne Produkt» (read only entries, the dialog shows the codes).
 */
export function codeOnlyProducts(codes, products) {
    const known = new Set((products ?? []).map((product) => normalizeName(product.name)));
    const entries = new Map();
    for (const code of codes ?? []) {
        const key = normalizeName(code.product_name);
        if (code._deleted || !key || known.has(key) || entries.has(key)) continue;
        entries.set(key, { id: `code:${key}`, name: code.product_name, is_public: true, code_only: true });
    }

    return [...entries.values()];
}
