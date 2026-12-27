import { describe, expect, it } from 'vitest';
import { contextNames, mergeEntries, previewRows, previewSummary, previewWrites } from '../../resources/js/voice/preview.js';
import {
    addSentence, newVoiceSession, parseVoiceSession, removeSentence, sessionHasContent, setRowChoice, setRowEdit, VOICE_KEY,
} from '../../resources/js/voice/session.js';
import { forgetScanState } from '../../resources/js/scanner/scan-state.js';

const UNITS = ['Stk.', 'g', 'kg', 'ml', 'dl', 'l', 'Pck.', 'Bund', 'Fl.'];
const said = (...texts) => texts.map((text, index) => ({ id: `s${index}`, text }));

describe('voice session', () => {
    it('keeps sentences, choices and edits and belongs to one account', () => {
        let session = newVoiceSession({ owner: 'anna@example.com', kind: 'pantry', target: 'p1', now: 1 });
        session = addSentence(session, { id: 'a', text: ' drei Eier ' });
        session = addSentence(session, { id: 'b', text: 'Milch', source: 'typed' });
        session = addSentence(session, { id: 'c', text: '   ' });
        session = setRowChoice(session, 'n:eier', false);
        session = setRowEdit(session, 'n:milch', { name: 'Vollmilch', amount: '2', unit: 'l' });
        expect(session.sentences).toEqual([{ id: 'a', text: 'drei Eier', source: 'voice' }, { id: 'b', text: 'Milch', source: 'typed' }]);
        const json = JSON.stringify(session);
        expect(parseVoiceSession(json, 'anna@example.com')).toEqual(session);
        // Another account (shared device) never sees it.
        expect(parseVoiceSession(json, 'ben@example.com')).toBeNull();
        expect(parseVoiceSession(json, null)).toBeNull();
        expect(parseVoiceSession('{nope', 'anna@example.com')).toBeNull();
        expect(sessionHasContent(removeSentence(removeSentence(session, 'a'), 'b'))).toBe(false);
        expect(setRowEdit(session, 'n:milch', null).edits).toEqual({});
    });

    it('is removed with the scan keys of the device', () => {
        // `shoppinglist.voice-hold`: the setting of the removed hold-to-talk mode, still wiped on older devices.
        const data = new Map([[VOICE_KEY, '{}'], ['shoppinglist.voice-hold', '1'], ['shoppinglist.lists', 'x']]);
        const storage = { get length() { return data.size; }, key: (index) => [...data.keys()][index], removeItem: (key) => data.delete(key) };
        forgetScanState(storage);
        expect([...data.keys()]).toEqual(['shoppinglist.lists']);
    });
});

describe('mergeEntries', () => {
    it('reads every sentence and adds up names said twice', () => {
        const entries = mergeEntries(said('drei Eier und Milch', 'noch zwei Eier', 'ein halbes Kilo Mehl', '500 Gramm Mehl'), UNITS);
        expect(entries.map(({ name, amount, unit, from }) => [name, amount, unit, from])).toEqual([
            ['Eier', 5, null, ['s0', 's1']], ['Milch', null, null, ['s0']], ['Mehl', 1, 'kg', ['s2', 's3']],
        ]);
    });

    it('«keine …» cancels a name said before and the other way round', () => {
        expect(mergeEntries(said('zwei Eier', 'keine Eier'), UNITS)[0]).toMatchObject({ name: 'Eier', none: true, amount: null });
        expect(mergeEntries(said('keine Eier', 'zwei Eier'), UNITS)[0]).toMatchObject({ name: 'Eier', none: false, amount: 2 });
    });
});

