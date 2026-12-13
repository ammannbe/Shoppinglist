import { describe, expect, it } from 'vitest';
import {
    addedAmount, changesData, decideStock, decideUse, dialogAmount, inStoreShop, inversePatch, measureStep, rowText, scanMode, scanPlace, stepUp,
    stockFromDialog, unitKind,
} from '../../resources/js/scanner/pantry-scan.js';

// Vorrat scan decisions (docs/barcode-scanning-plan.md 4.4, decision 6).
const item = (id, name, place, fields = {}) => ({ id, name, shopping_list_id: place, done: false, amount: null, unit: null, ...fields });

describe('modes and units', () => {
    it.each([
        ['stock', 'stock'], ['use', 'use'], ['use-restock', 'use-restock'], [null, 'stock'], ['inventory', 'stock'], ['', 'stock'],
    ])('stored mode %j → %s', (value, mode) => expect(scanMode(value)).toBe(mode));

    it.each([
        [null, 'piece'], ['', 'piece'], ['Stk.', 'piece'], ['Pck.', 'piece'], ['Fl.', 'piece'], ['Dose', 'piece'], ['Bund', 'piece'],
        ['g', 'measure'], ['kg', 'measure'], ['ml', 'measure'], ['dl', 'measure'], ['l', 'measure'], ['L', 'measure'],
        [' Liter ', 'measure'], ['EL', 'measure'], ['gr.', 'measure'],
    ])('unit %j is %s', (unit, kind) => expect(unitKind(unit)).toBe(kind));

    it.each([
        [null, 1, 2], [1, 1, 2], [2, 1, 3], [0.5, 1, 1.5], [1, 0.5, 1.5], [500, 500, 1000], [null, 500, 1000],
    ])('amount %j + %j = %j', (amount, step, result) => expect(addedAmount(amount, step)).toBe(result));

    it('one more package of a weight/volume item is its stored amount', () => {
        expect(measureStep({ amount: 500, unit: 'g' })).toBe(500);
        expect(measureStep({ amount: null, unit: 'l' })).toBe(1);
        expect(measureStep({ amount: 0, unit: 'l' })).toBe(1);
    });

    it.each([['1', 1], ['1,5', 1.5], [' 2 ', 2], ['', null], ['0', null], ['-1', null], ['abc', null], [3, 3]])(
        'dialog amount %j → %j', (value, result) => expect(dialogAmount(value)).toBe(result),
    );
});

describe('Einlagern (known code)', () => {
    const fridge = 'fridge';
    const shelf = 'shelf';

    it.each([
        ['no amount counts as 1', { amount: null }, 2],
        ['piece unit +1', { amount: 2, unit: 'Stk.' }, 3],
        ['pack +1', { amount: 1, unit: 'Pck.' }, 2],
    ])('open piece-like item: %s', (_, fields, amount) => {
        const milk = item('m', 'Milch', fridge, fields);
        const action = decideStock({ name: 'milch', items: [milk], placeId: fridge });
        expect(action).toMatchObject({ kind: 'increment', item: milk, patch: { amount }, before: { amount: fields.amount } });
    });

    it('weight/volume units are never changed silently: «ist schon da» with the stored size as step', () => {
        const milk = item('m', 'Milch', fridge, { amount: 1, unit: 'l' });
        expect(decideStock({ name: 'Milch', items: [milk], placeId: fridge })).toEqual({ kind: 'exists', item: milk, step: 1 });
        const flour = item('f', 'Mehl', fridge, { amount: 500, unit: 'g' });
        const exists = decideStock({ name: 'Mehl', items: [flour], placeId: fridge });
        expect(exists).toMatchObject({ kind: 'exists', step: 500 });
        expect(stepUp(flour, exists.step)).toMatchObject({ kind: 'increment', patch: { amount: 1000 }, before: { amount: 500 }, added: 500 });
    });

    it('a used up item is opened again with amount 1 (weight/volume: its amount stays)', () => {
        const butter = item('b', 'Butter', fridge, { done: true, amount: 3 });
        expect(decideStock({ name: 'Butter', items: [butter], placeId: fridge }))
            .toMatchObject({ kind: 'reopen', patch: { done: false, amount: 1 }, before: { done: true, amount: 3 } });
        const flour = item('f', 'Mehl', fridge, { done: true, amount: 500, unit: 'g' });
        expect(decideStock({ name: 'Mehl', items: [flour], placeId: fridge })).toMatchObject({ kind: 'reopen', patch: { amount: 500 } });
    });

    it('nothing of the name: a new item in the target place, amount 1', () => {
        expect(decideStock({ name: 'Joghurt', items: [item('m', 'Milch', fridge)], placeId: fridge }))
            .toEqual({ kind: 'add', placeId: fridge, fields: { name: 'Joghurt', amount: 1, unit: null } });
    });

    it('a shown place only counts its own items; «Alle Orte» any place, the target first, open before used up', () => {
        const elsewhere = item('m2', 'Milch', shelf, { amount: 1 });
        expect(decideStock({ name: 'Milch', items: [elsewhere], placeId: fridge })).toMatchObject({ kind: 'add', placeId: fridge });
        expect(decideStock({ name: 'Milch', items: [elsewhere], placeId: fridge, everywhere: true })).toMatchObject({ kind: 'increment', item: elsewhere });
        const usedHere = item('m1', 'Milch', fridge, { done: true });
        expect(decideStock({ name: 'Milch', items: [usedHere, elsewhere], placeId: fridge, everywhere: true })).toMatchObject({ kind: 'increment', item: elsewhere });
        const openHere = item('m3', 'Milch', fridge, { amount: 4 });
        expect(decideStock({ name: 'Milch', items: [elsewhere, openHere], placeId: fridge, everywhere: true })).toMatchObject({ item: openHere, patch: { amount: 5 } });
    });

    it('«Alle Orte» without a place: open items still count, a new one asks for the place', () => {
        const milk = item('m', 'Milch', shelf);
        expect(decideStock({ name: 'Milch', items: [milk], placeId: null, everywhere: true })).toMatchObject({ kind: 'increment' });
        expect(decideStock({ name: 'Brot', items: [milk], placeId: null, everywhere: true })).toEqual({ kind: 'ask-place', name: 'Brot' });
    });
});

