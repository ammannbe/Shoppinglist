import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mergedAmount } from '../../resources/js/helpers.js';
import { buildVocabulary, repairText } from '../../resources/js/voice/repair.js';
import { parseItems } from '../../resources/js/item-phrase.js';
import { canonicalName, foldName, itemRefs, matchItem, similarName } from '../../resources/js/voice/match.js';
import {
    convertAmount, entryKey, localOperations, pantryRows, pantrySummary, pantryWrites, previewContext, resolveOperations,
} from '../../resources/js/voice/pantry-diff.js';
import { addOperations, newVoiceSession, parseVoiceSession, removeSentence, uninterpreted } from '../../resources/js/voice/session.js';

const UNITS = ['Stk.', 'g', 'kg', 'ml', 'dl', 'l', 'Pck.', 'Bund', 'Fl.'];
const PLACES = [{ id: 'p1', name: 'Kühlschrank', kind: 'pantry' }, { id: 'p2', name: 'Keller', kind: 'pantry' }];
const options = { same: similarName, merge: (entry, next) => mergedAmount(entry, next), keyOf: entryKey };
const accumulate = (session, ops, ids) => addOperations(session, ops, ids, options);
const changes = (rows) => rows.map((row) => [row.name, row.change, row.result?.amount ?? row.fields?.amount ?? null, row.result?.unit ?? row.fields?.unit ?? null]);

describe('match', () => {
    const items = [
        { id: 'a', shopping_list_id: 'p1', name: 'Butter', done: false },
        { id: 'b', shopping_list_id: 'p1', name: 'Karotten', done: false },
        { id: 'c', shopping_list_id: 'p1', name: 'Eier', done: false },
        { id: 'd', shopping_list_id: 'p1', name: 'Äpfel', done: true },
        { id: 'e', shopping_list_id: 'p1', name: 'Milch', done: false },
        { id: 'f', shopping_list_id: 'p2', name: 'Milch', done: false },
    ];

    it('folds case, accents, umlauts, singular/plural and synonyms', () => {
        expect(foldName('Rösti')).toBe(foldName('Roesti'));
        expect(similarName('Ei', 'Eier')).toBe(true);
        expect(similarName('Tomate', 'Tomaten')).toBe(true);
        expect(similarName('Apfel', 'Äpfel')).toBe(true);
        expect(similarName('Anke', 'Butter')).toBe(true);
        expect(similarName('Rüebli', 'Karotten')).toBe(true);
        expect(similarName('Härdöpfel', 'Kartoffeln')).toBe(true);
        expect(similarName('Milch', 'Mehl')).toBe(false);
        expect(similarName('Reis', 'Mais')).toBe(false);
    });

    it('takes the AI ref first, then local rules, and asks when several fit', () => {
        const refMap = new Map([['i1', items[1]]]);
        expect(matchItem({ name: 'Rüebli', ref: 'i1', refMap, items }).item.id).toBe('b');
        // An unknown ref is ignored, the name decides.
        expect(matchItem({ name: 'Anke', ref: 'i9', refMap, items }).item.id).toBe('a');
        expect(matchItem({ name: 'Ei', items }).item.id).toBe('c');
        expect(matchItem({ name: 'Apfel', items }).item.id).toBe('d');
        expect(matchItem({ name: 'Pasta', items }).item).toBeNull();
        const both = matchItem({ name: 'Milch', items });
        expect(both.item).toBeNull();
        expect(both.ambiguous.map((item) => item.id)).toEqual(['e', 'f']);
        expect(matchItem({ name: 'Milch', items, chosen: 'f' }).item.id).toBe('f');
    });

    it('gives short refs without ids and keeps the user’s own name of a synonym', () => {
        const { refs, refMap } = itemRefs(items.slice(0, 2));
        expect(refs).toEqual([{ ref: 'i1', name: 'Butter', amount: null, unit: null }, { ref: 'i2', name: 'Karotten', amount: null, unit: null }]);
        expect(refMap.get('i2').id).toBe('b');
        expect(canonicalName('Rüebli')).toBe('Karotten');
        expect(canonicalName('Rüebli', ['Rüebli'])).toBe('Rüebli');
        // Pasta is a synonym of Teigwaren since 2026-12-27 (Benjamin: «Pasta -> Teigwaren»); a name without a group stays.
        expect(canonicalName('Pasta')).toBe('Teigwaren');
        expect(canonicalName('Pasta', ['Pasta'])).toBe('Pasta');
        expect(canonicalName('Tahini')).toBe('Tahini');
    });
});