describe('previewRows', () => {
    const items = [
        { id: 'i1', shopping_list_id: 'p1', name: 'Eier', amount: 2, unit: null, done: false },
        { id: 'i2', shopping_list_id: 'p1', name: 'Mehl', amount: 500, unit: 'g', done: false },
        { id: 'i3', shopping_list_id: 'p1', name: 'Milch', amount: 1, unit: 'l', done: true },
        { id: 'i4', shopping_list_id: 'p1', name: 'Butter', amount: 1, unit: null, done: false },
        { id: 'x1', shopping_list_id: 'other', name: 'Reis', amount: null, unit: null, done: false },
    ];

    it('compares with the place: neu, mehr, wieder da, entfällt, unverändert', () => {
        const entries = mergeEntries(said('drei Eier, ein halbes Kilo Mehl', 'zwei Liter Milch', 'keine Butter mehr', 'Reis', 'keine Pasta'), UNITS);
        const rows = previewRows({ entries, items, listId: 'p1', pantry: true });
        expect(rows.map(({ name, change, patch, fields, selected }) => [name, change, patch ?? fields, selected])).toEqual([
            ['Eier', 'more', { amount: 5, unit: null }, true],
            ['Mehl', 'more', { amount: 1000, unit: 'g' }, true],
            ['Milch', 'reopen', { done: false, amount: 2, unit: 'l' }, true],
            ['Butter', 'gone', { done: true }, true],
            ['Reis', 'new', { name: 'Reis', amount: null, unit: null }, true],
            ['Pasta', 'same', undefined, false],
        ]);
        expect(rows[0].before).toEqual({ amount: 2, unit: null });
        expect(previewSummary(rows)).toEqual({ added: 1, changed: 3, removed: 1, total: 5 });
        const writes = previewWrites(rows, 'p1');
        expect(writes.adds).toEqual([{ placeId: 'p1', fields: { name: 'Reis', amount: null, unit: null } }]);
        expect(writes.updates.map(({ id, patch }) => [id, patch])).toEqual([
            ['i1', { amount: 5, unit: null }], ['i2', { amount: 1000, unit: 'g' }], ['i3', { done: false, amount: 2, unit: 'l' }], ['i4', { done: true }],
        ]);
        expect(writes.restock).toEqual([]);
    });

    it('a shopping list only adds; «keine» changes nothing there', () => {
        const list = [{ id: 'l1', shopping_list_id: 'L', name: 'Eier', amount: 6, unit: null, done: false }, { id: 'l2', shopping_list_id: 'L', name: 'Brot', amount: null, unit: null, done: true }];
        const rows = previewRows({ entries: mergeEntries(said('sechs Eier, Brot und keine Milch', 'ein paar Äpfel'), UNITS), items: list, listId: 'L' });
        expect(rows.map(({ name, change, note }) => [name, change, note])).toEqual([
            ['Eier', 'more', null], ['Brot', 'new', null], ['Milch', 'same', null], ['Äpfel', 'new', 'ein paar'],
        ]);
        expect(previewWrites(rows, 'L').adds.at(-1).fields).toEqual({ name: 'Äpfel', amount: null, unit: null, note: 'ein paar' });
    });

    it('units that do not convert become a new item; choices and edits apply', () => {
        const entries = mergeEntries(said('zwei Packungen Mehl', 'drei Eier'), UNITS);
        const rows = previewRows({ entries, items, listId: 'p1', pantry: true, choices: { 'n:eier': { selected: false } }, edits: { 'n:mehl': { name: 'Dinkelmehl', amount: 1, unit: 'kg' } } });
        expect(rows[0]).toMatchObject({ name: 'Dinkelmehl', change: 'new', fields: { name: 'Dinkelmehl', amount: 1, unit: 'kg' }, edited: true });
        expect(rows[1]).toMatchObject({ name: 'Eier', change: 'more', selected: false });
        expect(previewWrites(rows, 'p1').updates).toEqual([]);
        const plain = previewRows({ entries: mergeEntries(said('zwei Packungen Mehl'), UNITS), items, listId: 'p1', pantry: true });
        expect(plain[0]).toMatchObject({ change: 'new', mismatch: { id: 'i2' } });
    });

    it('gives the names of the target as context for the transcription', () => {
        expect(contextNames({ items: [{ name: 'Eier' }, { name: 'eier' }, { name: 'X' }], lists: [{ name: 'Kühlschrank' }], units: ['Pck.'] }))
            .toEqual(['Eier', 'Kühlschrank', 'Pck.']);
        expect(contextNames({ items: Array.from({ length: 150 }, (_, index) => ({ name: `Produkt ${index}` })) })).toHaveLength(100);
    });
});
