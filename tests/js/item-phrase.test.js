import { describe, expect, it } from 'vitest';
import { parseItemInput } from '../../resources/js/helpers.js';
import {
    itemFields, numberWord, parseItemPhrase, parseItems, splitItems, splitPhraseInput, unitWord,
} from '../../resources/js/item-phrase.js';

// The units of a new account (app.js DEFAULT_UNITS).
const UNITS = ['Stk.', 'g', 'kg', 'ml', 'dl', 'l', 'Pck.', 'Bund', 'Fl.'];
const item = (name, amount = null, unit = null, note = null) => ({ name, amount, unit, note, none: false });

describe('numberWord', () => {
    it('reads German number words and compounds', () => {
        expect(numberWord('drei')).toBe(3);
        expect(numberWord('Zwölf')).toBe(12);
        expect(numberWord('einundzwanzig')).toBe(21);
        expect(numberWord('neunundneunzig')).toBe(99);
        expect(numberWord('hundert')).toBe(100);
        expect(numberWord('hundertfünfzig')).toBe(150);
        expect(numberWord('zweihundertfünfzig')).toBe(250);
        expect(numberWord('dreissig')).toBe(30);
        expect(numberWord('dreißig')).toBe(30);
        expect(numberWord('tausend')).toBe(1000);
        expect(numberWord('anderthalb')).toBe(1.5);
        expect(numberWord('eineinhalb')).toBe(1.5);
        expect(numberWord('zweieinhalb')).toBe(2.5);
        expect(numberWord('dreiviertel')).toBe(0.75);
    });

    it('reads Swiss German forms', () => {
        expect(numberWord('zwöi')).toBe(2);
        expect(numberWord('drü')).toBe(3);
        expect(numberWord('föif')).toBe(5);
        expect(numberWord('sächs')).toBe(6);
        expect(numberWord('zäh')).toBe(10);
        expect(numberWord('zwänzg')).toBe(20);
    });

    it('is null for other words', () => {
        expect(numberWord('Eier')).toBeNull();
        expect(numberWord('Halbrahm')).toBeNull();
        expect(numberWord('')).toBeNull();
        expect(numberWord('ein')).toBeNull();
    });
});

describe('unitWord', () => {
    it('maps unit words to the unit the user has', () => {
        expect(unitWord('Packungen', UNITS)).toBe('Pck.');
        expect(unitWord('Packung', UNITS)).toBe('Pck.');
        expect(unitWord('Stück', UNITS)).toBe('Stk.');
        expect(unitWord('Liter', UNITS)).toBe('l');
        expect(unitWord('Kilo', UNITS)).toBe('kg');
        expect(unitWord('Gramm', UNITS)).toBe('g');
        expect(unitWord('Flaschen', UNITS)).toBe('Fl.');
        expect(unitWord('Deziliter', UNITS)).toBe('dl');
        expect(unitWord('KG', UNITS)).toBe('kg');
        expect(unitWord('stk', UNITS)).toBe('Stk.');
    });

    it('falls back to a short canonical unit and prefers own units', () => {
        expect(unitWord('Dosen', UNITS)).toBe('Dose');
        expect(unitWord('Gläser', UNITS)).toBe('Glas');
        expect(unitWord('Säckli', UNITS)).toBe('Beutel');
        expect(unitWord('Säckli', [...UNITS, 'Säckli'])).toBe('Säckli');
        expect(unitWord('Packung', ['Packung'])).toBe('Packung');
        expect(unitWord('Dose', ['Dosen'])).toBe('Dosen');
        expect(unitWord('Tuben', UNITS)).toBe('Tube');
        expect(unitWord('Körbli', UNITS)).toBe('Körbli');
        expect(unitWord('Eier', UNITS)).toBeNull();
    });
});

