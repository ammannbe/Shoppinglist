import { describe, expect, it } from 'vitest';
import { mergedAmount } from '../../resources/js/helpers.js';
import { addsUp, parseItems } from '../../resources/js/item-phrase.js';
import { splitDescriptors, unitStatus } from '../../resources/js/voice/classify.js';
import { matchItem, matchReason, nameRelation, relatedName, similarName } from '../../resources/js/voice/match.js';
import {
    CREATE_UNIT, entryKey, localOperations, modeOperations, pantryRows, pantryWrites, resolveOperations, unitChoiceKey, unitsToCreate,
} from '../../resources/js/voice/pantry-diff.js';
import { addOperations, newVoiceSession, parseVoiceSession, setUnitChoice } from '../../resources/js/voice/session.js';

// Voice inventory intelligence (Benjamin 2026-12-27): synonyms and general names against the existing items, what is
// a Notiz, known/new units, mentions of one product that add up («2 Packungen Pasta … noch eine Packung Teigwaren»).

const UNITS = ['Stk.', 'g', 'kg', 'ml', 'dl', 'l', 'Pck.', 'Bund', 'Fl.'];
const PLACES = [{ id: 'p1', name: 'Vorratsschrank', kind: 'pantry' }];
const options = { same: similarName, merge: (entry, next) => mergedAmount(entry, next), keyOf: entryKey };
const empty = () => ({ ...newVoiceSession({ kind: 'pantry', scope: 'p1', target: 'p1', mode: 'inventory' }), sentences: [{ id: 's1', text: 'x' }, { id: 's2', text: 'y' }] });

describe('synonyms and general names', () => {
    it('relates Pasta/Nudeln to Teigwaren (synonyms) and Spaghetti/Penne to it (general name)', () => {
        expect(similarName('Pasta', 'Teigwaren')).toBe(true);
        expect(similarName('Nudeln', 'Teigwaren')).toBe(true);
        expect(similarName('Spaghetti', 'Teigwaren')).toBe(false);
        expect(relatedName('Spaghetti', 'Teigwaren')).toBe(true);
        expect(relatedName('Teigwaren', 'Penne')).toBe(true);
        expect(relatedName('Pasta', 'Fusilli')).toBe(true);
        expect(relatedName('Reis', 'Teigwaren')).toBe(false);
        expect(nameRelation('Zwiebele', 'Zwiebeln')).toBe('exact');
        expect(nameRelation('Anke', 'Butter')).toBe('synonym');
        expect(nameRelation('Gruyère', 'Käse')).toBe('related');
        expect(nameRelation('Milch', 'Mehl')).toBeNull();
    });

    it('matches a general name only when nothing closer exists, and says why', () => {
        const items = [{ id: 't', name: 'Teigwaren', done: false }, { id: 's', name: 'Spaghetti', done: false }, { id: 'b', name: 'Butter', done: false }];
        expect(matchItem({ name: 'Spaghetti', items })).toEqual({ item: items[1], reason: 'exact' });
        expect(matchItem({ name: 'Pasta', items })).toEqual({ item: items[0], reason: 'synonym' });
        // Penne is a kind of Teigwaren, not of Spaghetti.
        expect(matchItem({ name: 'Penne', items })).toEqual({ item: items[0], reason: 'related' });
        // Two items of the general name: the row asks.
        const two = [items[0], { id: 'n', name: 'Nudeln', done: false }];
        expect(matchItem({ name: 'Penne', items: two })).toMatchObject({ item: null, ambiguous: two });
        expect(matchItem({ name: 'Anke', items })).toEqual({ item: items[2], reason: 'synonym' });
        // The model's ref: the reason from the sentence.
        expect(matchReason('Teigwaren', 'Zwei Packungen Nudeln')).toBe('synonym');
        expect(matchReason('Teigwaren', 'zwei Packungen Spaghetti')).toBe('related');
        expect(matchReason('Teigwaren', 'zwei Packungen Teigwaren')).toBe('exact');
        expect(matchReason('Basler Läckerli', 'eine Dose Basler Läckerli')).toBe('exact');
        expect(matchReason('Butter', 'das gelbe Zeug zum Brot')).toBe('model');
    });
});

