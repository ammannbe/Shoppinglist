import { describe, expect, it } from 'vitest';
import {
    addUnknown, ALL_PLACES, countOf, countScan, inventoryDiff, inventoryScope, inventoryWrites, newInventory, parseInventory,
    removeUnknown, restockState, scannedCount, scopePlaceIds, setAllRestock, setChoice, writesCount,
} from '../../resources/js/scanner/inventory.js';

// Inventur (docs/barcode-scanning-plan.md 4.7, decisions 5 and 6).
const item = (id, name, place, fields = {}) => ({ id, name, shopping_list_id: place, done: false, amount: null, unit: null, ...fields });
const places = [{ id: 'fridge', name: 'Kühlschrank' }, { id: 'shelf', name: 'Vorratsschrank' }];
const code = (value, kind = 'gtin') => ({ kind, code: value, raw: value, format: 'ean_13', display: value });

function session(scope, scans = [], extra = {}) {
    let value = newInventory({ scope, now: 1 });
    for (const [name, count = 1] of scans) value = countScan(value, name, count);

    return { ...value, ...extra };
}

describe('session', () => {
    it('starts empty with the scope', () => {
        expect(newInventory({ scope: 'fridge', now: 5 })).toEqual({ version: 1, owner: null, scope: 'fridge', target: null, counts: [], unknown: [], choices: {}, started_at: 5 });
        expect(newInventory({ now: 5 }).scope).toBe(ALL_PLACES);
    });

    it('counts scans by name (case and spaces ignored), undo goes back, 0 removes the name', () => {
        let value = session('fridge');
        value = countScan(value, 'Reis');
        value = countScan(value, ' reis ');
        value = countScan(value, 'Linsen');
        expect(value.counts).toEqual([{ name: 'Reis', count: 2 }, { name: 'Linsen', count: 1 }]);
        expect(countOf(value, 'REIS')).toBe(2);
        value = countScan(value, 'Linsen', -1);
        expect(value.counts).toEqual([{ name: 'Reis', count: 2 }]);
        expect(countScan(value, 'Mehl', -1)).toEqual(value);
        expect(countScan(value, '   ')).toBe(value);
    });

    it('keeps unknown codes once and removes them', () => {
        let { session: value, added } = addUnknown(session('fridge'), code('07610000000001'));
        expect(added).toBe(true);
        ({ session: value, added } = addUnknown(value, code('07610000000001')));
        expect(added).toBe(false);
        ({ session: value } = addUnknown(value, code('07610000000001', 'other')));
        expect(value.unknown).toHaveLength(2);
        expect(removeUnknown(value, code('07610000000001')).unknown).toEqual([expect.objectContaining({ kind: 'other' })]);
    });

    it('«Gescannt n» counts every known scan and the unknown codes', () => {
        const value = addUnknown(session('fridge', [['Reis', 2], ['Linsen']]), code('1')).session;
        expect(scannedCount(value)).toBe(4);
        expect(scannedCount(null)).toBe(0);
    });

    it.each([
        ['nothing', null, null],
        ['broken JSON', '{', null],
        ['another version', JSON.stringify({ version: 2 }), null],
        ['a string', '"x"', null],
    ])('parse: %s → null', (_, json, result) => expect(parseInventory(json)).toBe(result));

    it('parses a stored session and drops bad entries', () => {
        const stored = {
            version: 1, scope: 'fridge', target: 'shelf', started_at: 7,
            counts: [{ name: 'Reis', count: 2 }, { name: '', count: 1 }, { name: 'X', count: 0 }, { name: 'Y', count: 'a' }, null],
            unknown: [{ kind: 'gtin', code: '1', raw: '1' }, { kind: 'nope', code: '2' }, { code: '' }],
            choices: { 'new:reis': { ticked: false, other: 1 }, 'missing:a': { restock: true }, 'x': 'bad', 'y': {} },
        };
        expect(parseInventory(JSON.stringify(stored))).toEqual({
            version: 1, owner: null, scope: 'fridge', target: 'shelf', started_at: 7,
            counts: [{ name: 'Reis', count: 2 }],
            unknown: [{ kind: 'gtin', code: '1', raw: '1', format: null, display: '1' }],
            choices: { 'new:reis': { ticked: false }, 'missing:a': { restock: true } },
        });
    });

    it('belongs to the account of the device: another account (shared device) or a guest never gets it', () => {
        const anna = newInventory({ scope: 'fridge', owner: 'anna@example.com', now: 1 });
        const json = JSON.stringify(countScan(anna, 'Reis'));
        expect(parseInventory(json, 'anna@example.com')).toEqual(expect.objectContaining({ owner: 'anna@example.com', counts: [{ name: 'Reis', count: 1 }] }));
        expect(parseInventory(json, 'ben@example.com')).toBe(null);
        expect(parseInventory(json, null)).toBe(null);
        expect(parseInventory(json)).toBe(null);
        // A guest's session is the guest's only; a session without an owner (older one) is not given to an account.
        const guest = JSON.stringify(newInventory({ scope: 'fridge', now: 1 }));
        expect(parseInventory(guest)).toEqual(expect.objectContaining({ owner: null }));
        expect(parseInventory(guest, 'anna@example.com')).toBe(null);
    });

    it('round trips through JSON', () => {
        const value = setChoice(addUnknown(session('shelf', [['Reis', 3]]), code('9')).session, 'new:reis', { ticked: false });
        expect(parseInventory(JSON.stringify(value))).toEqual(value);
    });

    it.each([
        ['fridge', 'fridge'], [ALL_PLACES, ALL_PLACES], ['gone', ALL_PLACES], [null, ALL_PLACES], ['', ALL_PLACES],
    ])('scope %j → %j', (scope, result) => expect(inventoryScope(places, scope)).toBe(result));

    it('covers one place or all places', () => {
        expect(scopePlaceIds(places, ALL_PLACES)).toEqual(['fridge', 'shelf']);
        expect(scopePlaceIds(places, 'shelf')).toEqual(['shelf']);
        expect(scopePlaceIds(places, 'gone')).toEqual([]);
    });
});

