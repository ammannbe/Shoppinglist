import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createUndoStore } from '../../resources/js/undo.js';
import { checkoffBatch, showCheckoffHint, STORED_KEY } from '../../resources/js/checkoff-hint.js';
import { currentBought, moveBoughtToPantry } from '../../resources/js/checkoff-move.js';

// «In den Vorrat» of the «Erledigt» hint moves the ticked items: into the pantry and off the shopping list
// (checkoff-move.js), with one undo for both. The database is a Map standing for RxDB (findOne/patch/insert/remove).
describe('moving ticked items into the pantry', () => {
    const fridge = { id: 'f', name: 'Kühlschrank', kind: 'pantry' };
    const cellar = { id: 'k', name: 'Keller', kind: 'pantry' };
    const shopping = new Set(['list', 'other']);
    let db;
    let undo;
    let asked;
    let places;
    let nextId;

    const row = (fields) => ({ amount: null, unit: null, image: null, done: false, stores: [], recipes: [], position: null, ...fields });
    const deps = (overrides = {}) => ({
        undo,
        places: () => places,
        pantryItems: () => [...db.values()].filter((item) => places.some((place) => place.id === item.shopping_list_id) && !undo.hidden(item.id)),
        lastPlace: () => null,
        askPlace: async (names) => { asked.push(names); return null; },
        getItem: async (id) => (db.has(id) ? structuredClone(db.get(id)) : null),
        onShoppingList: (listId) => shopping.has(listId),
        addItem: async (listId, fields) => {
            const id = `new${++nextId}`;
            db.set(id, row({ id, shopping_list_id: listId, ...fields }));
            return id;
        },
        updateItem: async (id, patch) => { if (db.has(id)) Object.assign(db.get(id), patch); },
        removeItems: vi.fn(async (ids) => ids.forEach((id) => db.delete(id))),
        message: (placements) => `${placements.length} moved`,
        ...overrides,
    });
    const settle = () => vi.advanceTimersByTimeAsync(0);

    beforeEach(() => {
        vi.useFakeTimers();
        undo = createUndoStore();
        asked = [];
        places = [fridge, cellar];
        nextId = 0;
        db = new Map([
            // Shopping list items, ticked off.
            ['milk', row({ id: 'milk', name: 'Milch', amount: 1, unit: 'l', done: true, shopping_list_id: 'list', position: 3, stores: ['M'], recipes: [{ name: 'Rösti', url: null, key: 'r1' }] })],
            ['butter', row({ id: 'butter', name: 'Butter', amount: 250, unit: 'g', done: true, shopping_list_id: 'other', position: 1 })],
            ['eggs', row({ id: 'eggs', name: 'Eier', amount: 6, done: true, shopping_list_id: 'list', image: 'img' })],
            // Pantry: open milk in the fridge, used up butter in the cellar.
            ['p-milk', row({ id: 'p-milk', name: 'Milch', amount: 2, unit: 'l', shopping_list_id: 'f' })],
            ['p-butter', row({ id: 'p-butter', name: 'Butter', amount: 100, unit: 'g', done: true, shopping_list_id: 'k' })],
        ]);
    });
    afterEach(() => vi.useRealTimers());

    it('stores the item in its usual place and removes it from the shopping list when the toast goes', async () => {
        const result = await moveBoughtToPantry([{ id: 'milk', name: 'Milch' }], deps());
        expect(result.moved).toEqual(['milk']);
        expect(db.get('p-milk').amount).toBe(3);
        // Hidden at once, deleted (RxDB remove = synced tombstone) only when the toast goes, like every deletion.
        expect(undo.hidden('milk')).toBe(true);
        expect(db.has('milk')).toBe(true);
        expect(undo.toast).toMatchObject({ key: STORED_KEY, ids: ['milk'], message: '1 moved' });
        await vi.advanceTimersByTimeAsync(5000);
        expect(undo.toast).toBeNull();
        expect(db.has('milk')).toBe(false);
        expect(undo.hidden('milk')).toBe(false);
        expect(db.get('p-milk').amount).toBe(3);
    });

    it('the app going to the background removes it at once (flush)', async () => {
        await moveBoughtToPantry([{ id: 'milk' }], deps());
        undo.flush();
        await settle();
        expect(db.has('milk')).toBe(false);
    });

    it('«Rückgängig» restores the pantry (amounts, used up, new items) and the untouched list items', async () => {
        const before = structuredClone(Object.fromEntries(db));
        const result = await moveBoughtToPantry([{ id: 'milk' }, { id: 'butter' }, { id: 'eggs' }], deps({ lastPlace: () => 'f' }));
        // Merged, reopened, new.
        expect(db.get('p-milk').amount).toBe(3);
        expect(db.get('p-butter')).toMatchObject({ done: false, amount: 250, unit: 'g' });
        expect(result.added).toEqual(['new1']);
        expect(db.get('new1')).toMatchObject({ name: 'Eier', amount: 6, shopping_list_id: 'f', image: 'img' });

        undo.undo();
        await settle();
        expect(Object.fromEntries(db)).toEqual(before);
        ['milk', 'butter', 'eggs'].forEach((id) => expect(undo.hidden(id)).toBe(false));
        // Nothing is deleted later.
        await vi.advanceTimersByTimeAsync(10000);
        expect(Object.fromEntries(db)).toEqual(before);
    });

    it('undo leaves the list item exactly as it was: done, position, amount, shops (the move never patches it)', async () => {
        await moveBoughtToPantry([{ id: 'milk' }], deps());
        undo.undo();
        await settle();
        expect(db.get('milk')).toMatchObject({ done: true, position: 3, amount: 1, unit: 'l', stores: ['M'] });
    });

    it('moves the whole group of a grouped hint («2 Artikel erledigt.») with one toast', async () => {
        const t = (key, values = {}) => key.replace(/:(\w+)/g, (_, name) => values[name] ?? `:${name}`);
        let running = null;
        const options = { t, storeLabel: 'In den Vorrat', store: (items) => { running = moveBoughtToPantry(items, deps({ lastPlace: () => 'f' })); }, untick: () => {} };
        showCheckoffHint(undo, checkoffBatch(undo, db.get('milk')), options);
        showCheckoffHint(undo, checkoffBatch(undo, db.get('eggs')), options);
        expect(undo.toast.message).toBe('2 items done.');
        undo.runAction();
        const result = await running;
        expect(result.moved).toEqual(['milk', 'eggs']);
        expect(undo.toast).toMatchObject({ key: STORED_KEY, ids: ['milk', 'eggs'] });
        await vi.advanceTimersByTimeAsync(5000);
        expect(db.has('milk')).toBe(false);
        expect(db.has('eggs')).toBe(false);
        expect(db.get('p-milk').amount).toBe(3);
        expect(db.get('new1').name).toBe('Eier');
    });

    it('skips items another member deleted, unticked or moved to a place meanwhile and stores the current values', async () => {
        db.delete('butter');
        db.get('eggs').done = false;
        db.get('milk').amount = 2;
        const result = await moveBoughtToPantry([{ id: 'milk', amount: 1 }, { id: 'butter' }, { id: 'eggs' }], deps({ lastPlace: () => 'f' }));
        expect(result.moved).toEqual(['milk']);
        expect(db.get('p-milk').amount).toBe(4);
        expect(db.get('eggs').done).toBe(false);
        expect(undo.hidden('eggs')).toBe(false);

        // An item whose list became a place is no shopping item any more.
        db.set('cheese', row({ id: 'cheese', name: 'Käse', done: true, shopping_list_id: 'k' }));
        expect(await currentBought([{ id: 'cheese' }, { id: 'cheese' }], deps().getItem, (id) => shopping.has(id))).toEqual([]);
    });

    it('nothing left to move: no pantry change and no toast', async () => {
        db.delete('milk');
        expect(await moveBoughtToPantry([{ id: 'milk' }], deps())).toBeNull();
        expect(db.get('p-milk').amount).toBe(2);
        expect(undo.toast).toBeNull();
    });

    it('an item removed by another member during the toast is not removed again (no error)', async () => {
        const removeItems = vi.fn(async (ids) => ids.forEach((id) => db.delete(id)));
        await moveBoughtToPantry([{ id: 'milk' }, { id: 'eggs' }], deps({ lastPlace: () => 'f', removeItems }));
        db.delete('eggs');
        await vi.advanceTimersByTimeAsync(5000);
        expect(removeItems).toHaveBeenCalledWith(['milk']);
        expect(db.has('milk')).toBe(false);
    });

    it('asks once for the items without a place; closed = those stay on the list', async () => {
        places = [fridge, cellar];
        const result = await moveBoughtToPantry([{ id: 'milk' }, { id: 'eggs' }], deps());
        expect(asked).toEqual([['Eier']]);
        expect(result.moved).toEqual(['milk']);
        expect(undo.hidden('eggs')).toBe(false);
    });

    it('reads the items again after the place dialog (deleted while it was open: skipped)', async () => {
        const askPlace = async (names) => { asked.push(names); db.delete('eggs'); return 'k'; };
        places = [fridge, cellar];
        const result = await moveBoughtToPantry([{ id: 'eggs' }, { id: 'milk' }], deps({ askPlace }));
        expect(asked).toEqual([['Eier']]);
        expect(result.moved).toEqual(['milk']);
        expect([...db.values()].some((item) => item.name === 'Eier')).toBe(false);
    });

    it('a place chosen in the dialog gets the new items', async () => {
        const askPlace = async () => 'k';
        const result = await moveBoughtToPantry([{ id: 'eggs' }], deps({ askPlace }));
        expect(result.moved).toEqual(['eggs']);
        expect(db.get('new1')).toMatchObject({ name: 'Eier', shopping_list_id: 'k' });
    });
});