describe('convertAmount', () => {
    it('converts metric units and keeps piece-like units', () => {
        expect(convertAmount(0.5, 'kg', 'g')).toBe(500);
        expect(convertAmount(3, 'dl', 'l')).toBe(0.3);
        expect(convertAmount(2, null, 'Becher')).toBe(2);
        expect(convertAmount(2, null, null)).toBe(2);
        expect(convertAmount(2, 'Pck.', 'g')).toBeNull();
        expect(convertAmount(2, null, 'g')).toBeNull();
    });
});

describe('session operations', () => {
    it('adds up the same product, replaces sets, retracts corrections and forgets removed sentences', () => {
        let session = newVoiceSession({ owner: null, kind: 'pantry', scope: 'p1', target: 'p1', mode: 'add' });
        session = { ...session, sentences: [{ id: 's1', text: 'a' }, { id: 's2', text: 'b' }, { id: 's3', text: 'c' }] };
        session = accumulate(session, [{ op: 'add', name: 'Eier', amount: 2, unit: null, itemId: 'c' }], ['s1']);
        session = accumulate(session, [{ op: 'add', name: 'Ei', amount: 1, unit: null, itemId: null }, { op: 'add', name: 'Mehl', amount: 0.5, unit: 'kg' }], ['s2']);
        expect(session.entries.map(({ name, amount, from }) => [name, amount, from])).toEqual([['Eier', 3, ['s1', 's2']], ['Mehl', 0.5, ['s2']]]);
        session = accumulate(session, [{ op: 'retract', name: 'Mehl' }, { op: 'set', name: 'Mehl', amount: 1, unit: 'kg' }], ['s3']);
        expect(session.entries.map(({ name, op, amount }) => [name, op, amount])).toEqual([['Eier', 'add', 3], ['Mehl', 'set', 1]]);
        expect(uninterpreted(session)).toEqual([]);
        const restored = parseVoiceSession(JSON.stringify(session), null);
        expect(restored.entries).toEqual(session.entries);
        expect(removeSentence(session, 's3').entries.map(({ name }) => name)).toEqual(['Eier']);
        expect(uninterpreted(removeSentence(session, 's3'))).toEqual([]);
    });
});

