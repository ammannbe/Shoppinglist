import { describe, expect, it } from 'vitest';
import { codeCounts, codeRows, codeToAdd, namesWithCode, ownCodesAt, ownCodesOf, standardCodeRows } from '../../resources/js/product-codes.js';

const MILK = '07610200000002';
const code = (id, attributes = {}) => ({ id, kind: 'gtin', code: MILK, format: 'ean_13', product_name: 'Milch', store: null, is_own: true, owner_email: 'me@example.com', ...attributes });

describe('codes in the product dialog', () => {
    it('lists the codes of a name, own first, with format, shop and owner', () => {
        const codes = [
            code('a', { is_own: false, owner_email: 'anna@example.com', code: '04006381333931', format: null, store: 'C' }),
            code('b', { product_name: ' milch' }),
            code('c', { product_name: 'Brot' }),
            code('d', { kind: 'other', code: 'ABC-123', format: 'code_128' }),
            code('e', { _deleted: true }),
        ];
        expect(codeRows(codes, 'Milch')).toEqual([
            { id: 'b', own: true, kind: 'gtin', code: MILK, display: '7610200000002', format: 'EAN-13', store: null, inStore: false, owner_email: 'me@example.com' },
            { id: 'd', own: true, kind: 'other', code: 'ABC-123', display: 'ABC-123', format: null, store: null, inStore: false, owner_email: 'me@example.com' },
            { id: 'a', own: false, kind: 'gtin', code: '04006381333931', display: '4006381333931', format: 'EAN-13', store: 'C', inStore: false, owner_email: 'anna@example.com' },
        ]);
        expect(codeCounts(codes).get('milch')).toBe(3);
        expect(ownCodesOf(codes, 'MILCH').map((each) => each.id)).toEqual(['b', 'd']);
        expect(ownCodesAt([code('x', { store: 'hofladen' }), code('y')], 'Hofladen').map((each) => each.id)).toEqual(['x']);
    });

    it('adds typed or pasted codes and refuses wrong check digits', () => {
        expect(codeToAdd({ raw: '  ', name: 'Milch' })).toEqual({ error: 'empty' });
        expect(codeToAdd({ raw: '7610200000003', name: 'Milch' })).toEqual({ error: 'check' });
        expect(codeToAdd({ raw: 'x'.repeat(300), name: 'Milch' })).toEqual({ error: 'invalid' });
        const added = codeToAdd({ raw: '7610200 000002', name: 'Milch ', store: ' M ', ownerEmail: 'me@example.com' });
        expect(added.doc).toMatchObject({ kind: 'gtin', code: MILK, format: null, product_name: 'Milch', store: 'M', match: null, is_own: true, owner_email: 'me@example.com' });
        expect(added.doc.id).toMatch(/^[0-9a-f-]{36}$/);
        expect(added).toMatchObject({ replaces: [], moveFrom: null, already: false, inStore: false });
        expect(codeToAdd({ raw: 'https://id.gs1.org/01/09506000134352', name: 'Tee' }).doc).toMatchObject({ kind: 'gtin', code: '09506000134352' });
        expect(codeToAdd({ raw: '2112345012506', name: 'Gruyère' }).inStore).toBe(true);
    });

    it('asks before moving an own code of another product (same shop), not one of a household member', () => {
        const codes = [code('a'), code('b', { store: 'M', product_name: 'M-Drink' }), code('c', { is_own: false, product_name: 'Hafermilch' })];
        expect(codeToAdd({ raw: MILK.slice(1), name: 'Vollmilch', codes })).toMatchObject({ moveFrom: 'Milch', replaces: ['a'], already: false });
        expect(codeToAdd({ raw: MILK.slice(1), name: 'milch', codes })).toMatchObject({ already: true });
        expect(codeToAdd({ raw: MILK.slice(1), name: 'Vollmilch', store: 'm', codes })).toMatchObject({ moveFrom: 'M-Drink', replaces: ['b'] });
        expect(codeToAdd({ raw: MILK.slice(1), name: 'Vollmilch', store: 'C', codes })).toMatchObject({ moveFrom: null, replaces: [] });
    });
});

