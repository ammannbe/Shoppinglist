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

const { removePlan, setMealPlanDatabase } = await import('../../resources/js/meal-plan-store.js');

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