describe('pantryRows', () => {
    const items = [
        { id: 'a', shopping_list_id: 'p1', name: 'Eier', amount: 6, unit: null, done: false },
        { id: 'b', shopping_list_id: 'p1', name: 'Milch', amount: 1, unit: 'l', done: false },
        { id: 'c', shopping_list_id: 'p1', name: 'Senf', amount: 1, unit: null, done: false },
        { id: 'd', shopping_list_id: 'p2', name: 'Kartoffeln', amount: 2, unit: 'kg', done: false },
        { id: 'e', shopping_list_id: 'p1', name: 'Rahm', amount: 2, unit: 'dl', done: true },
    ];
    const entries = (ops) => accumulate({ ...newVoiceSession(), sentences: [] }, ops, ['s1']).entries;

    it('proposes not mentioned items only in the Inventur with removal on, inside the scope and category', () => {
        const ops = entries([{ op: 'set', name: 'Eier', amount: 6 }, { op: 'set', name: 'Rahm', amount: 2, unit: 'dl' }]);
        const base = { entries: ops, items, places: PLACES, scope: 'p1', mode: 'inventory' };
        expect(pantryRows(base).missing).toEqual([]);
        const view = pantryRows({ ...base, removal: true });
        expect(changes(view.rows)).toEqual([['Eier', 'same', null, null], ['Rahm', 'reopen', 2, 'dl']]);
        expect(view.missing.map(({ name, selected }) => [name, selected])).toEqual([['Milch', true], ['Senf', true]]);
        const categoryOf = (name) => (name === 'Milch' ? 'dairy' : 'staples');
        expect(pantryRows({ ...base, removal: true, category: 'dairy', categoryOf }).missing.map(({ name }) => name)).toEqual(['Milch']);
        // Another mode: never.
        expect(pantryRows({ ...base, mode: 'add', removal: true }).missing).toEqual([]);
        const summary = pantrySummary(view.rows, view.missing);
        expect(summary).toMatchObject({ added: 0, changed: 1, removed: 2, missing: 2, total: 3 });
        // Without the confirmation the not mentioned ones are not written.
        expect(pantryWrites(view.rows, view.missing).updates.map(({ id }) => id)).toEqual(['e']);
        expect(pantryWrites(view.rows, view.missing, { confirmed: true }).updates.map(({ id, patch }) => [id, patch])).toEqual([
            ['e', { done: false, amount: 2 }], ['b', { done: true }], ['c', { done: true }],
        ]);
    });

    it('«Alle Orte» needs the place of new items; consume of something not there changes nothing', () => {
        const ops = entries([{ op: 'add', name: 'Pasta', amount: 2, unit: 'Pck.' }, { op: 'consume', name: 'Salz', amount: null, used_up: true }]);
        const view = pantryRows({ entries: ops, items, places: PLACES, scope: 'all', target: null, mode: 'add' });
        expect(view.rows[0]).toMatchObject({ change: 'new', needsPlace: true, placeId: null });
        expect(view.rows[1]).toMatchObject({ change: 'same', reason: 'absent', selected: false });
        expect(pantrySummary(view.rows).needsPlace).toBe(true);
        const placed = pantryRows({ entries: ops, items, places: PLACES, scope: 'all', target: 'p2', mode: 'add' });
        expect(pantryWrites(placed.rows).adds).toEqual([{ placeId: 'p2', fields: { name: 'Teigwaren', amount: 2, unit: 'Pck.' } }]);
    });

    it('asks which item when a name fits several places', () => {
        const two = [...items, { id: 'f', shopping_list_id: 'p2', name: 'Milch', amount: 2, unit: 'l', done: false }];
        const ops = entries([{ op: 'consume', name: 'Milch', amount: 0.5, unit: 'l' }]);
        const view = pantryRows({ entries: ops, items: two, places: PLACES, scope: 'all', target: 'p1', mode: 'use' });
        expect(view.rows[0]).toMatchObject({ change: 'choose', selected: false });
        expect(view.rows[0].options.map(({ id }) => id)).toEqual(['b', 'f']);
        const chosen = pantryRows({ entries: ops, items: two, places: PLACES, scope: 'all', target: 'p1', mode: 'use', choices: { [ops[0].key]: { item: 'f' } } });
        expect(changes(chosen.rows)).toEqual([['Milch', 'less', 1.5, 'l']]);
    });

    it('the local fallback turns parsed items into operations of the mode', () => {
        const parsed = parseItems('drei Eier, keine Milch mehr und ein paar Zwiebeln', UNITS);
        expect(localOperations(parsed, 'inventory').map(({ op, name, amount, used_up, note }) => [op, name, amount, used_up, note])).toEqual([
            ['set', 'Eier', 3, false, null], ['consume', 'Milch', null, true, null], ['set', 'Zwiebeln', null, false, 'ein paar'],
        ]);
        expect(localOperations(parseItems('zwei Eier', UNITS), 'use')[0]).toMatchObject({ op: 'consume', amount: 2, used_up: false });
        expect(localOperations(parseItems('Senf', UNITS), 'use')[0]).toMatchObject({ op: 'consume', used_up: true });
        expect(previewContext(entries([{ op: 'set', name: 'Eier', amount: 3, itemId: 'a' }]), (id) => (id === 'a' ? 'i1' : null)))
            .toEqual([{ ref: 'i1', name: 'Eier', op: 'set', amount: 3, unit: null }]);
    });
});

