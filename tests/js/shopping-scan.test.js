import { describe, expect, it } from 'vitest';
import {
    addDoneFields, changesShopping, connectOptions, countersAfter, countersUndone, countPackage, currentScanStore, decideShopping,
    MAX_COUNTED, packagesOf, scanTargetList, shoppingRowText, shoppingSummary,
} from '../../resources/js/scanner/shopping-scan.js';

// Shopping scan «Einkauf» (docs/barcode-scanning-plan.md 3.6, 4.5; phase 4).
const item = (id, name, fields = {}) => ({ id, name, shopping_list_id: 'list', done: false, amount: null, unit: null, ...fields });
const t = (key, values = {}) => Object.entries(values).reduce((text, [name, value]) => text.replaceAll(`:${name}`, String(value)), key);

describe('packages to scan', () => {
    it.each([
        [null, null, 1], [1, null, 1], [2, null, 2], [3, 'Stk.', 3], [6, 'Pck.', 6], [2, 'Fl.', 2],
        [2.5, null, 1], [0, null, 1], [-2, null, 1], [MAX_COUNTED, null, MAX_COUNTED], [MAX_COUNTED + 1, null, 1],
        [2, 'l', 1], [500, 'g', 1], [2, 'kg', 1], [3, 'EL', 1],
    ])('amount %j unit %j → %j', (amount, unit, total) => expect(packagesOf({ amount, unit })).toBe(total));
});

describe('decision table', () => {
    const milk = item('milk', 'Milch', { amount: 2 });
    const butter = item('butter', 'Butter');
    const bread = item('bread', 'Brot', { done: true });
    const items = [milk, butter, bread];

    it.each([
        ['open item without amount ticks at once', 'Butter', {}, { kind: 'tick', count: 1, total: 1 }],
        ['name matched case and space insensitive', '  butter ', {}, { kind: 'tick', count: 1, total: 1 }],
        ['piece-like amount 2: first package counts 1/2', 'Milch', {}, { kind: 'count', count: 1, total: 2 }],
        ['second package ticks 2/2', 'Milch', { milk: 1 }, { kind: 'tick', count: 2, total: 2 }],
        ['a stale counter (ticked, unticked by hand) starts again', 'Milch', { milk: 2 }, { kind: 'count', count: 1, total: 2 }],
        ['only a done item → already done', 'Brot', {}, { kind: 'already-done' }],
        ['not on the list', 'Chips', {}, { kind: 'not-on-list', name: 'Chips' }],
    ])('%s', (label, name, counters, expected) => {
        expect(decideShopping({ name, items, counters })).toMatchObject(expected);
    });

    it('ticking patches done and keeps the inverse patch', () => {
        const action = decideShopping({ name: 'Butter', items });
        expect(action.patch).toEqual({ done: true });
        expect(action.before).toEqual({ done: false });
        expect(action.item).toBe(butter);
    });

    it('the open item wins over a done one of the same name, the first open one in the shown order', () => {
        const done = item('a', 'Eier', { done: true });
        const first = item('b', 'Eier');
        const second = item('c', 'Eier');
        expect(decideShopping({ name: 'Eier', items: [done, first, second] }).item).toBe(first);
    });

    it('weight/volume amounts tick at once', () => {
        expect(decideShopping({ name: 'Mehl', items: [item('flour', 'Mehl', { amount: 2, unit: 'kg' })] })).toMatchObject({ kind: 'tick', total: 1 });
    });

    it('nothing at all → not on the list', () => {
        expect(decideShopping({ name: 'Milch', items: [] })).toEqual({ kind: 'not-on-list', name: 'Milch' });
        expect(decideShopping({ name: 'Milch', items: null })).toEqual({ kind: 'not-on-list', name: 'Milch' });
    });
});

describe('counters', () => {
    const three = item('x', 'Joghurt', { amount: 3 });

    it('counts 1/3, 2/3, then ticks at 3/3', () => {
        let counters = {};
        const kinds = [];
        for (let scan = 0; scan < 3; scan++) {
            const action = countPackage(three, counters);
            kinds.push(`${action.kind} ${action.count}/${action.total}`);
            counters = countersAfter(action, counters);
        }
        expect(kinds).toEqual(['count 1/3', 'count 2/3', 'tick 3/3']);
        expect(counters).toEqual({ x: 3 });
    });

    it('undo goes one package back (an undone tick is ticked by the next scan again)', () => {
        const tick = countPackage(three, { x: 2 });
        expect(tick.kind).toBe('tick');
        const after = countersAfter(tick, { x: 2 });
        const undone = countersUndone(tick, after);
        expect(undone).toEqual({ x: 2 });
        expect(countPackage(three, undone)).toMatchObject({ kind: 'tick', count: 3 });
        const first = countPackage(three, {});
        expect(countersUndone(first, countersAfter(first, {}))).toEqual({ x: 0 });
    });

    it('other results leave the counters alone', () => {
        const counters = { x: 1 };
        expect(countersAfter({ kind: 'not-on-list', name: 'x' }, counters)).toBe(counters);
        expect(countersUndone({ kind: 'already-done', item: three }, counters)).toBe(counters);
    });

    it('counters are per item: another item of the list starts at 1', () => {
        const other = item('y', 'Rahm', { amount: 2 });
        expect(countPackage(other, { x: 2 })).toMatchObject({ kind: 'count', count: 1 });
    });
});