describe('parseItemPhrase', () => {
    it('reads number words with and without units', () => {
        expect(parseItemPhrase('drei Eier', UNITS)).toEqual(item('Eier', 3));
        expect(parseItemPhrase('Drei Eier.', UNITS)).toEqual(item('Eier', 3));
        expect(parseItemPhrase('zwei Packungen Pasta', UNITS)).toEqual(item('Pasta', 2, 'Pck.'));
        expect(parseItemPhrase('eine Dose Tomaten', UNITS)).toEqual(item('Tomaten', 1, 'Dose'));
        expect(parseItemPhrase('ein Bund Petersilie', UNITS)).toEqual(item('Petersilie', 1, 'Bund'));
        expect(parseItemPhrase('zwölf Stück Eier', UNITS)).toEqual(item('Eier', 12, 'Stk.'));
        expect(parseItemPhrase('eine Gurke', UNITS)).toEqual(item('Gurke', 1));
        expect(parseItemPhrase('hundertfünfzig Gramm Butter', UNITS)).toEqual(item('Butter', 150, 'g'));
        expect(parseItemPhrase('zwei Flaschen Rotwein', UNITS)).toEqual(item('Rotwein', 2, 'Fl.'));
    });

    it('reads halves, quarters, decimals and dozens', () => {
        expect(parseItemPhrase('ein halbes Kilo Mehl', UNITS)).toEqual(item('Mehl', 0.5, 'kg'));
        expect(parseItemPhrase('anderthalb Liter Milch', UNITS)).toEqual(item('Milch', 1.5, 'l'));
        expect(parseItemPhrase('eineinhalb Liter Milch', UNITS)).toEqual(item('Milch', 1.5, 'l'));
        expect(parseItemPhrase('zweieinhalb Kilo Kartoffeln', UNITS)).toEqual(item('Kartoffeln', 2.5, 'kg'));
        expect(parseItemPhrase('zwei einhalb Kilo Kartoffeln', UNITS)).toEqual(item('Kartoffeln', 2.5, 'kg'));
        expect(parseItemPhrase('ein Viertel Liter Rahm', UNITS)).toEqual(item('Rahm', 0.25, 'l'));
        expect(parseItemPhrase('drei Viertel Liter Milch', UNITS)).toEqual(item('Milch', 0.75, 'l'));
        expect(parseItemPhrase('zwei Komma fünf Liter Wasser', UNITS)).toEqual(item('Wasser', 2.5, 'l'));
        expect(parseItemPhrase('zwei Dutzend Eier', UNITS)).toEqual(item('Eier', 24));
        expect(parseItemPhrase('ein Dutzend Eier', UNITS)).toEqual(item('Eier', 12));
        expect(parseItemPhrase('ein halbes Dutzend Eier', UNITS)).toEqual(item('Eier', 6));
        expect(parseItemPhrase('ein Pfund Hackfleisch', UNITS)).toEqual(item('Hackfleisch', 500, 'g'));
        expect(parseItemPhrase('ein halbes Pfund Butter', UNITS)).toEqual(item('Butter', 250, 'g'));
        expect(parseItemPhrase('halbes Brot', UNITS)).toEqual(item('Brot', 0.5));
    });

    it('reads fractions and attached units in digits', () => {
        expect(parseItemPhrase('1/2 kg Butter', UNITS)).toEqual(item('Butter', 0.5, 'kg'));
        expect(parseItemPhrase('½ l Milch', UNITS)).toEqual(item('Milch', 0.5, 'l'));
        expect(parseItemPhrase('1 1/2 kg Äpfel', UNITS)).toEqual(item('Äpfel', 1.5, 'kg'));
        expect(parseItemPhrase('500g Mehl', UNITS)).toEqual(item('Mehl', 500, 'g'));
        expect(parseItemPhrase('500 Gramm Mehl', UNITS)).toEqual(item('Mehl', 500, 'g'));
        expect(parseItemPhrase('2 Liter Milch', UNITS)).toEqual(item('Milch', 2, 'l'));
        expect(parseItemPhrase('2x Milch', UNITS)).toEqual(item('Milch', 2));
        expect(parseItemPhrase('2 x Milch', UNITS)).toEqual(item('Milch', 2));
        expect(parseItemPhrase('zweimal Milch', UNITS)).toEqual(item('Milch', 2));
    });

    it('reads Swiss German phrases', () => {
        expect(parseItemPhrase('es halbs Kilo Mähl', UNITS)).toEqual(item('Mähl', 0.5, 'kg'));
        expect(parseItemPhrase('zwöi Liter Milch', UNITS)).toEqual(item('Milch', 2, 'l'));
        expect(parseItemPhrase('drü Eier', UNITS)).toEqual(item('Eier', 3));
        expect(parseItemPhrase('e Packig Spaghetti', UNITS)).toEqual(item('Spaghetti', 1, 'Pck.'));
        expect(parseItemPhrase('föif Rüebli', UNITS)).toEqual(item('Rüebli', 5));
        expect(parseItemPhrase('es Päckli Anke', UNITS)).toEqual(item('Anke', 1, 'Pck.'));
        expect(parseItemPhrase('mir händ no drü Eier', UNITS)).toEqual(item('Eier', 3));
        expect(parseItemPhrase('Zwei Tube Mayonnaise', UNITS)).toEqual(item('Mayonnaise', 2, 'Tube'));
        expect(parseItemPhrase('zwei Gipfeli gegessen', UNITS)).toEqual(item('Gipfeli', 2));
        expect(parseItemPhrase('es Kilo Rüebli kauft', UNITS)).toEqual(item('Rüebli', 1, 'kg'));
    });

    it('puts vague amounts into the note', () => {
        expect(parseItemPhrase('ein paar Eier', UNITS)).toEqual(item('Eier', null, null, 'ein paar'));
        expect(parseItemPhrase('es paar Rüebli', UNITS)).toEqual(item('Rüebli', null, null, 'es paar'));
        expect(parseItemPhrase('etwas Petersilie', UNITS)).toEqual(item('Petersilie', null, null, 'etwas'));
        expect(parseItemPhrase('es bitzeli Rahm', UNITS)).toEqual(item('Rahm', null, null, 'es bitzeli'));
        expect(parseItemPhrase('eine Handvoll Nüsse', UNITS)).toEqual(item('Nüsse', null, null, 'eine Handvoll'));
        expect(parseItemPhrase('ein paar Dosen Tomaten', UNITS)).toEqual(item('Tomaten', null, null, 'ein paar Dosen'));
    });

    it('drops filler words and marks «keine»', () => {
        expect(parseItemPhrase('noch zwei Packungen Pasta', UNITS)).toEqual(item('Pasta', 2, 'Pck.'));
        expect(parseItemPhrase('und Milch', UNITS)).toEqual(item('Milch'));
        expect(parseItemPhrase('wir haben noch drei Eier', UNITS)).toEqual(item('Eier', 3));
        expect(parseItemPhrase('Milch bitte', UNITS)).toEqual(item('Milch'));
        expect(parseItemPhrase('keine Milch mehr', UNITS)).toEqual({ ...item('Milch'), none: true });
        expect(parseItemPhrase('kei Anke meh', UNITS)).toMatchObject({ name: 'Anke meh', none: true });
    });

    it('keeps names that only look like amounts', () => {
        expect(parseItemPhrase('Halbrahm', UNITS)).toEqual(item('Halbrahm'));
        expect(parseItemPhrase('drei', UNITS)).toEqual(item('drei'));
        expect(parseItemPhrase('Liter', UNITS)).toEqual(item('Liter'));
        expect(parseItemPhrase('zwei Liter', UNITS)).toEqual(item('Liter', 2));
        expect(parseItemPhrase('', UNITS)).toEqual(item(''));
    });

    it('capitalizes transcripts on request', () => {
        expect(parseItemPhrase('drei eier', UNITS, { capitalize: true })).toEqual(item('Eier', 3));
        expect(parseItemPhrase('drei eier', UNITS)).toEqual(item('eier', 3));
    });

    it('reads typed entries like parseItemInput did', () => {
        for (const text of ['2 l Milch', '1,5 KG  Kartoffeln', '3 grosse Äpfel', 'Brot', '2 l', '500 g Mehl', '3 Eier', '2 Bund Petersilie', '1 Stk. Gurke', '10 Eier', '0,5 kg Rüebli', 'Milch']) {
            expect(itemFields(parseItemPhrase(text, UNITS)), text).toEqual({ ...parseItemInput(text, UNITS), note: null });
        }
    });
});