describe('search by code', () => {
    const codes = [code('a'), code('b', { code: '04006381333931', product_name: 'Spätzli' }), code('c', { kind: 'other', code: 'ABC-123', product_name: 'Brot' })];

    it('finds names by 4+ digits or the exact text of another code', () => {
        expect([...namesWithCode(codes, '7610 2000')]).toEqual(['milch']);
        expect([...namesWithCode(codes, '0000')]).toEqual(['milch']);
        expect([...namesWithCode(codes, '40063813')]).toEqual(['spatzli']);
        expect([...namesWithCode(codes, 'ABC-123')]).toEqual(['brot']);
        expect([...namesWithCode(codes, '99999')]).toEqual([]);
        expect(namesWithCode(codes, 'Milch')).toBe(null);
        expect(namesWithCode(codes, '761')).toBe(null);
    });
});

describe('codes without product', () => {
    it('list the names that have codes but no product of the user', async () => {
        const { codeOnlyProducts } = await import('../../resources/js/product-codes.js');
        const codes = [code('a'), code('b', { product_name: 'Hafermilch', is_own: false }), code('c', { product_name: 'hafermilch' }), code('d', { product_name: 'Tofu', _deleted: true })];
        expect(codeOnlyProducts(codes, [{ name: 'milch' }])).toEqual([{ id: 'code:hafermilch', name: 'Hafermilch', is_public: true, code_only: true }]);
    });
});

describe('standard codes in the product dialog', () => {
    it('are read only rows «Standard» with the brand', () => {
        const rows = standardCodeRows([
            { id: 's2', code: '04006381333931', product_name: 'milch', brand: null },
            { id: 's1', code: MILK, product_name: 'Milch', brand: 'Valflora' },
            { id: 's3', code: '07610200000019', product_name: 'Butter', brand: 'Floralp' },
            { id: 's4', code: '07610200000026', product_name: 'Milch', _deleted: true },
        ], 'Milch');
        expect(rows).toEqual([
            { id: 's2', own: false, standard: true, brand: null, kind: 'gtin', code: '04006381333931', display: '4006381333931', format: 'EAN-13', store: null, inStore: false, owner_email: null },
            { id: 's1', own: false, standard: true, brand: 'Valflora', kind: 'gtin', code: MILK, display: '7610200000002', format: 'EAN-13', store: null, inStore: false, owner_email: null },
        ]);
    });

    it('are found by the search of #/products like the own codes', () => {
        const names = namesWithCode([{ id: 's1', kind: 'gtin', code: MILK, product_name: 'Milch' }], '76102000');
        expect(names.has('milch')).toBe(true);
    });
});

describe('adding an 8-digit code valid as EAN-8 and as UPC-E', () => {
    it('keeps the reading already known, so one pack is not stored under two codes', () => {
        const camera = { id: 'a', kind: 'gtin', code: '00012345000065', format: 'upc_e', product_name: 'Kaugummi', store: null, is_own: true };
        const typed = codeToAdd({ raw: '01234565', name: 'Kaugummi', codes: [camera] });
        expect(typed.doc.code).toBe('00012345000065');
        expect(typed.already).toBe(true);
        expect(typed.inStore).toBe(false);
        // Unknown so far: stored as EAN-8 (as before), never an in-store code.
        const fresh = codeToAdd({ raw: '01234565', name: 'Kaugummi', codes: [] });
        expect(fresh.doc.code).toBe('00000001234565');
        expect(fresh.inStore).toBe(false);
        // The camera knows the format: a real EAN-8 starting with 0 is an in-store code.
        expect(codeToAdd({ raw: '01234565', name: 'Kaugummi', format: 'ean_8', codes: [] }).inStore).toBe(true);
    });
});
