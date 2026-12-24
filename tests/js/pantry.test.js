import { describe, expect, it } from 'vitest';
import {
    chooseList, isPantry, mergePantry, openPantryItems, pantryEntries, pantryItemsToSave, pantryLists, placeTarget,
    restockItem, restockTarget, rowRecipes, rowStores, shoppingLists, storeActions, storePlan, usualPlace,
} from '../../resources/js/pantry.js';

const UNITS = ['g', 'kg', 'l', 'Stk.'];
const migros = { id: 'a', name: 'Migros', kind: 'shopping' };
const coop = { id: 'b', name: 'Coop' };
const kitchen = { id: 'c', name: 'Küche', kind: 'pantry' };

describe('kinds of lists', () => {
    it('treats lists without kind as shopping lists', () => {
        expect(isPantry(kitchen)).toBe(true);
        expect(isPantry(coop)).toBe(false);
        expect(isPantry(null)).toBe(false);
        expect(shoppingLists([migros, coop, kitchen])).toEqual([migros, coop]);
        expect(pantryLists([migros, coop, kitchen])).toEqual([kitchen]);
    });
});

describe('restockTarget', () => {
    it('uses the last shopping list if it still exists', () => {
        expect(restockTarget([migros, coop], 'b')).toEqual({ action: 'add', list: coop });
    });

    it('uses the only shopping list', () => {
        expect(restockTarget([migros], null)).toEqual({ action: 'add', list: migros });
        expect(restockTarget([migros], 'gone')).toEqual({ action: 'add', list: migros });
    });

    it('asks with several lists and none known, offers a new one without any', () => {
        expect(restockTarget([migros, coop], 'gone')).toEqual({ action: 'pick' });
        expect(restockTarget([migros, coop])).toEqual({ action: 'pick' });
        expect(restockTarget([], 'b')).toEqual({ action: 'create' });
    });
});

describe('placeTarget (planner "Save to pantry")', () => {
    const fridge = { id: 'f', name: 'Kühlschrank', kind: 'pantry' };

    it('uses the last place if it still exists, else the only one', () => {
        expect(placeTarget([kitchen, fridge], 'f')).toEqual({ action: 'add', list: fridge });
        expect(placeTarget([kitchen], 'gone')).toEqual({ action: 'add', list: kitchen });
        expect(placeTarget([kitchen], null)).toEqual({ action: 'add', list: kitchen });
    });

    it('asks with several places and none known, never creates one without asking', () => {
        expect(placeTarget([kitchen, fridge], 'gone')).toEqual({ action: 'pick' });
        expect(placeTarget([kitchen, fridge], null)).toEqual({ action: 'pick' });
        expect(placeTarget([], 'f')).toEqual({ action: 'create' });
    });

    it('is the same choice as restocking', () => {
        expect(chooseList([migros, coop], 'a')).toEqual(restockTarget([migros, coop], 'a'));
    });
});

describe('restockItem', () => {
    it('copies the product with amount, unit and photo only', () => {
        const item = { id: 'i', shopping_list_id: 'c', name: 'Reis', amount: 1, unit: 'kg', image: 'img', note: 'Basmati', stores: ['M'], done: false };
        expect(restockItem(item)).toEqual({ name: 'Reis', amount: 1, unit: 'kg', image: 'img' });
        expect(restockItem({ name: 'Salz' })).toEqual({ name: 'Salz', amount: null, unit: null, image: null });
    });
});

