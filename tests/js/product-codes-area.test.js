import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDatabase } from '../../resources/js/db/index.js';

// Alpine needs a browser; the module only uses Alpine.store().
const stores = {};
vi.mock('alpinejs', () => ({
    default: {
        store: (name, value) => {
            if (value !== undefined) stores[name] = value;

            return stores[name];
        },
    },
}));

// The Open Food Facts lookup asks our server through api.js.
const apiGet = vi.fn();
vi.mock('../../resources/js/api.js', () => ({ createApi: () => ({ get: apiGet }) }));

const {
    deletableCodesOf, nameHasCode, productCodesArea, pruneForeignCodes, renameProductCodes, retagProductCodes, scanLookup, setCodesDatabase, suggestCode,
} = await import('../../resources/js/product-codes-area.js');

const id = (n) => `0190a0b0-0000-7000-8000-00000000000${n}`;
const code = (n, attributes = {}) => ({ id: id(n), kind: 'gtin', code: '07610200000002', product_name: 'Milch', store: null, is_own: true, owner_email: 'me@example.com', ...attributes });

describe('product codes on the device', () => {
    let db;

    beforeEach(async () => {
        db = await createDatabase({ storage: getRxStorageMemory(), name: `codes${Date.now()}${Math.round(Math.random() * 1e6)}`, multiInstance: false });
        setCodesDatabase(db);
        await db.productcodes.bulkInsert([
            code(1),
            code(2, { product_name: 'milch', store: 'Hofladen' }),
            code(3, { is_own: false, owner_email: 'anna@example.com' }),
            code(4, { is_own: false, owner_email: 'gone@example.com', product_name: 'Brot' }),
        ]);
        stores.data = { productcodes: (await db.productcodes.find().exec()).map((doc) => doc.toJSON()), products: [{ id: 'p', name: 'Brot', is_public: true }] };
        stores.undo = { hidden: () => false };
    });

    afterEach(async () => {
        await db.remove();
    });

    it('follow a renamed product and shop tag (own codes only)', async () => {
        await renameProductCodes('MILCH', 'Vollmilch');
        const names = Object.fromEntries((await db.productcodes.find().exec()).map((doc) => [doc.id, doc.product_name]));
        expect(names).toEqual({ [id(1)]: 'Vollmilch', [id(2)]: 'Vollmilch', [id(3)]: 'Milch', [id(4)]: 'Brot' });
        expect((await db.productcodes.findOne(id(1)).exec()).version).toBe(2);

        await retagProductCodes('hofladen', 'HL');
        expect((await db.productcodes.findOne(id(2)).exec()).store).toBe('HL');
    });

    it('go with a deleted product unless a standard product keeps the name', () => {
        expect(deletableCodesOf('Milch')).toEqual([id(1), id(2)]);
        expect(deletableCodesOf('Brot')).toEqual([]);
    });

    it('of people no longer in a household are dropped', async () => {
        await pruneForeignCodes(['anna@example.com']);
        expect((await db.productcodes.find().exec()).map((doc) => doc.id).sort()).toEqual([id(1), id(2), id(3)]);
    });
});

describe('standard codes on the device', () => {
    const MILK = '07610200000002';

    beforeEach(() => {
        stores.data = {
            productcodes: [],
            standardcodes: [
                { id: 's1', code: MILK, product_name: 'Milch', brand: 'Valflora' },
                { id: 's2', code: '04006381333931', product_name: 'Butter', brand: 'Floralp' },
            ],
            products: [{ id: 'p1', name: 'Milch', is_public: true }, { id: 'p2', name: 'Butter', is_public: true }],
            items: [],
        };
        stores.undo = { hidden: () => false };
    });

    it('resolve a scan as the last tier, an own code wins', () => {
        expect(scanLookup('7610200000002')).toMatchObject({ status: 'found', name: 'Milch', standard: true });
        stores.data = { ...stores.data, productcodes: [{ id: 'o', kind: 'gtin', code: MILK, product_name: 'Vollmilch', store: null, is_own: true }] };
        expect(scanLookup('7610200000002')).toMatchObject({ status: 'found', name: 'Vollmilch' });
    });

    it('show in the product dialog as «Standard» rows after the own ones, not twice', () => {
        const area = productCodesArea();
        expect(area.codesOf('Milch').map((row) => [row.id, row.standard ?? false, row.brand ?? null])).toEqual([['s1', true, 'Valflora']]);
        expect(area.codeCountOf('milch')).toBe(1);
        stores.data = { ...stores.data, productcodes: [{ id: 'o', kind: 'gtin', code: MILK, product_name: 'Milch', store: null, is_own: true }] };
        expect(area.codesOf('Milch').map((row) => row.id)).toEqual(['o']);
    });

    it('do not make the Inventur tick a missing item (only own and household codes do)', () => {
        expect(nameHasCode('Milch')).toBe(false);
    });
});

describe('Open Food Facts suggestion of a dialog', () => {
    beforeEach(() => {
        apiGet.mockReset();
        stores.sync = { online: true, user: { email: 'me@example.com' } };
        stores.prefs = { code_lookup: true };
    });

    it('asks our server for an unknown GTIN and fills the open dialog', async () => {
        apiGet.mockResolvedValue({ status: 'found', suggestion: { name: 'Bio Vollmilch 1 l', label: 'Bio Vollmilch 1 l (Coop)' }, url: 'https://world.openfoodfacts.org/product/4006381333948' });
        const state = { name: '', suggestion: null };
        await suggestCode(state, { raw: '4006381333948' }, () => state);
        expect(apiGet).toHaveBeenCalledWith('/codes/lookup/04006381333948');
        expect(state.suggestion).toMatchObject({ name: 'Bio Vollmilch 1 l', label: 'Bio Vollmilch 1 l (Coop)' });
        expect(productCodesArea().takeCodeSuggestion(state)).toBe(true);
        expect(state.name).toBe('Bio Vollmilch 1 l');
    });

    it('asks nothing with the setting off, offline or logged out', async () => {
        const state = { name: '', suggestion: null };
        stores.prefs = { code_lookup: false };
        await suggestCode(state, { raw: '4006381333955' }, () => state);
        stores.prefs = { code_lookup: true };
        stores.sync = { online: false, user: { email: 'me@example.com' } };
        await suggestCode(state, { raw: '4006381333955' }, () => state);
        stores.sync = { online: true, user: null };
        await suggestCode(state, { raw: '4006381333955' }, () => state);
        expect(apiGet).not.toHaveBeenCalled();
        expect(state.suggestion).toBeNull();
    });
});