describe('inventoryDiff', () => {
    const items = [
        item('rice', 'Reis', 'shelf', { amount: 1 }),
        item('lentils', 'Linsen', 'shelf'),
        item('flour', 'Mehl', 'shelf', { amount: 2, unit: 'Pck.' }),
        item('sugar', 'Zucker', 'shelf', { amount: 1, unit: 'kg' }),
        item('coco', 'Kokosmilch', 'shelf', { done: true, amount: 1 }),
        item('milk', 'Milch', 'fridge', { amount: 1, unit: 'l' }),
        item('butter', 'Butter', 'fridge'),
        item('oil', 'Öl', 'shelf', { done: true, amount: 500, unit: 'ml' }),
    ];
    const hasCode = (name) => name !== 'Zucker';

    it('splits a place into Gefunden, Neu and Fehlt (wireframe 4.7)', () => {
        const diff = inventoryDiff({ session: session('shelf', [['Reis', 2], ['Linsen'], ['Kokosmilch', 3], ['Milch']]), items, places, hasCode });
        expect(diff.found.map((row) => [row.name, row.count, row.app, row.patch])).toEqual([
            ['Reis', 2, 1, { amount: 2 }],
            ['Linsen', 1, 1, null],
        ]);
        // Kokosmilch is used up here → opened again with the count; Milch is open in another place only → new here.
        expect(diff.added.map((row) => [row.name, row.count, row.reopen?.id ?? null, row.placeId, row.ticked])).toEqual([
            ['Kokosmilch', 3, 'coco', 'shelf', true],
            ['Milch', 1, null, 'shelf', true],
        ]);
        expect(diff.added[0].patch).toEqual({ done: false, amount: 3 });
        expect(diff.added[0].before).toEqual({ done: true, amount: 1 });
        expect(diff.added[1].fields).toEqual({ name: 'Milch', amount: 1, unit: null });
        // Fehlt: ticked with a code, «kein Code» unticked.
        expect(diff.missing.map((row) => [row.item.id, row.hasCode, row.ticked, row.restock])).toEqual([
            ['flour', true, true, false],
            ['sugar', false, false, false],
        ]);
        expect(diff.scanned).toBe(7);
    });

    it.each([
        ['no amount counts as 1, scanned once: nothing changes', { amount: null }, 1, null],
        ['no amount, scanned 3 times', { amount: null }, 3, { amount: 3 }],
        ['piece unit counted down', { amount: 4, unit: 'Stk.' }, 2, { amount: 2 }],
        ['same count', { amount: 2, unit: 'Dose' }, 2, null],
        ['weight unit: only «vorhanden»', { amount: 500, unit: 'g' }, 3, null],
        ['volume unit: only «vorhanden»', { amount: 1, unit: 'l' }, 1, null],
    ])('Gefunden: %s', (_, fields, count, patch) => {
        const diff = inventoryDiff({ session: session('shelf', [['Reis', count]]), items: [item('rice', 'Reis', 'shelf', fields)], places });
        expect(diff.found).toHaveLength(1);
        expect(diff.found[0].patch).toEqual(patch);
        expect(diff.found[0].kind).toBe(fields.unit && ['g', 'l'].includes(fields.unit) ? 'measure' : 'piece');
    });

    it('several open items of a name are «vorhanden» without a count change', () => {
        const diff = inventoryDiff({
            session: session(ALL_PLACES, [['Reis', 5]]),
            items: [item('a', 'Reis', 'fridge', { amount: 1 }), item('b', 'Reis', 'shelf', { amount: 2 })],
            places,
        });
        expect(diff.found[0]).toMatchObject({ several: true, app: 3, patch: null });
        expect(diff.missing).toEqual([]);
    });

    it('«Alle Orte»: open anywhere is found, new ones go into the chosen place, none chosen → no place', () => {
        const scans = [['Milch'], ['Reis'], ['Chips', 2]];
        let diff = inventoryDiff({ session: session(ALL_PLACES, scans), items, places, hasCode });
        expect(diff.found.map((row) => row.name)).toEqual(['Milch', 'Reis']);
        expect(diff.added).toEqual([expect.objectContaining({ name: 'Chips', placeId: null, count: 2 })]);
        expect(diff.missing.map((row) => row.item.id)).toEqual(['lentils', 'flour', 'sugar', 'butter']);
        diff = inventoryDiff({ session: session(ALL_PLACES, scans, { target: 'fridge' }), items, places, hasCode });
        expect(diff.added[0].placeId).toBe('fridge');
        diff = inventoryDiff({ session: session(ALL_PLACES, scans, { target: 'gone' }), items, places, hasCode });
        expect(diff.added[0].placeId).toBe(null);
    });

    it('a used up weight/volume item opens again with its stored amount', () => {
        const diff = inventoryDiff({ session: session('shelf', [['Öl', 2]]), items, places });
        expect(diff.added[0]).toMatchObject({ reopen: items[7], patch: { done: false, amount: 500 } });
    });

    it('items of other places and used up items are never missing', () => {
        const diff = inventoryDiff({ session: session('fridge'), items, places });
        expect(diff.missing.map((row) => row.item.id)).toEqual(['milk', 'butter']);
    });

    it('a deleted scope place has nothing', () => {
        const diff = inventoryDiff({ session: session('gone', [['Reis']]), items, places });
        expect(diff.found).toEqual([]);
        expect(diff.missing).toEqual([]);
        expect(diff.added[0].placeId).toBe(null);
    });

    it('choices: untick a new name, tick an item without code, restock one', () => {
        let value = session('shelf', [['Chips']]);
        value = setChoice(value, 'new:chips', { ticked: false });
        value = setChoice(value, 'missing:sugar', { ticked: true });
        value = setChoice(value, 'missing:flour', { restock: true });
        const diff = inventoryDiff({ session: value, items, places, hasCode });
        expect(diff.added[0].ticked).toBe(false);
        expect(diff.missing.find((row) => row.item.id === 'sugar')).toMatchObject({ ticked: true, restock: false });
        expect(diff.missing.find((row) => row.item.id === 'flour')).toMatchObject({ ticked: true, restock: true });
    });

    it('an unticked missing item is never restocked', () => {
        let value = setChoice(session('shelf'), 'missing:flour', { restock: true });
        value = setChoice(value, 'missing:flour', { ticked: false });
        expect(inventoryDiff({ session: value, items, places }).missing.find((row) => row.item.id === 'flour').restock).toBe(false);
    });

    it('lists the unknown codes', () => {
        const value = addUnknown(session('shelf'), code('5')).session;
        expect(inventoryDiff({ session: value, items, places }).unknown).toEqual([value.unknown[0]]);
    });
});

