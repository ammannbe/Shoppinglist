import { describe, expect, it } from 'vitest';
import {
    chooseList, isPantry, mergePantry, nameMatches, openPantryItems, pantryEntries, pantryItemsToSave, pantryLists, placeSections, placeTarget,
    restockItem, restockTarget, rowRecipes, rowStores, shoppingLists,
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
    const itemsOf = (listId) => items.filter((item) => item.shopping_list_id === listId);

    it('takes the open items of all places for the planner, in the order of the places', () => {
        expect(openPantryItems([fridge, migros, kitchen], items).map((item) => item.id)).toEqual(['2', '1']);
        expect(openPantryItems([migros], items)).toEqual([]);
    });

    it('matches every word of the search, case and accents ignored', () => {
        expect(nameMatches('Crème fraîche', 'creme')).toBe(true);
        expect(nameMatches('Crème fraîche', 'FRAICHE cr')).toBe(true);
        expect(nameMatches('Crème fraîche', 'milch')).toBe(false);
        expect(nameMatches('Milch', '  ')).toBe(true);
    });

    it('shows every place with its open and used up items', () => {
        const sections = placeSections([kitchen, fridge], itemsOf);
        expect(sections.map((section) => [section.place.id, section.open.map((i) => i.id), section.used.map((i) => i.id), section.openCount]))
            .toEqual([['c', ['1'], ['5'], 1], ['f', ['2'], ['3'], 1]]);
        expect(placeSections([{ id: 'empty', kind: 'pantry' }], itemsOf)[0]).toMatchObject({ open: [], used: [], openCount: 0 });
    });

    it('filters by name across all places and hides places without a match', () => {
        const sections = placeSections([kitchen, fridge], itemsOf, 'milch');
        expect(sections).toHaveLength(1);
        expect(sections[0]).toMatchObject({ place: fridge, open: [], openCount: 1 });
        expect(sections[0].used.map((item) => item.id)).toEqual(['3']);
        expect(placeSections([kitchen, fridge], itemsOf, 'Zucker')).toEqual([]);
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
