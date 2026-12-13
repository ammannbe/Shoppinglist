import { describe, expect, it } from 'vitest';
import { codesIndex, resolveCode, resolveScan, staleForeignCodes, standardCodesIndex } from '../../resources/js/code-resolver.js';

const MILK = '07610200000002';
const code = (id, attributes = {}) => ({ id, kind: 'gtin', code: MILK, product_name: 'Milch', store: null, is_own: true, owner_email: 'me@example.com', ...attributes });

describe('resolving a code', () => {
    it('finds the product of a code, unknown codes are unknown', () => {
        const codes = [code('a')];
        expect(resolveCode(MILK, { codes })).toMatchObject({ status: 'found', name: 'Milch' });
        expect(resolveCode('04006381333931', { codes })).toEqual({ status: 'unknown', code: '04006381333931', name: null, options: [] });
    });

    it('prefers the codes of the current shop, then the ones without shop', () => {
        const codes = [code('a', { product_name: 'Milch' }), code('b', { product_name: 'M-Drink', store: 'M' }), code('c', { product_name: 'Coop Milch', store: 'C' })];
        expect(resolveCode(MILK, { codes, store: 'm' })).toMatchObject({ status: 'found', name: 'M-Drink' });
        expect(resolveCode(MILK, { codes, store: 'D' })).toMatchObject({ status: 'found', name: 'Milch' });
        expect(resolveCode(MILK, { codes })).toMatchObject({ status: 'found', name: 'Milch' });
    });

    it('uses codes of other shops only when they name one product', () => {
        const one = [code('b', { product_name: 'Gruyère', store: 'M' }), code('c', { product_name: 'gruyère ', store: 'C' })];
        expect(resolveCode(MILK, { codes: one })).toMatchObject({ status: 'found', name: 'Gruyère' });
        const two = [code('b', { product_name: 'Gruyère', store: 'M' }), code('c', { product_name: 'Appenzeller', store: 'C', is_own: false })];
        const result = resolveCode(MILK, { codes: two });
        expect(result.status).toBe('ambiguous');
        expect(result.options.map((option) => option.name)).toEqual(['Gruyère', 'Appenzeller']);
    });

    it('lets own codes win over the household members\', and asks between own ones', () => {
        const codes = [code('a', { product_name: 'Hafermilch', is_own: false, owner_email: 'anna@example.com' }), code('b', { product_name: 'Milch' })];
        const result = resolveCode(MILK, { codes });
        expect(result).toMatchObject({ status: 'found', name: 'Milch' });
        expect(result.options).toEqual([
            { name: 'Milch', own: true, store: null, owner_email: 'me@example.com', id: 'b' },
            { name: 'Hafermilch', own: false, store: null, owner_email: 'anna@example.com', id: 'a' },
        ]);
        expect(resolveCode(MILK, { codes: codes.map((each) => ({ ...each, is_own: false })) }).status).toBe('ambiguous');
        expect(resolveCode(MILK, { codes: [...codes, code('c', { product_name: 'Vollmilch' })] }).status).toBe('ambiguous');
        // The same name twice is one product.
        expect(resolveCode(MILK, { codes: [code('a'), code('b', { product_name: ' milch' })] }).status).toBe('found');
    });

    it('ignores deleted codes and reuses an index', () => {
        const index = codesIndex([code('a', { _deleted: true }), code('b', { code: '04006381333931', product_name: 'Spätzli' })]);
        expect(resolveCode(MILK, { index }).status).toBe('unknown');
        expect(resolveCode('04006381333931', { index }).name).toBe('Spätzli');
    });
});

describe('a scan all the way to the items', () => {
    const products = [{ id: 'p1', name: 'Milch', is_public: true }, { id: 'p2', name: 'milch', is_public: false }];
    const items = [{ id: 'i1', name: 'Milch', done: true }, { id: 'i2', name: 'MILCH', done: false }, { id: 'i3', name: 'Brot', done: false }];

    it('normalises the raw value and returns the product (own first) and the items (open first)', () => {
        const result = resolveScan('7610200000002', { codes: [code('a')], products, items });
        expect(result.status).toBe('found');
        expect(result.normalized).toEqual({ kind: 'gtin', code: MILK, format: null });
        expect(result.product.id).toBe('p2');
        expect(result.items.map((item) => item.id)).toEqual(['i2', 'i1']);
    });

    it('returns null for values that are no code and unknown for new ones', () => {
        expect(resolveScan('7610200000003', { codes: [code('a')] })).toBe(null);
        expect(resolveScan('4006381333931', { codes: [code('a')], products, items })).toMatchObject({ status: 'unknown', product: null, items: [] });
    });
});

