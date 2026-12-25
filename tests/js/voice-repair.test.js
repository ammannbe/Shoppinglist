import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseItems } from '../../resources/js/item-phrase.js';
import { pantryRows } from '../../resources/js/voice/pantry-diff.js';
import { previewRows, voiceEntries } from '../../resources/js/voice/preview.js';
import {
    ACCEPT, aiCorrection, buildVocabulary, candidates, colognePhonetic, dialectFold, joinLoneUnits, knownWord, relatedNames, repairText, REVERT, similarity,
    SUGGEST_AT, SURE_AT, transcriptSegments, vocabularyNames,
} from '../../resources/js/voice/repair.js';
import { addOperations, newVoiceSession, parseVoiceSession, setRepair } from '../../resources/js/voice/session.js';

const UNITS = ['Stk.', 'g', 'kg', 'ml', 'dl', 'l', 'Pck.', 'Bund', 'Fl.'];
const root = join(import.meta.dirname, '..', '..');
const STANDARD = readFileSync(join(root, 'database', 'data', 'standard-products.csv'), 'utf8').split('\n').slice(1).map((line) => line.split(',')[0]).filter(Boolean);
const FIXTURES = JSON.parse(readFileSync(join(root, 'tests', 'Fixtures', 'voice-repair.json'), 'utf8'));
const vocabulary = buildVocabulary({ items: FIXTURES.items, products: STANDARD, places: ['Kühlschrank', 'Wocheneinkauf'] });
const names = (text) => parseItems(text, UNITS, { capitalize: true }).map((item) => item.name);

describe('the folding and the measures', () => {
    it('computes the Kölner Phonetik', () => {
        expect(colognePhonetic('Müller-Lüdenscheidt')).toBe('65752682');
        expect(colognePhonetic('Wikipedia')).toBe('3412');
        expect(colognePhonetic('Meel')).toBe(colognePhonetic('Mehl'));
    });

    it('folds umlauts and dialect spellings', () => {
        expect(['Mähl', 'Meel', 'Mehl'].map(dialectFold)).toEqual(['mel', 'mel', 'mel']);
        expect(dialectFold('Chäs')).toBe('kes');
        expect(dialectFold('Eierschpätzli')).toBe(dialectFold('Eierspätzli'));
        expect(dialectFold('Rüebli')).toBe(dialectFold('Rübli'));
    });

    it('finds close names and leaves unlike ones', () => {
        expect(similarity('Sanft', 'Senf')).toBeGreaterThanOrEqual(SURE_AT);
        expect(similarity('Quarg', 'Quark')).toBeGreaterThan(0.9);
        expect(similarity('Pasta', 'Rösti')).toBeLessThan(SUGGEST_AT);
        expect(similarity('Tahini', 'Thomy')).toBeLessThan(SUGGEST_AT);
        expect(candidates('Ketschup', vocabulary)[0].name).toBe('Ketchup');
    });

    it('knows numbers, units, function words, the vocabulary and compound heads', () => {
        for (const word of ['zwöi', 'Päckli', 'Tube', 'noch', 'kauft', 'Senf', 'Rüebli', 'Bergkäse', 'Kühlschrank']) expect(knownWord(word, vocabulary, UNITS)).toBe(true);
        for (const word of ['Sanft', 'Eispock', 'Bananä']) expect(knownWord(word, vocabulary, UNITS)).toBe(false);
    });
});