describe('current shop', () => {
    it.each([
        ['one filtered shop wins', { filter: ['M'], quickStore: 'C', stored: 'D', known: ['M', 'C', 'D'] }, 'M'],
        ['several filtered shops: the quick entry shop', { filter: ['M', 'C'], quickStore: 'C', stored: 'D', known: ['M', 'C', 'D'] }, 'C'],
        ['no filter: the quick entry shop', { filter: [], quickStore: 'A', stored: 'D', known: ['A', 'D'] }, 'A'],
        ['then the shop last chosen in the scan dialog', { filter: [], quickStore: '', stored: 'D', known: ['M', 'D'] }, 'D'],
        ['a stored shop that is gone is ignored', { filter: [], quickStore: '', stored: 'Volg', known: ['M'] }, ''],
        ['stored shop matched by name (case)', { stored: 'quartierladen', known: ['Quartierladen'] }, 'Quartierladen'],
        ['nothing → none', {}, ''],
    ])('%s', (label, context, expected) => expect(currentScanStore(context)).toBe(expected));
});

describe('target list, summary, fields', () => {
    const lists = [{ id: 'a', name: 'Wocheneinkauf' }, { id: 'b', name: 'Party' }];

    it.each([['b', 'b'], ['gone', 'a'], [null, 'a']])('stored %j → %j', (value, expected) => expect(scanTargetList(lists, value)).toBe(expected));
    it('no lists → null', () => expect(scanTargetList([], 'a')).toBeNull());

    it('counts open and done items', () => {
        expect(shoppingSummary([item('1', 'a'), item('2', 'b', { done: true }), item('3', 'c')])).toEqual({ open: 2, done: 1 });
        expect(shoppingSummary(null)).toEqual({ open: 0, done: 0 });
    });

    it('«Hinzufügen (erledigt)»: ticked, with the current shop', () => {
        expect(addDoneFields(' Chips ', 'M')).toEqual({ name: 'Chips', done: true, amount: null, unit: null, stores: ['M'] });
        expect(addDoneFields('Chips', null).stores).toEqual([]);
    });

    it('which results can be undone', () => {
        expect(['count', 'tick', 'add-done', 'already-done', 'not-on-list'].map((kind) => changesShopping({ kind }))).toEqual([true, true, true, false, false]);
    });
});

describe('«Mit offenem Eintrag verbinden»', () => {
    const categories = { Milch: 'dairy', Brot: 'bakery', Rahm: 'dairy', Chips: 'snacks' };
    const categoryOf = (name) => categories[name] ?? 'other';
    const items = [item('1', 'Brot'), item('2', 'Milch'), item('3', 'Chips', { done: true }), item('4', 'Rahm')];

    it('open items only, the same category first, otherwise the shown order', () => {
        expect(connectOptions(items, 'dairy', categoryOf).map((each) => each.name)).toEqual(['Milch', 'Rahm', 'Brot']);
    });
    it('unknown code (no category): the shown order', () => {
        expect(connectOptions(items, null, categoryOf).map((each) => each.name)).toEqual(['Brot', 'Milch', 'Rahm']);
    });
});

describe('row texts', () => {
    const milk = item('m', 'Milch', { amount: 2 });
    it.each([
        [{ kind: 'count', item: milk, count: 1, total: 2 }, 'Milch 1/2'],
        [{ kind: 'tick', item: milk, count: 2, total: 2 }, 'Milch 2/2 done'],
        [{ kind: 'tick', item: milk, count: 1, total: 1 }, 'Milch done'],
        [{ kind: 'already-done', item: milk }, 'Milch is done already'],
        [{ kind: 'not-on-list', name: 'Chips' }, 'Chips is not on “Party”'],
        [{ kind: 'add-done', name: 'Chips' }, 'Chips added to “Party” (done)'],
    ])('%j → %s', (action, text) => expect(shoppingRowText(action, { t, listName: 'Party' })).toBe(text));
});