describe('pantry in the week planner', () => {
    const amountText = (item) => [item.amount, item.unit].filter(Boolean).join(' ');

    it('takes the open items of the places', () => {
        const items = [
            { name: 'Reis', amount: 1, unit: 'kg', done: false },
            { name: 'Milch', amount: null, unit: null, done: true },
            { name: 'Eier', amount: 6, unit: null, done: false },
        ];
        expect(pantryEntries(items, amountText)).toEqual([{ name: 'Reis', amount: '1 kg' }, { name: 'Eier', amount: '6' }]);
        expect(pantryEntries([{ name: 'Salz', done: false }], () => '')).toEqual([{ name: 'Salz', amount: null }]);
    });

    it('adds entries selected and skips names already there', () => {
        const pantry = [{ name: 'Reis', amount: null, selected: false }];
        expect(mergePantry(pantry, [{ name: 'reis', amount: '1 kg' }, { name: 'Eier', amount: null }, { name: ' eier ', amount: '6' }, { name: ' ', amount: null }]))
            .toEqual([{ name: 'Reis', amount: null, selected: false }, { name: 'Eier', amount: null, selected: true }]);
    });

    it('saves only names not open in the pantry list, amounts as amount and unit or note', () => {
        const items = [{ name: 'Reis', done: false }, { name: 'Milch', done: true }];
        const entries = [
            { name: 'reis', amount: null },
            { name: 'Milch', amount: '1 l' },
            { name: 'Mehl', amount: '500 g' },
            { name: 'Eier', amount: '6' },
            { name: 'Butter', amount: 'halbe Packung' },
            { name: 'Käse', amount: null },
            { name: 'käse', amount: null },
        ];
        expect(pantryItemsToSave(entries, items, UNITS)).toEqual([
            { name: 'Milch', amount: 1, unit: 'l', note: null },
            { name: 'Mehl', amount: 500, unit: 'g', note: null },
            { name: 'Eier', amount: 6, unit: null, note: null },
            { name: 'Butter', amount: null, unit: null, note: 'halbe Packung' },
            { name: 'Käse', amount: null, unit: null, note: null },
        ]);
    });
});

describe('Vorrat area', () => {
    const fridge = { id: 'f', name: 'Kühlschrank', kind: 'pantry' };
    const items = [
        { id: '1', shopping_list_id: 'c', name: 'Reis', done: false },
        { id: '2', shopping_list_id: 'f', name: 'Crème fraîche', done: false },
        { id: '3', shopping_list_id: 'f', name: 'Milch', done: true },
        { id: '4', shopping_list_id: 'a', name: 'Brot', done: false },
        { id: '5', shopping_list_id: 'c', name: 'Mehl', done: true },
    ];

    it('takes the open items of all places for the planner, in the order of the places', () => {
        expect(openPantryItems([fridge, migros, kitchen], items).map((item) => item.id)).toEqual(['2', '1']);
        expect(openPantryItems([migros], items)).toEqual([]);
    });

    it('shows no shops and recipes in rows of a place', () => {
        const item = { stores: ['M'], recipes: [{ name: 'Risotto' }] };
        expect(rowStores(true, item)).toEqual([]);
        expect(rowRecipes(true, item)).toEqual([]);
        expect(rowStores(false, item)).toEqual(['M']);
        expect(rowRecipes(false, item)).toEqual([{ name: 'Risotto' }]);
        expect(rowStores(false, {})).toEqual([]);
    });
});