describe('repairText', () => {
    it('repairs Benjamin’s sentences (Voxtral Mini Transcribe 3, 2026-12-24)', () => {
        expect(repairText('Zwei Tube Mayonnaise', vocabulary, { units: UNITS }).corrections).toEqual([]);
        expect(names(repairText('Zwei Tube Mayonnaise', vocabulary, { units: UNITS }).text)).toEqual(['Mayonnaise']);

        const senf = repairText('Eier, Tube, Sanft.', vocabulary, { id: 's1', units: UNITS });
        expect(senf.text).toBe('Eier, 1 Tube Senf.');
        expect(senf.corrections).toEqual([expect.objectContaining({ id: 's1:sanft', heard: 'Sanft', meant: 'Senf', applied: 'Senf', review: false, source: 'local' })]);
        expect(senf.marks).toEqual([{ start: 12, end: 17, heard: 'Sanft', meant: 'Senf' }]);
        expect(parseItems(senf.text, UNITS)[1]).toMatchObject({ name: 'Senf', amount: 1, unit: 'Tube' });

        const spaetzle = repairText('Eispock Spätzle.', vocabulary, { units: UNITS });
        expect(spaetzle.text).toBe('Eierspätzle.');
        // Two words joined, not quite sure: the sheet asks.
        expect(spaetzle.corrections[0]).toMatchObject({ heard: 'Eispock Spätzle', meant: 'Eierspätzle', review: true });
    });

    it('always repairs plain spelling variants, also in compounds, but never the user’s own names', () => {
        expect(repairText('es halbs Kilo Mähl', vocabulary, { units: UNITS }).text).toBe('es halbs Kilo Mehl');
        expect(repairText('es Päckli Ruchmähl', vocabulary, { units: UNITS }).text).toBe('es Päckli Ruchmehl');
        expect(repairText('ein Becher Quarg', vocabulary, { units: UNITS }).corrections[0]).toMatchObject({ meant: 'Quark', review: false });
        const own = buildVocabulary({ items: ['Quarg'], products: STANDARD });
        expect(repairText('ein Becher Quarg', own, { units: UNITS }).corrections).toEqual([]);
    });

    it('keeps dialect words, verbs and unknown products as said', () => {
        for (const text of ['es Kilo Rüebli', 'zwöi Päckli Anke', 'drü Zwiebeli', 'vier Gipfeli', 'ich hole noch Bohnen', 'e Flasche Tahini', 'Gschwellti']) {
            expect(repairText(text, vocabulary, { units: UNITS }).corrections).toEqual([]);
        }
    });

    it('asks between close candidates', () => {
        const sals = repairText('Zucker und Sals', vocabulary, { units: UNITS }).corrections[0];
        expect(sals).toMatchObject({ heard: 'Sals', review: true });
        expect(sals.alternatives).toEqual(expect.arrayContaining(['Salz', 'Salsa']));
    });

    it('follows the user’s decisions', () => {
        const decided = (decision) => repairText('Eier, Tube, Sanft.', vocabulary, { id: 's1', units: UNITS, decisions: { 's1:sanft': decision } });
        expect(decided(REVERT).text).toBe('Eier, 1 Tube Sanft.');
        expect(decided(ACCEPT).corrections[0]).toMatchObject({ decision: ACCEPT, applied: 'Senf', review: false });
        expect(decided('Sauce').text).toBe('Eier, 1 Tube Sauce.');
    });

    it('joins a unit cut off by commas with its product', () => {
        expect(joinLoneUnits('Eier, Tube, Senf.')).toBe('Eier, 1 Tube Senf.');
        expect(joinLoneUnits('Eier, Milch, Senf')).toBe('Eier, Milch, Senf');
        expect(joinLoneUnits('1,5 kg Mehl')).toBe('1,5 kg Mehl');
    });

    it('splits a sentence for the «Erkannt» list', () => {
        const { marks } = repairText('Eier, Tube, Sanft.', vocabulary, { units: UNITS });
        expect(transcriptSegments('Eier, Tube, Sanft.', marks)).toEqual([
            { text: 'Eier, Tube, ', mark: null }, { text: 'Sanft', mark: marks[0] }, { text: '.', mark: null },
        ]);
    });
});

describe('the fixtures (tests/Fixtures/voice-repair.json)', () => {
    const accuracy = (read) => FIXTURES.sentences.filter((sentence) => JSON.stringify(read(sentence)) === JSON.stringify(sentence.expected)).length;
    const before = accuracy((sentence) => names(sentence.heard));
    const after = accuracy((sentence) => names(repairText(sentence.heard, vocabulary, { units: UNITS }).text));
    // Asked with the right name among the candidates counts as right after one tap.
    const asked = FIXTURES.sentences.filter((sentence) => {
        const repaired = repairText(sentence.heard, vocabulary, { units: UNITS });
        const right = JSON.stringify(names(repaired.text)) === JSON.stringify(sentence.expected);

        return right || repaired.corrections.some((correction) => correction.review && correction.alternatives.some((name) => sentence.expected.includes(name)));
    }).length;

    it('has many dialect and recognition errors', () => expect(FIXTURES.sentences.length).toBeGreaterThanOrEqual(40));
    it('gets most of them right after the repair (before: the parser alone)', () => {
        expect(before).toBeLessThanOrEqual(20);
        expect(after).toBeGreaterThanOrEqual(39);
        expect(asked).toBe(FIXTURES.sentences.length);
    });
});

