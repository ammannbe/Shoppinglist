import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDatabase } from '../../resources/js/db/index.js';
import { applyInventory, inventoryDiff, inventoryWrites, listUnused, newInventory, restorePatch } from '../../resources/js/scanner/inventory.js';

// «Inventur abschliessen» against a memory RxDB (like meal-plan-store.test.js): all or nothing, the undo and a
// shopping list created for the restock copies.
const PLACE = '0190a0b0-0000-7000-8000-00000000c001';
const SHOP = '0190a0b0-0000-7000-8000-00000000c002';
const MILK = '0190a0b0-0000-7000-8000-00000000d001';
const RICE = '0190a0b0-0000-7000-8000-00000000d002';
let counter = 0;
const newId = () => `0190a0b0-0000-7000-8000-${String(++counter).padStart(12, '0')}`;

describe('applying an Inventur', () => {
    let db;

    beforeEach(async () => {
        db = await createDatabase({ storage: getRxStorageMemory(), name: `inventoryapply${Date.now()}${Math.round(Math.random() * 1e6)}`, multiInstance: false });
        await db.lists.insert({ id: PLACE, name: 'Kühlschrank', kind: 'pantry', is_owner: true, members: [] });
        await db.items.insert({ id: MILK, shopping_list_id: PLACE, name: 'Milch', amount: 1, unit: null, done: false });
        await db.items.insert({ id: RICE, shopping_list_id: PLACE, name: 'Reis', amount: 1, unit: null, done: false });
    });

    afterEach(async () => {
        await db.remove();
    });

    const plainItems = async () => (await db.items.find().exec()).map((doc) => doc.toJSON());
    const item = async (id) => (await db.items.findOne(id).exec())?.toJSON() ?? null;

    /** The app's operations (app.js insertItemInto/patchItem/removeItems/findItem/removeUnusedList, pantry-area restockCopy). */
    function operations({ failCopy = false } = {}) {
        const ops = {
            getItem: item,
            updateItem: async (id, patch) => { await (await db.items.findOne(id).exec())?.incrementalPatch(patch); },
            addItem: async (listId, fields) => {
                const id = newId();
                await db.items.insert({ id, shopping_list_id: listId, amount: null, unit: null, done: false, ...fields });
                return id;
            },
            removeItems: async (ids) => { await db.items.bulkRemove(ids); },
            createList: vi.fn(async () => {
                const id = SHOP;
                await db.lists.insert({ id, name: 'Einkaufsliste', kind: 'shopping', is_owner: true, members: [] });
                return id;
            }),
            restockCopy: async (entry, listId) => {
                if (failCopy) throw new Error('storage full');
                const copyId = await ops.addItem(listId, { name: entry.name, amount: entry.amount });
                return { listId, list: 'Einkaufsliste', copyId };
            },
            removeList: async (id, removed) => {
                const list = await db.lists.findOne(id).exec();
                const items = (await db.items.find({ selector: { shopping_list_id: id } }).exec()).map((doc) => doc.toJSON());
                if (list && listUnused(list.toJSON(), items, removed)) await list.remove();
            },
        };

        return ops;
    }

    /** Milch scanned twice (count 1 → 2), Reis missing with «Nachkaufen», Butter new. */
    async function writes() {
        const session = {
            ...newInventory({ scope: PLACE }),
            counts: [{ name: 'Milch', count: 2 }, { name: 'Butter', count: 1 }],
            choices: { [`missing:${RICE}`]: { ticked: true, restock: true } },
        };

        return inventoryWrites(inventoryDiff({ session, items: await plainItems(), places: [{ id: PLACE, name: 'Kühlschrank' }] }));
    }

    it('rolls back everything on an error, also the shopping list created for the restock copies', async () => {
        const planned = await writes();
        const ops = operations({ failCopy: true });
        await expect(applyInventory(planned, '', ops)).rejects.toThrow('storage full');
        expect(ops.createList).toHaveBeenCalledTimes(1);
        expect(await db.lists.findOne(SHOP).exec()).toBe(null);
        expect((await item(MILK)).amount).toBe(1);
        expect((await item(RICE)).done).toBe(false);
        expect((await plainItems()).map((each) => each.name).sort()).toEqual(['Milch', 'Reis']);
    });

    it('undo removes the created items, the copies and the new list, and restores the touched items', async () => {
        const { undo, restocked } = await applyInventory(await writes(), '', operations());
        expect(restocked).toBe(1);
        expect((await item(MILK)).amount).toBe(2);
        expect((await item(RICE)).done).toBe(true);
        expect((await db.items.find({ selector: { shopping_list_id: SHOP } }).exec())).toHaveLength(1);
        await undo();
        expect(await db.lists.findOne(SHOP).exec()).toBe(null);
        expect((await item(MILK)).amount).toBe(1);
        expect((await item(RICE)).done).toBe(false);
        expect((await plainItems()).map((each) => each.name).sort()).toEqual(['Milch', 'Reis']);
    });

    it('undo keeps the new list once somebody else put something on it', async () => {
        const { undo } = await applyInventory(await writes(), '', operations());
        await db.items.insert({ id: newId(), shopping_list_id: SHOP, name: 'Brot', done: false });
        await undo();
        expect((await db.lists.findOne(SHOP).exec())?.name).toBe('Einkaufsliste');
        expect((await db.items.find({ selector: { shopping_list_id: SHOP } }).exec()).map((doc) => doc.name)).toEqual(['Brot']);
    });

    it('restores the values read right before writing, not the ones of the (older) diff, and never later changes', async () => {
        const planned = await writes();
        // Another device changed Milch after the result was shown: 1 → 3.
        await (await db.items.findOne(MILK).exec()).incrementalPatch({ amount: 3 });
        const { undo } = await applyInventory(planned, SHOP, { ...operations(), createList: async () => { throw new Error('not asked'); } });
        expect((await item(MILK)).amount).toBe(2);
        // …and Reis is ticked back by somebody before the undo: that stays.
        await (await db.items.findOne(RICE).exec()).incrementalPatch({ done: false, note: 'noch da' });
        await undo();
        expect((await item(MILK)).amount).toBe(3);
        expect((await item(RICE))).toEqual(expect.objectContaining({ done: false, note: 'noch da' }));
    });

    it('restores only fields that still hold what was written', () => {
        expect(restorePatch({ amount: 2, done: false }, { amount: 2 }, { amount: 1 })).toEqual({ amount: 1 });
        expect(restorePatch({ amount: 5 }, { amount: 2 }, { amount: 1 })).toBe(null);
        expect(restorePatch(null, { done: true }, { done: false })).toBe(null);
        expect(restorePatch({ done: true, amount: null }, { done: true, amount: null }, { done: false, amount: 4 })).toEqual({ done: false, amount: 4 });
    });

    it('a list is unused only when own, unshared and empty apart from the removed copies', () => {
        const list = { id: SHOP, is_owner: true, members: [], households: [] };
        expect(listUnused(list, [{ id: 'a', shopping_list_id: SHOP }], ['a'])).toBe(true);
        expect(listUnused(list, [{ id: 'b', shopping_list_id: SHOP }], ['a'])).toBe(false);
        expect(listUnused({ ...list, members: ['ben@example.com'] }, [], [])).toBe(false);
        expect(listUnused({ ...list, households: [{ id: 'h', name: 'WG' }] }, [], [])).toBe(false);
        expect(listUnused({ ...list, is_owner: false }, [], [])).toBe(false);
        expect(listUnused(null, [], [])).toBe(false);
    });
});