describe('voice fixtures (tests/Fixtures/voice, also VoiceInterpretTest and voice:eval)', () => {
    const dir = join(import.meta.dirname, '..', 'Fixtures', 'voice');
    const fixtures = readdirSync(dir).filter((file) => file.endsWith('.json')).map((file) => JSON.parse(readFileSync(join(dir, file), 'utf8')));

    it('has fixtures', () => expect(fixtures.length).toBeGreaterThanOrEqual(8));

    // The sheet's steps (voice-sheet-area.js interpretBatch): the model's ref as item, then `resolveOperations`
    // (reason, or the item the name means), accumulated, rows with the units checked.
    const read = (fixture, items, operations, session) => {
        const text = fixture.sentences.join(' ');
        const resolved = resolveOperations(operations.map((op) => ({ ...op, itemId: op.itemId ?? null })), { items, text });

        return pantryRows({ entries: accumulate(session, resolved, ['s1']).entries, items, places: PLACES, scope: 'p1', mode: fixture.mode, units: fixture.units ?? UNITS }).rows;
    };
    // `checks`: per row the match reason, the note, the unit status and the amounts added up.
    const checked = (rows, checks = []) => checks.map((check) => {
        const row = rows.find((each) => each.name === check.name);
        const got = { name: check.name };
        if ('match' in check) got.match = row?.match ?? null;
        if ('note' in check) got.note = row?.note ?? null;
        if ('unit_status' in check) got.unit_status = row?.unitStatus?.status ?? null;
        if ('parts' in check) got.parts = row?.parts?.map((part) => part.amount) ?? null;

        return got;
    });

    it('has at least 25 sentences for matching, notes, units and adding up (2026-12-27)', () => {
        expect(fixtures.filter((fixture) => fixture.checks).length).toBeGreaterThanOrEqual(25);
    });

    for (const fixture of fixtures) {
        const items = fixture.items.map((item) => ({ id: item.ref, shopping_list_id: 'p1', name: item.name, amount: item.amount, unit: item.unit, done: false }));
        const start = () => {
            let session = { ...newVoiceSession({ kind: 'pantry', scope: 'p1', target: 'p1', mode: fixture.mode }), sentences: [{ id: 's0', text: 'earlier' }, { id: 's1', text: fixture.sentences.join(' ') }] };
            if (fixture.earlier) session = accumulate(session, fixture.earlier.map((op) => ({ ...op, itemId: op.ref })), ['s0']);

            return session;
        };

        it(`${fixture.name}: the expected operations give the expected changes`, () => {
            const rows = read(fixture, items, fixture.expected.map((op) => ({ ...op, itemId: op.ref })), start());
            expect(changes(rows)).toEqual(fixture.changes);
            expect(checked(rows, fixture.checks)).toEqual(fixture.checks ?? []);
        });

        if (fixture.local_repair) {
            it(`${fixture.name}: the local reading after the transcript repair gives the same changes`, () => {
                const vocabulary = buildVocabulary({ items: fixture.items.map((item) => item.name), products: fixture.vocabulary ?? [] });
                const parsed = fixture.sentences.flatMap((sentence) => parseItems(repairText(sentence, vocabulary, { units: UNITS }).text, UNITS, { capitalize: true }));
                const session = accumulate(start(), localOperations(parsed, fixture.mode), ['s1']);
                const { rows } = pantryRows({ entries: session.entries, items, places: PLACES, scope: 'p1', mode: fixture.mode });
                expect(changes(rows)).toEqual(fixture.changes);
            });
        }

        if (fixture.local) {
            it(`${fixture.name}: the local reading (no AI) gives the same changes`, () => {
                const known = fixture.items.map((item) => item.name);
                const operations = fixture.sentences.flatMap((sentence) => localOperations(parseItems(sentence, fixture.units ?? UNITS, { capitalize: true }), fixture.mode, { known }));
                const rows = read(fixture, items, operations, start());
                expect(changes(rows)).toEqual(fixture.changes);
                expect(checked(rows, fixture.checks)).toEqual(fixture.checks ?? []);
            });
        }
    }
});