describe('the preview with corrections', () => {
    const items = [{ id: 'senf', shopping_list_id: 'L', name: 'Senf', amount: 1, unit: 'Tube', done: false }];
    const sentences = [{ id: 's1', text: 'Eier, Tube, Sanft.' }, { id: 's2', text: 'Eispock Spätzle.' }];

    it('shows the chip, unticks unsure rows and follows accept and revert', () => {
        const rows = (decisions = {}, choices = {}) => previewRows({
            entries: voiceEntries({ sentences, units: UNITS, vocabulary, decisions }).entries, items, listId: 'L', choices,
        });
        const [eier, senf, spaetzle] = rows();
        expect(eier).toMatchObject({ name: 'Eier', correction: null, selected: true });
        expect(senf).toMatchObject({ name: 'Senf', change: 'more', correction: { heard: 'Sanft', meant: 'Senf' }, review: false, selected: true });
        expect(spaetzle).toMatchObject({ name: 'Eierspätzle', change: 'new', review: true, selected: false });

        const reverted = rows({ 's1:sanft': REVERT });
        expect(reverted[1]).toMatchObject({ name: 'Sanft', change: 'new', correction: { decision: REVERT, applied: 'Sanft' }, review: false });
        const accepted = rows({ 's2:eispock spatzle': ACCEPT });
        expect(accepted[2]).toMatchObject({ name: 'Eierspätzle', review: false, selected: true });
    });

    it('the Vorrat: a reverted correction is matched again by the heard word', () => {
        const places = [{ id: 'p1', name: 'Kühlschrank', kind: 'pantry' }];
        const stock = [{ id: 'senf', shopping_list_id: 'p1', name: 'Senf', amount: 1, unit: null, done: false }];
        let session = newVoiceSession({ kind: 'pantry', scope: 'p1', target: 'p1' });
        const correction = aiCorrection({ heard: 'Sanft', meant: 'Senf', confidence: 0.9 }, 's1', []);
        session = addOperations(session, [{ op: 'add', name: 'Senf', amount: 1, unit: null, itemId: 'senf', correction }], ['s1'], { keyOf: (name, id) => id ?? name });
        const rows = (repairs) => pantryRows({ entries: session.entries, items: stock, places, scope: 'p1', repairs }).rows;
        expect(rows({})[0]).toMatchObject({ name: 'Senf', change: 'more', correction: { heard: 'Sanft', source: 'ai' }, selected: true });
        expect(rows({ 's1:sanft': REVERT })[0]).toMatchObject({ name: 'Sanft', change: 'new', item: null });
        // An uncertain name of the AI is «bitte prüfen» and unticked.
        const unsure = addOperations(newVoiceSession({ kind: 'pantry', scope: 'p1', target: 'p1' }), [{ op: 'add', name: 'Tahini', amount: 1, uncertain: true }], ['s1']);
        expect(pantryRows({ entries: unsure.entries, items: stock, places, scope: 'p1' }).rows[0]).toMatchObject({ review: true, selected: false });
    });

    it('keeps decisions and corrections in the stored session', () => {
        let session = newVoiceSession({ owner: 'anna@example.com', kind: 'pantry', target: 'p1' });
        session = addOperations(session, [{ op: 'add', name: 'Senf', amount: 1, correction: aiCorrection({ heard: 'Sanft', meant: 'Senf', confidence: 2 }, 's1') }], ['s1']);
        session = setRepair(session, 's1:sanft', REVERT);
        const stored = parseVoiceSession(JSON.stringify(session), 'anna@example.com');
        expect(stored.repairs).toEqual({ 's1:sanft': REVERT });
        expect(stored.entries[0].correction).toEqual({ id: 's1:sanft', heard: 'Sanft', meant: 'Senf', alternatives: [], confidence: 1, source: 'ai' });
        expect(setRepair(stored, 's1:sanft', null).repairs).toEqual({});
    });
});

describe('the names sent along', () => {
    it('guesses first, then products related to the words said', () => {
        expect(relatedNames(['Eier, Tube, Sanft'], ['Senf', 'Milch', 'Salz', 'Eier'])).toEqual(['Senf', 'Salz', 'Eier']);
        expect(vocabularyNames({ guesses: ['Senf', 'Senf'], products: ['Salz'], limit: 3 })).toEqual(['Senf', 'Butter', 'Karotten']);
    });

    it('takes the local candidates as alternatives of the AI’s correction', () => {
        const guesses = [{ heard: 'Sals', meant: 'Salsa', alternatives: ['Salsa', 'Salz'] }];
        expect(aiCorrection({ heard: 'Sals', meant: 'Salz', confidence: 0.7 }, 's3', guesses)).toMatchObject({ id: 's3:sals', alternatives: ['Salz', 'Salsa'] });
        expect(aiCorrection({ heard: 'Eispock', meant: 'Eierspätzle', confidence: 0.6 }, 's3', guesses).alternatives).toEqual([]);
    });
});