describe('«Alle nachkaufen» / «Keine nachkaufen»', () => {
    const missing = [
        { key: 'missing:a', ticked: true, restock: false },
        { key: 'missing:b', ticked: true, restock: true },
        { key: 'missing:c', ticked: false, restock: false },
    ];

    it('sets restock on every ticked row only', () => {
        expect(setAllRestock(session('x'), missing, true).choices).toEqual({ 'missing:a': { restock: true }, 'missing:b': { restock: true } });
        expect(setAllRestock(session('x'), missing, false).choices).toEqual({ 'missing:a': { restock: false }, 'missing:b': { restock: false } });
    });

    it.each([
        [missing, { ticked: 2, restocked: 1, all: false, none: false }],
        [[missing[1]], { ticked: 1, restocked: 1, all: true, none: false }],
        [[missing[0]], { ticked: 1, restocked: 0, all: false, none: true }],
        [[], { ticked: 0, restocked: 0, all: false, none: true }],
    ])('state of %j', (rows, state) => expect(restockState(rows)).toEqual(state));
});

describe('inventoryWrites', () => {
    const items = [
        item('rice', 'Reis', 'shelf', { amount: 1 }),
        item('flour', 'Mehl', 'shelf', { amount: 2 }),
        item('sugar', 'Zucker', 'shelf'),
        item('salt', 'Salz', 'shelf'),
        item('coco', 'Kokosmilch', 'shelf', { done: true, amount: 1 }),
    ];

    it('counts, new and reopened items, used up items with and without restock', () => {
        let value = session('shelf', [['Reis', 2], ['Kokosmilch', 3], ['Chips']]);
        value = setChoice(value, 'missing:flour', { restock: true });
        value = setChoice(value, 'missing:salt', { ticked: false });
        const diff = inventoryDiff({ session: value, items, places, hasCode: () => true });
        const writes = inventoryWrites(diff);
        expect(writes.updates).toEqual([
            { id: 'rice', patch: { amount: 2 }, before: { amount: 1 }, kind: 'count' },
            { id: 'coco', patch: { done: false, amount: 3 }, before: { done: true, amount: 1 }, kind: 'reopen' },
            { id: 'flour', patch: { done: true }, before: { done: false }, kind: 'used-up' },
            { id: 'sugar', patch: { done: true }, before: { done: false }, kind: 'used-up' },
        ]);
        expect(writes.adds).toEqual([{ placeId: 'shelf', fields: { name: 'Chips', amount: 1, unit: null } }]);
        expect(writes.restock.map((each) => each.id)).toEqual(['flour']);
        expect(writes.needsPlace).toEqual([]);
        expect(writesCount(writes)).toBe(5);
    });

    it('unticked new names are not written; a new name without place is reported', () => {
        let value = session(ALL_PLACES, [['Chips'], ['Nüsse']]);
        value = setChoice(value, 'new:chips', { ticked: false });
        const writes = inventoryWrites(inventoryDiff({ session: value, items: [], places }));
        expect(writes.adds).toEqual([]);
        expect(writes.needsPlace).toEqual(['Nüsse']);
    });

    it('nothing scanned and nothing coded: nothing to write', () => {
        const writes = inventoryWrites(inventoryDiff({ session: session('shelf'), items, places, hasCode: () => false }));
        expect(writesCount(writes)).toBe(0);
    });
});
