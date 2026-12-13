// Scanned code → product name → items (docs/barcode-scanning-plan.md 3.5 and 3.7). Pure and local: works offline
// on the synced `productcodes` (own codes and the ones of the household members).
//
// Order (`resolveCode`): 1. codes bound to the current shop, 2. codes without shop, 3. codes of other shops (only
// when they all name the same product), 4. (phase 6) the public standard codes (`standardcodes`, GTINs of the
// standard products derived from Open Food Facts), only when the user and the household have no code for it. Within
// the first tier with codes the user's own win; one product name (sameName) → found, several → ambiguous (the user
// picks). Nothing → unknown. A result of tier 4 has `standard: true` (and the brand in its option).

import { normalizeCode } from './barcodes.js';
import { sameName } from './helpers.js';

/** Live codes by their normalised code (built once when the codes change, a lookup is then O(1)). */
export function codesIndex(codes) {
    const index = new Map();
    for (const code of codes ?? []) {
        if (code._deleted || !code.code) continue;
        if (!index.has(code.code)) index.set(code.code, []);
        index.get(code.code).push(code);
    }

    return index;
}

/**
 * Public standard codes (synced collection `standardcodes`: { id, code, product_name, brand }) in the shape of the
 * product codes, by code: the last tier of the resolver.
 */
export function standardCodesIndex(standardCodes) {
    const index = new Map();
    for (const row of standardCodes ?? []) {
        if (row._deleted || !row.code || !row.product_name) continue;
        if (!index.has(row.code)) index.set(row.code, []);
        index.get(row.code).push({
            id: row.id, kind: 'gtin', code: row.code, format: null, product_name: row.product_name, store: null, match: null,
            is_own: false, owner_email: null, standard: true, brand: row.brand ?? null,
        });
    }

    return index;
}

/** Product names of the codes, own ones first, each name once (sameName). */
function options(rows) {
    const sorted = [...rows].sort((a, b) => Number(Boolean(b.is_own)) - Number(Boolean(a.is_own)));
    const result = [];
    for (const row of sorted) {
        if (result.some((option) => sameName(option.name, row.product_name))) continue;
        result.push({
            name: row.product_name, own: Boolean(row.is_own), store: row.store ?? null, owner_email: row.owner_email ?? null, id: row.id,
            ...(row.standard ? { standard: true, brand: row.brand ?? null } : {}),
        });
    }

    return result;
}

function decide(code, rows, { ownFirst = true } = {}) {
    const all = options(rows);
    const own = rows.filter((row) => row.is_own);
    const deciding = ownFirst && own.length ? options(own) : all;
    if (deciding.length === 1) return { status: 'found', code, name: deciding[0].name, options: all };

    return { status: 'ambiguous', code, name: null, options: all };
}

/**
 * @param {string} code normalised code (barcodes.js normalizeCode)
 * @param {object} context
 * @param {Map<string, object[]>} [context.index] codesIndex of the codes (or `codes`)
 * @param {object[]} [context.codes]
 * @param {string|null} [context.store] tag of the current shop
 * @param {Map<string, object[]>} [context.standard] standardCodesIndex of the public standard codes (last tier)
 * @param {string[]} [context.altCodes] other readings of the same scan (an 8-digit code valid as EAN-8 and UPC-E,
 *        normalizeCode `altCodes`): looked up after `code` (the camera's format first); own and household codes of any
 *        reading win over the standard codes. The result's `code` is the reading that matched.
 * @returns {{ status: 'found'|'ambiguous'|'unknown', code: string, name: string|null, options: object[], standard?: boolean }}
 */
export function resolveCode(code, { index = null, codes = [], store = null, standard = null, altCodes = [] } = {}) {
    const lookup = index ?? codesIndex(codes);
    const readings = [code, ...(altCodes ?? []).filter((each) => each && each !== code)];
    const here = (row) => Boolean(store && row.store && sameName(row.store, store));
    for (const reading of readings) {
        const rows = lookup.get(reading) ?? [];
        const tiers = [rows.filter(here), rows.filter((row) => !row.store)];
        for (const tier of tiers) {
            if (tier.length) return decide(reading, tier);
        }
        const elsewhere = rows.filter((row) => row.store && !here(row));
        if (elsewhere.length) return decide(reading, elsewhere, { ownFirst: false });
    }
    for (const reading of readings) {
        const standardRows = standard?.get(reading) ?? [];
        if (standardRows.length) return { ...decide(reading, standardRows, { ownFirst: false }), standard: true };
    }

    return { status: 'unknown', code, name: null, options: [] };
}

/**
 * A raw scan (keyboard scanner, typed, later the camera) all the way: normalised code, resolution, the product of
 * the name (own first, then the standard product) and the items of that name (open ones first).
 *
 * @returns {null|{ normalized: object, status: string, name: string|null, options: object[], product: object|null, items: object[] }}
 *          null when the value is no storable code (wrong check digit)
 */
export function resolveScan(raw, { codes = [], index = null, standard = null, products = [], items = [], store = null, format = null } = {}) {
    const normalized = normalizeCode(raw, format);
    if (!normalized) return null;
    const result = resolveCode(normalized.code, { index, codes, store, standard: normalized.kind === 'gtin' ? standard : null, altCodes: normalized.altCodes ?? [] });
    const product = result.name
        ? (products.find((each) => !each.is_public && sameName(each.name, result.name)) ?? products.find((each) => sameName(each.name, result.name)) ?? null)
        : null;
    const named = result.name ? items.filter((item) => sameName(item.name, result.name)) : [];

    return { ...result, normalized, product, items: [...named.filter((item) => !item.done), ...named.filter((item) => item.done)] };
}

/**
 * Codes of household members the user no longer shares a household with (`/me` `code_owners`), e.g. of a deleted
 * account whose codes never arrive as deletions: their ids, to drop them on the device.
 */
export function staleForeignCodes(codes, owners) {
    if (!Array.isArray(owners)) return [];
    const known = new Set(owners.map((email) => String(email).toLowerCase()));

    return (codes ?? []).filter((code) => !code.is_own && !known.has(String(code.owner_email ?? '').toLowerCase())).map((code) => code.id);
}