describe('Aufbrauchen (known code)', () => {
    it.each([
        ['amount 3 → 2', { amount: 3 }, 'decrement', { amount: 2 }],
        ['amount 1.5 → 0.5', { amount: 1.5, unit: 'Stk.' }, 'decrement', { amount: 0.5 }],
        ['amount 1 → used up', { amount: 1 }, 'use-up', { done: true }],
        ['no amount → used up', { amount: null }, 'use-up', { done: true }],
        ['weight/volume → used up (the package is empty)', { amount: 3, unit: 'l' }, 'use-up', { done: true }],
    ])('%s', (_, fields, kind, patch) => {
        const milk = item('m', 'Milch', 'fridge', fields);
        expect(decideUse({ name: 'Milch', items: [milk], placeId: 'fridge' })).toMatchObject({ kind, patch });
    });

    it('with «+ Nachkaufen» an item that becomes used up is restocked, a decremented one not', () => {
        expect(decideUse({ name: 'Milch', items: [item('m', 'Milch', 'fridge')], placeId: 'fridge', restock: true }))
            .toMatchObject({ kind: 'use-up', restock: true, before: { done: false } });
        expect(decideUse({ name: 'Milch', items: [item('m', 'Milch', 'fridge', { amount: 2 })], placeId: 'fridge', restock: true }))
            .not.toHaveProperty('restock');
    });

    it('uses up in any place (the target first); nothing open: already used up or not in the pantry', () => {
        const here = item('a', 'Milch', 'fridge');
        const there = item('b', 'Milch', 'shelf');
        expect(decideUse({ name: 'Milch', items: [there, here], placeId: 'fridge' }).item).toBe(here);
        expect(decideUse({ name: 'Milch', items: [there], placeId: 'fridge' }).item).toBe(there);
        expect(decideUse({ name: 'Milch', items: [{ ...here, done: true }], placeId: 'fridge' })).toMatchObject({ kind: 'already-used-up' });
        expect(decideUse({ name: 'Milch', items: [], placeId: 'fridge' })).toEqual({ kind: 'missing', name: 'Milch' });
    });
});

describe('«Neues Produkt» / «Neu erfassen» submitted', () => {
    it('adds a new item with the entered amount and unit', () => {
        expect(stockFromDialog({ name: 'Reis', items: [], placeId: 'shelf', amount: 2, unit: 'kg' }))
            .toEqual({ kind: 'add', placeId: 'shelf', fields: { name: 'Reis', amount: 2, unit: 'kg' } });
    });

    it('an open item of the name in the place takes the amount when the units fit, else a new item', () => {
        const rice = item('r', 'Reis', 'shelf', { amount: 1, unit: 'kg' });
        expect(stockFromDialog({ name: 'Reis', items: [rice], placeId: 'shelf', amount: 500, unit: 'g' }))
            .toMatchObject({ kind: 'increment', patch: { amount: 1.5 }, before: { amount: 1 } });
        expect(stockFromDialog({ name: 'Reis', items: [rice], placeId: 'shelf', amount: 2, unit: 'Pck.' })).toMatchObject({ kind: 'add' });
        expect(stockFromDialog({ name: 'Reis', items: [rice], placeId: 'other', amount: 1, unit: 'kg' })).toMatchObject({ kind: 'add', placeId: 'other' });
    });

    it('a used up one is opened again with the entered amount; «Neu erfassen» always adds', () => {
        const rice = item('r', 'Reis', 'shelf', { done: true, amount: 1, unit: 'kg' });
        expect(stockFromDialog({ name: 'Reis', items: [rice], placeId: 'shelf', amount: 2, unit: 'kg' }))
            .toMatchObject({ kind: 'reopen', patch: { done: false, amount: 2, unit: 'kg' }, before: { done: true, amount: 1, unit: 'kg' } });
        const open = item('o', 'Reis', 'shelf', { amount: 1, unit: 'kg' });
        expect(stockFromDialog({ name: 'Reis', items: [open], placeId: 'shelf', amount: 1, unit: 'kg', separate: true })).toMatchObject({ kind: 'add' });
    });
});