describe('what goes into the Notiz', () => {
    it('takes descriptors out of the name', () => {
        expect(splitDescriptors('Bio Eier')).toEqual({ name: 'Eier', note: 'Bio' });
        expect(splitDescriptors('Bio-Milch')).toEqual({ name: 'Milch', note: 'Bio' });
        expect(splitDescriptors('Joghurt ohne Zucker')).toEqual({ name: 'Joghurt', note: 'ohne Zucker' });
        expect(splitDescriptors('Äpfel aus dem Tessin')).toEqual({ name: 'Äpfel', note: 'aus dem Tessin' });
        expect(splitDescriptors('Hackfleisch vom Metzger')).toEqual({ name: 'Hackfleisch', note: 'vom Metzger' });
        expect(splitDescriptors('Erbsen im Tiefkühler')).toEqual({ name: 'Erbsen', note: 'im Tiefkühler' });
        expect(splitDescriptors('Milch laktosefrei')).toEqual({ name: 'Milch', note: 'laktosefrei' });
        expect(splitDescriptors('frische Bio Eier aus dem Tessin', { note: 'ein paar' })).toEqual({ name: 'Eier', note: 'ein paar, frische Bio, aus dem Tessin' });
    });

    it('keeps known names, single words and names without descriptors', () => {
        expect(splitDescriptors('Bio Eier', { known: ['Bio Eier'] })).toEqual({ name: 'Bio Eier', note: null });
        expect(splitDescriptors('Bio')).toEqual({ name: 'Bio', note: null });
        expect(splitDescriptors('Crème fraîche')).toEqual({ name: 'Crème fraîche', note: null });
        expect(splitDescriptors('Ohne', { note: 'x' })).toEqual({ name: 'Ohne', note: 'x' });
    });
});

describe('units', () => {
    it('knows the app\'s and the user\'s units and spoken forms; asks about new ones', () => {
        expect(unitStatus('Packungen', UNITS)).toEqual({ status: 'known', unit: 'Pck.' });
        expect(unitStatus('kilo', UNITS)).toEqual({ status: 'known', unit: 'kg' });
        expect(unitStatus('pck', UNITS)).toEqual({ status: 'known', unit: 'Pck.' });
        expect(unitStatus('Becher', UNITS)).toEqual({ status: 'new', unit: 'Becher', suggestion: null });
        expect(unitStatus('Gläser', UNITS)).toMatchObject({ status: 'new', unit: 'Glas' });
        // A spoken form of a group the user has under another name: that one is suggested.
        expect(unitStatus('Säckli', [...UNITS, 'Beutel'])).toEqual({ status: 'known', unit: 'Beutel' });
        expect(unitStatus('Bundd', UNITS)).toEqual({ status: 'new', unit: 'Bundd', suggestion: 'Bund' });
        expect(unitStatus(null, UNITS)).toBeNull();
    });

    it('never creates a unit silently: unticked until mapped or confirmed, then created before the writes', () => {
        const items = [{ id: 'j', shopping_list_id: 'p1', name: 'Joghurt', amount: 3, unit: null, done: false }];
        const session = addOperations(empty(), resolveOperations([{ op: 'set', name: 'Joghurt', amount: 2, unit: 'Becher' }], { items }), ['s1'], options);
        const rows = (unitChoices = {}) => pantryRows({ entries: session.entries, items, places: PLACES, scope: 'p1', mode: 'inventory', units: UNITS, unitChoices }).rows;
        expect(rows()[0]).toMatchObject({ unitStatus: { status: 'new', unit: 'Becher' }, review: true, selected: false });
        expect(unitsToCreate(rows())).toEqual([]);
        const create = rows({ [unitChoiceKey('Becher')]: CREATE_UNIT })[0];
        expect(create).toMatchObject({ review: false, selected: true, patch: { amount: 2, unit: 'Becher' } });
        expect(unitsToCreate([create])).toEqual(['Becher']);
        const mapped = rows({ becher: 'Stk.' })[0];
        expect(mapped).toMatchObject({ unit: 'Stk.', unitStatus: { decision: 'Stk.' }, patch: { amount: 2, unit: 'Stk.' } });
        expect(unitsToCreate([mapped])).toEqual([]);
        // The decision is kept with the session.
        const kept = parseVoiceSession(JSON.stringify(setUnitChoice({ ...newVoiceSession({ owner: 'a@b.ch' }) }, 'becher', CREATE_UNIT)), 'a@b.ch');
        expect(kept.units).toEqual({ becher: CREATE_UNIT });
        expect(setUnitChoice(kept, 'becher', null).units).toEqual({});
    });
});