// «In den Vorrat» of the shopping lists' «Erledigt» hint (checkoff-hint.js → pantry-area.js storeBought).
describe('storing bought items in the pantry', () => {
    const fridge = { id: 'f', name: 'Kühlschrank', kind: 'pantry' };
    const cellar = { id: 'k', name: 'Keller', kind: 'pantry' };
    const places = [fridge, cellar];
    const milk = { id: 'm1', name: 'Milch', amount: 1, unit: 'l', shopping_list_id: 'list' };

    it('the usual place: an open item of the name first, then a used up one, otherwise none', () => {
        const items = [
            { id: '1', name: 'Milch', done: true, shopping_list_id: 'f' },
            { id: '2', name: ' milch ', done: false, shopping_list_id: 'k' },
            { id: '3', name: 'Butter', done: true, shopping_list_id: 'k' },
        ];
        expect(usualPlace('Milch', places, items)).toBe('k');
        expect(usualPlace('Butter', places, items)).toBe('k');
        expect(usualPlace('Eier', places, items)).toBeNull();
        // Items of lists that are no places do not count.
        expect(usualPlace('Brot', places, [{ id: '4', name: 'Brot', shopping_list_id: 'list' }])).toBeNull();
    });

    it('takes the usual place, else the last used or only place, else asks', () => {
        const items = [{ id: '1', name: 'Milch', done: true, shopping_list_id: 'k' }];
        const bought = [milk, { id: 'e', name: 'Eier' }];
        expect(storePlan(bought, { places, pantryItems: items, lastId: 'f' }).map((each) => each.placeId)).toEqual(['k', 'f']);
        expect(storePlan(bought, { places, pantryItems: items, lastId: 'gone' }).map((each) => each.placeId)).toEqual(['k', null]);
        expect(storePlan(bought, { places: [fridge], pantryItems: [] }).map((each) => each.placeId)).toEqual(['f', 'f']);
        expect(storePlan(bought, { places: [], pantryItems: [] }).map((each) => each.placeId)).toEqual([null, null]);
    });

    it('adds the bought amount to an open item, opens a used up one again, otherwise adds a new item with the photo', () => {
        const items = [
            { id: 'o', name: 'Milch', amount: 2, unit: 'l', done: false, shopping_list_id: 'f' },
            { id: 'u', name: 'Butter', amount: 250, unit: 'g', done: true, shopping_list_id: 'f' },
        ];
        const actions = storeActions([
            { item: milk, placeId: 'f' },
            { item: { id: 'b', name: 'Butter', amount: 1, unit: null }, placeId: 'f' },
            { item: { id: 'e', name: 'Eier', amount: 6, unit: null, image: 'img' }, placeId: 'k' },
            { item: { id: 'x', name: 'Brot' }, placeId: null },
        ], items);
        expect(actions).toEqual([
            { kind: 'update', id: 'o', patch: { amount: 3 }, before: { amount: 2 }, placeId: 'f' },
            { kind: 'update', id: 'u', patch: { done: false, amount: 1, unit: null }, before: { done: true, amount: 250, unit: 'g' }, placeId: 'f' },
            { kind: 'add', placeId: 'k', fields: { name: 'Eier', amount: 6, unit: null, image: 'img' } },
        ]);
        // The input is not changed.
        expect(items[0].amount).toBe(2);
    });

    it('adds up items of the same name in one batch, also into a new item', () => {
        const items = [{ id: 'o', name: 'Milch', amount: 1, unit: 'l', done: false, shopping_list_id: 'f' }];
        expect(storeActions([{ item: milk, placeId: 'f' }, { item: { ...milk, id: 'm2' }, placeId: 'f' }], items)).toEqual([
            { kind: 'update', id: 'o', patch: { amount: 3 }, before: { amount: 1 }, placeId: 'f' },
        ]);
        expect(storeActions([{ item: milk, placeId: 'k' }, { item: { ...milk, id: 'm2', amount: 0.5 }, placeId: 'k' }], items)).toEqual([
            { kind: 'add', placeId: 'k', fields: { name: 'Milch', amount: 1.5, unit: 'l' } },
        ]);
    });

    it('units that do not fit give a second item (nothing is merged silently)', () => {
        const items = [{ id: 'o', name: 'Mehl', amount: 500, unit: 'g', done: false, shopping_list_id: 'f' }];
        expect(storeActions([{ item: { id: 'b', name: 'Mehl', amount: 1, unit: 'Pck.' }, placeId: 'f' }], items)).toEqual([
            { kind: 'add', placeId: 'f', fields: { name: 'Mehl', amount: 1, unit: 'Pck.' } },
        ]);
        // g and kg are converted into the stored unit.
        expect(storeActions([{ item: { id: 'b', name: 'Mehl', amount: 1, unit: 'kg' }, placeId: 'f' }], items)[0].patch).toEqual({ amount: 1500 });
    });
});
