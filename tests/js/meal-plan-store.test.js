import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDatabase } from '../../resources/js/db/index.js';

// Alpine needs a browser; the store only uses Alpine.store().
const stores = {};
vi.mock('alpinejs', () => ({
    default: {
        store: (name, value) => {
            if (value !== undefined) stores[name] = value;

            return stores[name];
        },
    },
}));

const {
    moveEntry, orderSlot, removePlan, restoreEntries, setMealPlanDatabase, shiftEntry, writeRecipeEntry,
} = await import('../../resources/js/meal-plan-store.js');

const PLAN = '0190a0b0-0000-7000-8000-0000000000a1';
const ENTRY = '0190a0b0-0000-7000-8000-0000000000b1';

describe('removing a week plan on the device', () => {
    let db;

    beforeEach(async () => {
        globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
        stores.menu = { planId: PLAN, choose(id) { this.planId = id; } };
        stores.data = { mealplans: [], mealentries: [] };
        stores.i18n = { locale: 'de_CH' };
        db = await createDatabase({ storage: getRxStorageMemory(), name: `mealplanstore${Date.now()}${Math.round(Math.random() * 1e6)}`, multiInstance: false });
        setMealPlanDatabase(db);
    });

    afterEach(async () => {
        await db.remove();
    });

    async function insert(updatedAt) {
        await db.mealplans.insert({ id: PLAN, name: 'Ferien', is_owner: true, position: 1, updated_at: updatedAt });
        await db.mealentries.insert({ id: ENTRY, meal_plan_id: PLAN, title: 'Müesli', kind: 'text', updated_at: updatedAt });
    }

    it('takes the entries of a plan created offline along (they would wait for the plan forever)', async () => {
        await insert(null);
        await removePlan(PLAN);

        expect(await db.mealplans.findOne(PLAN).exec()).toBe(null);
        expect(await db.mealentries.findOne(ENTRY).exec()).toBe(null);
        expect(stores.menu.planId).toBe(null);
    });

    it('leaves the entries of a synced plan to the server', async () => {
        await insert('2026-12-12 10:00:00.000');
        await removePlan(PLAN);

        expect(await db.mealplans.findOne(PLAN).exec()).toBe(null);
        expect((await db.mealentries.findOne(ENTRY).exec())?.title).toBe('Müesli');
    });
});

describe('several entries per meal: moving and ordering on the device', () => {
    let db;
    const id = (name) => `0190a0b0-0000-7000-8000-${name.padStart(12, '0')}`;
    const DAY = '2026-12-14';

    beforeEach(async () => {
        globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
        stores.menu = { planId: PLAN, choose(planId) { this.planId = planId; } };
        stores.i18n = { locale: 'de_CH' };
        stores.sync = { user: { email: 'anna@example.com' } };
        db = await createDatabase({ storage: getRxStorageMemory(), name: `mealplanslots${Date.now()}${Math.round(Math.random() * 1e6)}`, multiInstance: false });
        setMealPlanDatabase(db);
        await db.mealplans.insert({ id: PLAN, name: 'Menüplan', is_owner: true, position: 1 });
        const entries = [
            { id: id('a1'), title: 'Lasagne', state: 'saved', position: 1 },
            { id: id('a2'), title: 'Curry', state: 'saved', position: 2 },
            { id: id('d1'), title: 'Fondue', state: 'scheduled', date: DAY, meal: 'dinner', position: 3 },
            { id: id('d2'), title: 'Salat', state: 'scheduled', date: DAY, meal: 'dinner', position: 4 },
            { id: id('b1'), title: 'Zopf', state: 'scheduled', date: DAY, meal: 'breakfast', position: 5 },
        ];
        for (const entry of entries) await db.mealentries.insert({ meal_plan_id: PLAN, kind: 'text', ...entry });
        await refresh();
    });

    afterEach(async () => {
        await db.remove();
    });

    // app.js keeps Alpine.store('data') up to date with the database; here after every write.
    async function refresh() {
        stores.data = { mealplans: [], mealentries: (await db.mealentries.find().exec()).map((doc) => doc.toJSON()) };
    }

    async function fields(name) {
        const doc = (await db.mealentries.findOne(id(name)).exec()).toJSON();

        return { state: doc.state, date: doc.date ?? null, meal: doc.meal ?? null, position: doc.position };
    }

    it('adds a bookmarked entry to a filled meal at its end, writing only that entry', async () => {
        const before = await moveEntry(id('a1'), { date: DAY, meal: 'dinner' });
        await refresh();

        expect(await fields('a1')).toEqual({ state: 'scheduled', date: DAY, meal: 'dinner', position: 6 });
        expect(await fields('d1')).toEqual({ state: 'scheduled', date: DAY, meal: 'dinner', position: 3 });
        expect(before).toEqual([{ id: id('a1'), state: 'saved', date: null, meal: null, position: 1 }]);

        // Undo puts it back into «Vorgemerkt».
        await restoreEntries(before);
        expect(await fields('a1')).toEqual({ state: 'saved', date: null, meal: null, position: 1 });
    });

    it('moves an entry to the front of another meal and back into «Vorgemerkt»', async () => {
        await moveEntry(id('b1'), { date: DAY, meal: 'dinner', index: 0 });
        await refresh();
        expect([await fields('b1'), await fields('d1'), await fields('d2')].map((each) => each.position)).toEqual([3, 4, 6]);
        expect((await fields('b1')).meal).toBe('dinner');

        await moveEntry(id('d2'), { date: null });
        await refresh();
        expect(await fields('d2')).toEqual({ state: 'saved', date: null, meal: null, position: 7 });
    });

    it('moves an entry up and down within its meal, not past the edges', async () => {
        const before = await shiftEntry(id('d2'), -1);
        await refresh();
        expect([(await fields('d2')).position, (await fields('d1')).position]).toEqual([3, 4]);
        expect(await shiftEntry(id('d2'), -1)).toEqual([]);

        await restoreEntries(before);
        expect([(await fields('d1')).position, (await fields('d2')).position]).toEqual([3, 4]);
    });

    it('writes the dragged order of «Vorgemerkt»', async () => {
        await orderSlot(PLAN, { date: null, meal: null }, [id('a2'), id('a1')]);
        expect([(await fields('a2')).position, (await fields('a1')).position]).toEqual([1, 2]);
    });

    it('puts an entry the planner schedules into a filled meal at its end', async () => {
        await writeRecipeEntry(PLAN, id('a2'), { state: 'scheduled', date: DAY, meal: 'dinner', list_added_at: null });
        await refresh();
        expect(await fields('a2')).toEqual({ state: 'scheduled', date: DAY, meal: 'dinner', position: 6 });

        // Same slot: the position stays.
        await writeRecipeEntry(PLAN, id('a2'), { state: 'scheduled', date: DAY, meal: 'dinner', persons: 3 });
        expect((await fields('a2')).position).toBe(6);
    });
});
