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

const { deletableCodesOf, pruneForeignCodes, renameProductCodes, retagProductCodes, setCodesDatabase } = await import('../../resources/js/product-codes-area.js');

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
