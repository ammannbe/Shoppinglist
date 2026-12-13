import { describe, expect, it, vi } from 'vitest';
import { normalizeCode } from '../../resources/js/barcodes.js';
import { canLookup, createCodeLookup, lookupCode, requestSuggestion, suggestionOf, takeSuggestion } from '../../resources/js/code-lookup.js';

const MILK = '07610200000002';
const gtin = (code = MILK) => ({ kind: 'gtin', code });
const found = (attributes = {}) => ({
    status: 'found', code: MILK, source: 'Open Food Facts', license: 'ODbL',
    url: 'https://world.openfoodfacts.org/product/7610200000002',
    suggestion: { name: 'Vollmilch UHT 1 l', label: 'Vollmilch UHT 1 l (Valflora)', product_name: 'Vollmilch UHT', brand: 'Valflora', quantity: '1 l' },
    ...attributes,
});

describe('when a code is looked up', () => {
    it('only with the setting, online, for GTINs that are no in-store codes', () => {
        expect(canLookup({ enabled: true, online: true, code: gtin() })).toBe(true);
        expect(canLookup({ enabled: false, online: true, code: gtin() })).toBe(false);
        expect(canLookup({ enabled: true, online: false, code: gtin() })).toBe(false);
        // In-store (weighed goods, shop labels) and other codes mean nothing outside the shop.
        expect(canLookup({ enabled: true, online: true, code: gtin('02112345012506') })).toBe(false);
        expect(canLookup({ enabled: true, online: true, code: { kind: 'other', code: 'ABC-123' } })).toBe(false);
        expect(canLookup({ enabled: true, online: true, code: null })).toBe(false);
    });

    it('an 8-digit code valid as EAN-8 and UPC-E is no in-store code and goes with its 8 digits (the server asks both readings)', () => {
        const typed = normalizeCode('01234565');
        expect(canLookup({ enabled: true, online: true, code: typed })).toBe(true);
        expect(lookupCode(typed)).toBe('01234565');
        const camera = normalizeCode('01234565', 'upc_e');
        expect(lookupCode(camera)).toBe('00012345000065');
        // A real EAN-8 (camera) starting with 0 stays in-store.
        expect(canLookup({ enabled: true, online: true, code: normalizeCode('01234565', 'ean_8') })).toBe(false);
        expect(lookupCode(gtin())).toBe(MILK);
    });
});

describe('the suggestion of an answer', () => {
    it('takes the name, label, brand and the product link', () => {
        expect(suggestionOf(found())).toEqual({
            name: 'Vollmilch UHT 1 l', label: 'Vollmilch UHT 1 l (Valflora)', brand: 'Valflora', quantity: '1 l',
            url: 'https://world.openfoodfacts.org/product/7610200000002', taken: false,
        });
    });

    it('is none for not found, unavailable or nameless answers, and never links elsewhere', () => {
        expect(suggestionOf({ status: 'not_found', code: MILK })).toBeNull();
        expect(suggestionOf({ status: 'unavailable', code: MILK })).toBeNull();
        expect(suggestionOf(found({ suggestion: { name: '  ' } }))).toBeNull();
        expect(suggestionOf(null)).toBeNull();
        expect(suggestionOf(found({ url: 'https://evil.example/x' })).url).toBe('https://world.openfoodfacts.org');
        expect(suggestionOf(found({ suggestion: { name: 'Milch' } }))).toMatchObject({ name: 'Milch', label: 'Milch', brand: null });
    });
});

describe('the lookup on the device', () => {
    it('asks the server once per code and keeps the answer (also «not found»)', async () => {
        const get = vi.fn(async (path) => (path.endsWith(MILK) ? found() : { status: 'not_found' }));
        const lookup = createCodeLookup(get);
        await expect(lookup.lookup(MILK)).resolves.toMatchObject({ name: 'Vollmilch UHT 1 l' });
        await lookup.lookup(MILK);
        await expect(lookup.lookup('04006381333931')).resolves.toBeNull();
        await lookup.lookup('04006381333931');
        expect(get).toHaveBeenCalledTimes(2);
        expect(get).toHaveBeenCalledWith(`/codes/lookup/${MILK}`);
    });

    it('asks again after «unavailable» or an error', async () => {
        const get = vi.fn()
            .mockResolvedValueOnce({ status: 'unavailable' })
            .mockRejectedValueOnce(new Error('offline'))
            .mockResolvedValueOnce(found());
        const lookup = createCodeLookup(get);
        await expect(lookup.lookup(MILK)).resolves.toBeNull();
        await expect(lookup.lookup(MILK)).resolves.toBeNull();
        await expect(lookup.lookup(MILK)).resolves.toMatchObject({ name: 'Vollmilch UHT 1 l' });
        expect(get).toHaveBeenCalledTimes(3);
    });
});

describe('the suggestion in the dialog', () => {
    it('lands in the dialog state while it is still open for that code', async () => {
        const lookup = createCodeLookup(async () => found());
        const state = { name: '', suggestion: null };
        let current = state;
        await requestSuggestion(state, { raw: '7610200000002', format: 'ean_13' }, { lookup, enabled: true, online: true, current: () => current });
        expect(state.suggestion).toMatchObject({ name: 'Vollmilch UHT 1 l' });

        // Closed (or another code) meanwhile: nothing is set.
        const other = { name: '', suggestion: null };
        current = null;
        await requestSuggestion(other, gtin(), { lookup, enabled: true, online: true, current: () => current });
        expect(other.suggestion).toBeNull();
    });

    it('asks nothing with the setting off, offline or for in-store codes', async () => {
        const get = vi.fn(async () => found());
        const lookup = createCodeLookup(get);
        const state = { name: '', suggestion: null };
        const current = () => state;
        await requestSuggestion(state, gtin(), { lookup, enabled: false, online: true, current });
        await requestSuggestion(state, gtin(), { lookup, enabled: true, online: false, current });
        await requestSuggestion(state, { raw: '2112345012506' }, { lookup, enabled: true, online: true, current });
        await requestSuggestion(state, { raw: 'ABC-123' }, { lookup, enabled: true, online: true, current });
        expect(get).not.toHaveBeenCalled();
        expect(state.suggestion).toBeNull();
    });

    it('«Übernehmen» fills only the name field', () => {
        const state = { name: 'Milch', category: 'dairy', suggestion: suggestionOf(found()) };
        expect(takeSuggestion(state)).toBe(true);
        expect(state).toMatchObject({ name: 'Vollmilch UHT 1 l', category: 'dairy' });
        expect(state.suggestion.taken).toBe(true);
        expect(takeSuggestion({ name: 'x', suggestion: null })).toBe(false);
    });
});