describe('codes of former household members', () => {
    it('are the foreign codes whose owner is no longer listed', () => {
        const codes = [code('own'), code('anna', { is_own: false, owner_email: 'Anna@example.com' }), code('gone', { is_own: false, owner_email: 'gone@example.com' })];
        expect(staleForeignCodes(codes, ['anna@example.com'])).toEqual(['gone']);
        expect(staleForeignCodes(codes, [])).toEqual(['anna', 'gone']);
        // Older servers without the field: nothing is dropped.
        expect(staleForeignCodes(codes, undefined)).toEqual([]);
    });
});

describe('standard codes (public, last tier)', () => {
    const standard = standardCodesIndex([
        { id: 's1', code: MILK, product_name: 'Milch', brand: 'Valflora', source: 'openfoodfacts:category' },
        { id: 's2', code: '04006381333931', product_name: 'Butter', brand: null },
        { id: 's3', code: '07610200000019', product_name: 'Rahm', _deleted: true },
    ]);

    it('resolve a code nobody of the household has, marked as standard with the brand', () => {
        const result = resolveCode(MILK, { codes: [], standard });
        expect(result).toMatchObject({ status: 'found', name: 'Milch', standard: true });
        expect(result.options).toEqual([{ name: 'Milch', own: false, store: null, owner_email: null, id: 's1', standard: true, brand: 'Valflora' }]);
        expect(resolveCode('07610200000019', { codes: [], standard }).status).toBe('unknown');
    });

    it('come after own, household and shop codes: an own assignment overrides them', () => {
        expect(resolveCode(MILK, { codes: [code('a', { product_name: 'Vollmilch' })], standard })).toMatchObject({ name: 'Vollmilch' });
        expect(resolveCode(MILK, { codes: [code('a', { product_name: 'Hafermilch', is_own: false })], standard })).toMatchObject({ name: 'Hafermilch' });
        expect(resolveCode(MILK, { codes: [code('a', { product_name: 'M-Drink', store: 'M' })], standard, store: 'C' })).toMatchObject({ name: 'M-Drink' });
        expect(resolveCode(MILK, { codes: [code('a', { product_name: 'Vollmilch' })], standard }).standard).toBeUndefined();
    });

    it('are used by a whole scan (GTINs only), with the product and items of the name', () => {
        const result = resolveScan('7610200000002', {
            codes: [], standard, products: [{ id: 'p', name: 'Milch', is_public: true }], items: [{ id: 'i', name: 'milch', done: false }],
        });
        expect(result).toMatchObject({ status: 'found', name: 'Milch', standard: true, product: { id: 'p' } });
        expect(result.items.map((item) => item.id)).toEqual(['i']);
        expect(resolveScan('4006381333931', { codes: [], standard })).toMatchObject({ status: 'found', name: 'Butter' });
    });
});

describe('an 8-digit code valid as EAN-8 and as UPC-E (shared fixtures: 01234565)', () => {
    const EAN8 = '00000001234565';
    const UPCA = '00012345000065';
    const row = (id, value, attributes = {}) => code(id, { code: value, product_name: 'Kaugummi', ...attributes });

    it('typed: finds the product stored under the UPC-A reading (scanned by the camera before)', () => {
        const result = resolveScan('01234565', { codes: [row('a', UPCA)] });
        expect(result).toMatchObject({ status: 'found', name: 'Kaugummi', code: UPCA });
        expect(result.normalized).toMatchObject({ code: EAN8, ambiguous: true, altCodes: [UPCA] });
    });

    it('camera UPC-E: finds the product stored under the EAN-8 reading (typed before), its own reading first', () => {
        expect(resolveScan('01234565', { codes: [row('a', EAN8)], format: 'upc_e' })).toMatchObject({ status: 'found', name: 'Kaugummi', code: EAN8 });
        const both = [row('a', EAN8, { product_name: 'Alt' }), row('b', UPCA, { product_name: 'Kamera' })];
        expect(resolveScan('01234565', { codes: both, format: 'upc_e' })).toMatchObject({ name: 'Kamera', code: UPCA });
        expect(resolveScan('01234565', { codes: both })).toMatchObject({ name: 'Alt', code: EAN8 });
        // A real EAN-8 read by the camera is no UPC-E: no other reading.
        expect(resolveScan('01234565', { codes: [row('b', UPCA)], format: 'ean_8' }).status).toBe('unknown');
    });

    it('own codes of either reading beat a standard code', () => {
        const standard = standardCodesIndex([{ id: 's', code: EAN8, product_name: 'Standard', brand: null }]);
        expect(resolveScan('01234565', { codes: [row('a', UPCA)], standard })).toMatchObject({ name: 'Kaugummi' });
        expect(resolveScan('01234565', { codes: [], standard, format: 'upc_e' })).toMatchObject({ name: 'Standard', standard: true, code: EAN8 });
    });
});