describe('splitItems', () => {
    it('splits enumerations', () => {
        expect(splitItems('Eier, Milch und zwei Packungen Pasta')).toEqual(['Eier', 'Milch', 'zwei Packungen Pasta']);
        expect(splitItems('Brot; Butter\nKäse')).toEqual(['Brot', 'Butter', 'Käse']);
        expect(splitItems('Tomaten sowie Gurken plus Salat')).toEqual(['Tomaten', 'Gurken', 'Salat']);
        expect(splitItems('Drei Eier. Milch. Ein halbes Kilo Mehl.')).toEqual(['Drei Eier', 'Milch', 'Ein halbes Kilo Mehl.']);
        expect(splitItems('Brot & Butter')).toEqual(['Brot', 'Butter']);
    });

    it('keeps decimals, abbreviations, known names and hyphenated words together', () => {
        expect(splitItems('1,5 kg Äpfel, 2 l Milch')).toEqual(['1,5 kg Äpfel', '2 l Milch']);
        expect(splitItems('3 Stk. Äpfel und Birnen')).toEqual(['3 Stk. Äpfel', 'Birnen']);
        expect(splitItems('Salz und Pfeffer, Eier', ['Salz und Pfeffer'])).toEqual(['Salz und Pfeffer', 'Eier']);
        expect(splitItems('Salz und Pfeffer')).toEqual(['Salz', 'Pfeffer']);
        expect(splitItems('Milch- und Rahmprodukte')).toEqual(['Milch- und Rahmprodukte']);
        expect(splitItems('Joghurt mit Erdbeeren')).toEqual(['Joghurt mit Erdbeeren']);
        expect(splitItems('  ')).toEqual([]);
    });
});