describe('mentions of one product add up', () => {
    const items = [{ id: 't', shopping_list_id: 'p1', name: 'Teigwaren', amount: 1, unit: 'Pck.', done: false }];
    const rowsOf = (session) => pantryRows({ entries: session.entries, items, places: PLACES, scope: 'p1', mode: 'inventory', units: UNITS }).rows;

    it('marks «noch …», «… dazu» and corrections when parsing', () => {
        expect(addsUp('noch eine Packung Teigwaren')).toBe(true);
        expect(addsUp('und noch zwei Eier')).toBe(true);
        expect(addsUp('eine Packung Spaghetti dazu')).toBe(true);
        expect(addsUp('wir haben noch zwei Joghurt')).toBe(false);
        const parsed = parseItems('2 Packungen Pasta, noch eine Packung Teigwaren, nein, drei Packungen Reis', UNITS);
        expect(parsed.map(({ name, amount, more, fix }) => [name, amount, more ?? false, fix ?? false]))
            .toEqual([['Pasta', 2, false, false], ['Teigwaren', 1, true, false], ['Reis', 3, false, true]]);
    });

    it('sums synonyms from the local reading and from the model, shows the parts, and can be split again', () => {
        const local = localOperations(parseItems('2 Packungen Pasta, 2 Zwiebeln, noch eine Packung Teigwaren', UNITS), 'inventory');
        const fromLocal = addOperations(empty(), resolveOperations(local, { items }), ['s1'], options);
        const model = [
            { op: 'set', name: 'Teigwaren', amount: 2, unit: 'Pck.', itemId: 't' },
            { op: 'set', name: 'Teigwaren', amount: 1, unit: 'Pck.', itemId: 't', more: true },
        ];
        const fromModel = addOperations(empty(), resolveOperations(model, { items, text: '2 Packungen Pasta, noch eine Packung Teigwaren' }), ['s1'], options);
        for (const session of [fromLocal, fromModel]) {
            const row = rowsOf(session).find((each) => each.name === 'Teigwaren');
            expect(row).toMatchObject({ change: 'set', amount: 3, unit: 'Pck.', parts: [{ amount: 2, unit: 'Pck.' }, { amount: 1, unit: 'Pck.' }] });
        }
        expect(rowsOf(fromLocal)[0].match).toBe('synonym');
        expect(rowsOf(fromModel)[0].match).toBe('exact');
    });

    it('adds a later «noch …» to an earlier sentence, replaces a later plain statement and a correction', () => {
        const first = addOperations(empty(), [{ op: 'set', name: 'Teigwaren', amount: 2, unit: 'Pck.', itemId: 't' }], ['s1'], options);
        expect(addOperations(first, [{ op: 'set', name: 'Pasta', amount: 1, unit: 'Pck.', itemId: 't', more: true }], ['s2'], options).entries[0]).toMatchObject({ amount: 3 });
        expect(addOperations(first, [{ op: 'add', name: 'Teigwaren', amount: 1, unit: 'Pck.', itemId: 't' }], ['s2'], options).entries[0]).toMatchObject({ op: 'set', amount: 3 });
        expect(addOperations(first, [{ op: 'set', name: 'Teigwaren', amount: 4, unit: 'Pck.', itemId: 't' }], ['s2'], options).entries[0]).toMatchObject({ amount: 4 });
        expect(addOperations(first, [{ op: 'set', name: 'Teigwaren', amount: 5, unit: 'Pck.', itemId: 't', fix: true }], ['s1'], options).entries[0]).toMatchObject({ amount: 5 });
        expect(addOperations(first, [{ op: 'set', name: 'Teigwaren', amount: 5, unit: 'Pck.', itemId: 't', fix: true }], ['s1'], options).entries[0].parts).toBeUndefined();
    });

    it('keeps amounts in units that do not convert apart (the second one a new item), converts the others', () => {
        const session = addOperations(empty(), [
            { op: 'set', name: 'Teigwaren', amount: 2, unit: 'Pck.', itemId: 't' },
            { op: 'set', name: 'Teigwaren', amount: 500, unit: 'g', itemId: 't', more: true },
        ], ['s1'], options);
        const rows = rowsOf(session);
        expect(rows.map(({ name, change, amount, unit }) => [name, change, amount, unit])).toEqual([['Teigwaren', 'set', 2, 'Pck.'], ['Teigwaren', 'new', 500, 'g']]);
        expect(pantryWrites(rows).adds).toEqual([{ placeId: 'p1', fields: { name: 'Teigwaren', amount: 500, unit: 'g' } }]);
        const grams = addOperations(empty(), [
            { op: 'set', name: 'Mehl', amount: 500, unit: 'g' },
            { op: 'set', name: 'Mehl', amount: 1, unit: 'kg', more: true },
        ], ['s1'], options);
        expect(grams.entries).toHaveLength(1);
        expect(grams.entries[0]).toMatchObject({ amount: 1500, unit: 'g', parts: [{ amount: 500, unit: 'g' }, { amount: 1, unit: 'kg' }] });
    });
});

