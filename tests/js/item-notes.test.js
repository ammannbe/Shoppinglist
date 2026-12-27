import { describe, expect, it } from 'vitest';
import { mergedAmount } from '../../resources/js/helpers.js';
import { bracketNote, parseItems } from '../../resources/js/item-phrase.js';
import { similarName } from '../../resources/js/voice/match.js';
import { entryKey, pantryRows, pantryWrites } from '../../resources/js/voice/pantry-diff.js';
import { editedEntry, mergeEntries, previewRows, previewWrites, withNote } from '../../resources/js/voice/preview.js';
import { addOperations, newVoiceSession, parseVoiceSession, setRowEdit } from '../../resources/js/voice/session.js';

// The Notiz (`items.note`, synced already) of items typed, said and edited in the voice preview (Benjamin 2026-12-27:
// «Es müssen auch Kommentare möglich sein» = the item's note).

const UNITS = ['Stk.', 'g', 'kg', 'ml', 'dl', 'l', 'Pck.', 'Bund', 'Fl.'];
const KNOWN = ['Spinat (tiefgekühlt)', 'Salz und Pfeffer'];
const said = (...texts) => texts.map((text, index) => ({ id: `s${index}`, text }));
const PLACES = [{ id: 'p1', name: 'Kühlschrank', kind: 'pantry' }];

describe('a note in brackets when typing', () => {
    it('moves the bracket at the end of the name into the note', () => {
        expect(parseItems('2 l Milch (laktosefrei)', UNITS)).toEqual([{ name: 'Milch', amount: 2, unit: 'l', note: 'laktosefrei', none: false }]);
        // Commas inside the brackets do not split the enumeration.
        expect(parseItems('Milch (laktosefrei, Bio), Brot und 3 Äpfel (Gala)', UNITS).map(({ name, amount, note }) => [name, amount, note]))
            .toEqual([['Milch', null, 'laktosefrei, Bio'], ['Brot', null, null], ['Äpfel', 3, 'Gala']]);
        // A vague amount keeps its note, the bracket is added.
        expect(parseItems('ein paar Eier (Freiland)', UNITS)[0]).toMatchObject({ name: 'Eier', note: 'ein paar, Freiland' });
    });

    it('keeps known names with brackets and odd input as it is', () => {
        expect(parseItems('Spinat (tiefgekühlt)', UNITS, { known: KNOWN })[0]).toMatchObject({ name: 'Spinat (tiefgekühlt)', note: null });
        expect(bracketNote({ name: '(nur Klammer)', note: null })).toEqual({ name: '(nur Klammer)', note: null });
        expect(bracketNote({ name: 'Milch ()', note: null })).toMatchObject({ name: 'Milch', note: null });
        expect(bracketNote({ name: 'Milch', note: 'x' })).toEqual({ name: 'Milch', note: 'x' });
    });
});

describe('the note in the voice preview', () => {
    it('is kept with the edits of a row (older edits without one keep the said note)', () => {
        let session = newVoiceSession({ owner: 'anna@example.com', kind: 'lists', target: 'L' });
        session = setRowEdit(session, 'n:milch', { name: 'Milch', amount: '1', unit: 'l', note: ' laktosefrei ' });
        expect(session.edits['n:milch']).toEqual({ name: 'Milch', amount: 1, unit: 'l', note: 'laktosefrei' });
        expect(parseVoiceSession(JSON.stringify(session), 'anna@example.com').edits['n:milch'].note).toBe('laktosefrei');
        const old = JSON.parse(JSON.stringify(session));
        delete old.edits['n:milch'].note;
        expect('note' in parseVoiceSession(JSON.stringify(old), 'anna@example.com').edits['n:milch']).toBe(false);
        const original = { key: 'n:eier', name: 'Eier', amount: null, unit: null, note: 'ein paar' };
        expect(editedEntry(original, { name: 'Eier', amount: null, unit: null }).note).toBe('ein paar');
        expect(editedEntry(original, { name: 'Eier', amount: 6, unit: null }).note).toBeNull();
        expect(editedEntry(original, { name: 'Eier', amount: 6, unit: null, note: 'Bio' }).note).toBe('Bio');
        expect(editedEntry(original, { name: 'Eier', amount: null, unit: null, note: null }).note).toBeNull();
    });

    it('goes onto new items and is added to the note of existing ones (once)', () => {
        const items = [
            { id: 'm', shopping_list_id: 'L', name: 'Milch', amount: 1, unit: 'l', note: null, done: false },
            { id: 'r', shopping_list_id: 'L', name: 'Rahm', amount: 2, unit: 'dl', note: 'Vollrahm', done: false },
        ];
        const entries = mergeEntries(said('2 l Milch (laktosefrei)', 'Brot (Ruch)', 'Rahm'), UNITS);
        const rows = previewRows({ entries, items, listId: 'L', edits: { 'n:rahm': { name: 'Rahm', amount: 1, unit: 'dl', note: 'vollrahm' } } });
        expect(rows.map(({ name, change, note }) => [name, change, note])).toEqual([['Milch', 'more', 'laktosefrei'], ['Brot', 'new', 'Ruch'], ['Rahm', 'more', 'vollrahm']]);
        const writes = previewWrites(rows, 'L');
        expect(writes.adds).toEqual([{ placeId: 'L', fields: { name: 'Brot', amount: null, unit: null, note: 'Ruch' } }]);
        expect(writes.updates[0]).toMatchObject({ id: 'm', patch: { amount: 3, unit: 'l', note: 'laktosefrei' }, before: { amount: 1, unit: 'l', note: null } });
        // The same note again (case ignored) changes nothing.
        expect(writes.updates[1].patch).toEqual({ amount: 3, unit: 'dl' });
        expect(withNote({ amount: 1 }, 'Bio', { note: 'Gala' })).toEqual({ amount: 1, note: 'Gala, Bio' });
        expect(withNote({ amount: 1 }, 'gala', { note: 'Gala, Bio' })).toEqual({ amount: 1 });
        expect(withNote({ amount: 1 }, '  ', { note: null })).toEqual({ amount: 1 });
    });

    it('in the Vorrat: an Inventur with the same amount and a new note only changes the note', () => {
        const items = [{ id: 'e', shopping_list_id: 'p1', name: 'Eier', amount: 6, unit: null, note: null, done: false }];
        const options = { same: similarName, merge: (entry, next) => mergedAmount(entry, next), keyOf: entryKey };
        const entries = addOperations({ ...newVoiceSession(), sentences: [] }, [{ op: 'set', name: 'Eier', amount: 6, note: 'Freiland' }], ['s1'], options).entries;
        const { rows } = pantryRows({ entries, items, places: PLACES, scope: 'p1', mode: 'inventory' });
        expect(rows[0]).toMatchObject({ change: 'set', patch: { note: 'Freiland' }, before: { note: null } });
        const edited = pantryRows({ entries, items, places: PLACES, scope: 'p1', mode: 'inventory', edits: { [rows[0].key]: { name: 'Eier', amount: 8, unit: null, note: 'Bio' } } });
        expect(edited.rows[0]).toMatchObject({ change: 'set', note: 'Bio', patch: { amount: 8, note: 'Bio' } });
        expect(pantryWrites(edited.rows).updates[0].patch).toEqual({ amount: 8, note: 'Bio' });
    });
});