describe('parseItems', () => {
    it('reads every item of an enumeration', () => {
        expect(parseItems('Eier, Milch und zwei Packungen Pasta', UNITS)).toEqual([item('Eier'), item('Milch'), item('Pasta', 2, 'Pck.')]);
        expect(parseItems('drei Eier, ein halbes Kilo Mehl und anderthalb Liter Milch', UNITS))
            .toEqual([item('Eier', 3), item('Mehl', 0.5, 'kg'), item('Milch', 1.5, 'l')]);
        expect(parseItems('es halbs Kilo Mähl und drü Rüebli', UNITS)).toEqual([item('Mähl', 0.5, 'kg'), item('Rüebli', 3)]);
        expect(parseItems('2 l Milch', UNITS)).toEqual([item('Milch', 2, 'l')]);
        expect(parseItems('ein paar Eier und Brot', UNITS)).toEqual([item('Eier', null, null, 'ein paar'), item('Brot')]);
        expect(parseItems(', und ,', UNITS)).toEqual([]);
    });

    it('keeps itemFields free of the flags', () => {
        expect(itemFields({ name: 'Milch', none: true })).toEqual({ name: 'Milch', amount: null, unit: null, note: null });
    });
});

describe('splitPhraseInput', () => {
    it('searches the last item after its amount and unit', () => {
        expect(splitPhraseInput('2 l Mil', UNITS)).toMatchObject({ prefix: '2 l ', query: 'Mil', amount: true, unit: true });
        expect(splitPhraseInput('Mil', UNITS)).toMatchObject({ prefix: '', query: 'Mil', amount: false });
        expect(splitPhraseInput('zwei Packungen Pas', UNITS)).toMatchObject({ prefix: 'zwei Packungen ', query: 'Pas', amount: true, unit: true });
        expect(splitPhraseInput('Eier, zwei Packungen Pas', UNITS)).toMatchObject({ prefix: 'Eier, zwei Packungen ', query: 'Pas' });
        expect(splitPhraseInput('Eier und Mil', UNITS)).toMatchObject({ prefix: 'Eier und ', query: 'Mil' });
        expect(splitPhraseInput('drei ', UNITS)).toMatchObject({ prefix: 'drei ', query: '', amount: true, unit: false });
        expect(splitPhraseInput('drei Pa', UNITS)).toMatchObject({ prefix: 'drei ', query: 'Pa', amount: true, unit: false });
        expect(splitPhraseInput('1,5 kg Äp', UNITS)).toMatchObject({ prefix: '1,5 kg ', query: 'Äp' });
    });
});