describe('places, undo and rows', () => {
    it('the place of new items in «Alle Orte»: remembered, the only one, else ask', () => {
        const places = [{ id: 'a' }, { id: 'b' }];
        expect(scanPlace(places, 'b')).toBe('b');
        expect(scanPlace(places, 'gone')).toBeNull();
        expect(scanPlace([{ id: 'a' }], null)).toBe('a');
        expect(scanPlace([], null)).toBeNull();
    });

    it('the inverse patch restores the previous values (undo)', () => {
        expect(inversePatch({ amount: 2, done: false }, { amount: 3 })).toEqual({ amount: 2 });
        expect(inversePatch({ done: true }, { done: false, amount: 1 })).toEqual({ done: true, amount: null });
        expect(inversePatch({}, { done: true })).toEqual({ done: false });
    });

    it('only changes offer «Rückgängig»', () => {
        expect(['increment', 'decrement', 'reopen', 'add', 'use-up'].every((kind) => changesData({ kind }))).toBe(true);
        expect(['exists', 'already-used-up', 'missing', 'ask-place'].some((kind) => changesData({ kind }))).toBe(false);
    });

    const t = (key, replace = {}) => Object.entries(replace).reduce((text, [name, value]) => text.replace(`:${name}`, value), key);
    const amountText = ({ amount, unit }) => [amount ?? '', unit ?? ''].filter((part) => part !== '').join(' ');
    const placeName = (id) => ({ fridge: 'Kühlschrank' })[id] ?? '';

    it.each([
        [decideStock({ name: 'Milch', items: [item('m', 'Milch', 'fridge', { amount: 2, unit: 'Stk.' })], placeId: 'fridge' }), null, 'Milch +1 → 3 Stk.'],
        [stepUp(item('m', 'Milch', 'fridge', { amount: 1, unit: 'l' })), null, 'Milch +1 l → 2 l'],
        [decideStock({ name: 'Milch', items: [item('m', 'Milch', 'fridge', { amount: 1, unit: 'l' })], placeId: 'fridge' }), null, '“Milch” (1 l) is already there'],
        [decideStock({ name: 'Butter', items: [], placeId: 'fridge' }), null, 'Butter new in “Kühlschrank”'],
        [decideStock({ name: 'Milch', items: [item('m', 'Milch', 'fridge', { done: true })], placeId: 'fridge' }), null, 'Milch back in “Kühlschrank”'],
        [decideUse({ name: 'Eier', items: [item('e', 'Eier', 'fridge', { amount: 6 })], placeId: 'fridge' }), null, 'Eier −1 → 5'],
        [decideUse({ name: 'Milch', items: [item('m', 'Milch', 'fridge')], placeId: 'fridge' }), null, 'Milch used up'],
        [decideUse({ name: 'Milch', items: [item('m', 'Milch', 'fridge')], placeId: 'fridge', restock: true }), { list: 'Einkauf' }, 'Milch used up · on the shopping list “Einkauf”'],
        [decideUse({ name: 'Milch', items: [item('m', 'Milch', 'fridge')], placeId: 'fridge', restock: true }), { list: 'Einkauf', open: true }, 'Milch used up · already on “Einkauf”'],
        [decideUse({ name: 'Milch', items: [item('m', 'Milch', 'fridge', { done: true })], placeId: 'fridge' }), null, 'Milch is used up already'],
        [decideUse({ name: 'Milch', items: [], placeId: 'fridge' }), null, 'Milch is not in the pantry'],
    ])('row text %#', (action, restocked, text) => {
        expect(rowText(action, { t, amountText, placeName, restocked })).toBe(text);
    });
});

describe('in-store codes in «Neues Produkt» (phase 6)', () => {
    const inStore = { kind: 'gtin', code: '02112345012506' };
    it('are preset with the shop last chosen in a scan dialog, if it still exists', () => {
        expect(inStoreShop(inStore, true, 'M', ['M', 'C'])).toBe('M');
        expect(inStoreShop(inStore, true, 'Gone', ['M', 'C'])).toBe('');
        expect(inStoreShop(inStore, true, null, ['M'])).toBe('');
    });
    it('other codes are never bound to a shop', () => {
        expect(inStoreShop({ kind: 'gtin', code: '07610200000002' }, false, 'M', ['M'])).toBe('');
        expect(inStoreShop({ kind: 'other', code: 'ABC' }, false, 'M', ['M'])).toBe('');
        expect(inStoreShop(null, false, 'M', ['M'])).toBe('');
    });
});