describe('the model\'s operations against the mode (real run 2026-12-27: «add» in the mode Inventur)', () => {
    const items = [{ id: 't', shopping_list_id: 'p1', name: 'Teigwaren', amount: 1, unit: 'Pck.', done: false }, { id: 'm', shopping_list_id: 'p1', name: 'Milch', amount: 2, unit: 'l', done: false }];

    it('reads an «add» in the mode Inventur as a further mention that sets the summed stock', () => {
        const model = [
            { op: 'add', ref: 'i1', name: 'Teigwaren', amount: 2, unit: 'Pck.', itemId: 't' },
            { op: 'add', ref: 'i1', name: 'Pasta', amount: 1, unit: 'Pck.', itemId: 't' },
        ];
        const ops = modeOperations(model, 'inventory');
        expect(ops.map((op) => [op.op, op.more])).toEqual([['set', true], ['set', true]]);
        const session = addOperations(empty(), resolveOperations(ops, { items }), ['s1'], options);
        expect(session.entries).toHaveLength(1);
        expect(session.entries[0]).toMatchObject({ op: 'set', itemId: 't', amount: 3, unit: 'Pck.' });
        const { rows } = pantryRows({ entries: session.entries, items, places: PLACES, scope: 'p1', mode: 'inventory', units: UNITS });
        expect(rows[0]).toMatchObject({ change: 'set' });
        expect(rows[0].result).toMatchObject({ amount: 3, unit: 'Pck.' });
    });

    it('keeps «add» outside the mode Inventur and drops the amount of a used up item', () => {
        expect(modeOperations([{ op: 'add', name: 'Eier', amount: 6, unit: null }], 'add')[0]).toMatchObject({ op: 'add' });
        expect(modeOperations([{ op: 'add', name: 'Eier', amount: 6, unit: null }], 'use')[0]).toMatchObject({ op: 'add' });
        expect(modeOperations([{ op: 'set', name: 'Äpfel', amount: 1, unit: 'kg' }], 'add')[0]).toMatchObject({ op: 'add', amount: 1 });
        expect(modeOperations([{ op: 'consume', name: 'Milch', amount: 2, unit: 'l', used_up: true }], 'use')[0]).toMatchObject({ op: 'consume', amount: null, unit: null, used_up: true });
        expect(modeOperations([{ op: 'consume', name: 'Eier', amount: 2, unit: null, used_up: false }], 'use')[0]).toMatchObject({ amount: 2 });
        expect(modeOperations(undefined, 'inventory')).toEqual([]);
    });
});
