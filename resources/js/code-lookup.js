// Open Food Facts suggestion for an unknown barcode (docs/barcode-scanning-plan.md 3.10, phase 6). Opt-in per user
// (`preferences.code_lookup`, settings «Barcode-Scanner»), online only, GTINs only (in-store and other codes mean
// nothing outside the shop). The device asks OUR server (`GET /codes/lookup/{gtin}`, CodeLookupController), which
// asks Open Food Facts with only the GTIN and caches the answer; nothing leaves the device but the code.
//
// Never blocking: the «Neues Produkt» dialogs (Vorrat, Inventur, Einkauf «Produkt zuordnen», «Code zuweisen») open at
// once, the line «Vorschlag: … [Übernehmen]» appears when the answer is there (`state.suggestion`). «Übernehmen» only
// fills the name field: the user still chooses the name, the category comes from the app's own keywords
// (categoryResolver), nothing is created without the user's tap. Once the code is assigned it resolves from the local
// database, so a code is looked up once per user (plus a session cache per device: one request per code).

import { isInStoreCode, normalizeCode } from './barcodes.js';

export const OFF_URL = 'https://world.openfoodfacts.org';
export const OFF_LICENSE_URL = 'https://opendatacommons.org/licenses/odbl/1-0/';

/**
 * Whether a code is looked up: the setting is on, the device is online and it is a GTIN that is no in-store code (an
 * 8-digit code that is also a valid UPC-E never counts as one, `isInStoreCode`).
 */
export function canLookup({ enabled, online, code }) {
    return Boolean(enabled) && Boolean(online) && code?.kind === 'gtin' && /^\d{14}$/.test(code.code ?? '') && !isInStoreCode(code);
}

/**
 * The code sent to the server: the GTIN-14, or for an ambiguous 8-digit code (EAN-8 and UPC-E) its 8 digits, so the
 * server looks up both readings (CodeLookupController).
 */
export function lookupCode(code) {
    return code?.ambiguous ? code.code.slice(6) : code.code;
}

/**
 * The suggestion of a server answer ({ status, suggestion: { name, label, brand, quantity }, url }), null without one
 * (not found, unavailable, no name).
 *
 * @returns {null|{ name: string, label: string, brand: string|null, quantity: string|null, url: string, taken: boolean }}
 */
export function suggestionOf(answer) {
    const name = String(answer?.suggestion?.name ?? '').trim().replace(/\s+/g, ' ').slice(0, 255);
    if (answer?.status !== 'found' || !name) return null;
    const url = typeof answer.url === 'string' && answer.url.startsWith(`${OFF_URL}/`) ? answer.url : OFF_URL;

    return {
        name,
        label: String(answer.suggestion.label ?? name).trim().slice(0, 300) || name,
        brand: answer.suggestion.brand ? String(answer.suggestion.brand).slice(0, 200) : null,
        quantity: answer.suggestion.quantity ? String(answer.suggestion.quantity).slice(0, 200) : null,
        url,
        taken: false,
    };
}

/**
 * One request per code and page session: answers (also «not found») are kept; failures and «unavailable» are not, so
 * a later dialog may ask again (the server caches «unavailable» for 5 minutes anyway).
 *
 * @param {(path: string) => Promise<object>} get API GET (api.js)
 */
export function createCodeLookup(get) {
    const answers = new Map();

    return {
        /** @returns {Promise<object|null>} the suggestion or null */
        lookup(gtin) {
            if (!answers.has(gtin)) {
                const request = get(`/codes/lookup/${gtin}`)
                    .then((answer) => {
                        if (answer?.status === 'unavailable') answers.delete(gtin);
                        return suggestionOf(answer);
                    })
                    .catch(() => {
                        answers.delete(gtin);
                        return null;
                    });
                answers.set(gtin, request);
            }

            return answers.get(gtin);
        },
        size: () => answers.size,
    };
}

/**
 * Asks for a suggestion for the dialog state and sets `state.suggestion` when it arrives, unless the dialog was closed
 * or shows another code meanwhile (`current()` returns the dialog's state now).
 *
 * @param {object} state the dialog state (reactive), gets `suggestion`
 * @param {{ raw: string, format?: string|null }|{ kind: string, code: string }} code scanned code (raw) or normalised
 * @param {{ lookup: ReturnType<typeof createCodeLookup>, enabled: boolean, online: boolean, current: () => object|null }} context
 * @returns {Promise<object|null>} the suggestion set (null: none)
 */
export async function requestSuggestion(state, code, { lookup, enabled, online, current }) {
    const normalized = code?.kind && code?.code ? code : normalizeCode(code?.raw ?? '', code?.format ?? null);
    if (!state || !lookup || !canLookup({ enabled, online, code: normalized })) return null;
    const suggestion = await lookup.lookup(lookupCode(normalized));
    if (!suggestion || current() !== state) return null;
    state.suggestion = suggestion;

    return suggestion;
}

/** «Übernehmen»: the suggested name into the dialog's name field; the caller recomputes the guessed category. */
export function takeSuggestion(state) {
    if (!state?.suggestion) return false;
    state.name = state.suggestion.name;
    state.suggestion.taken = true;

    return true;
}
