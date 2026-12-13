import { describe, expect, it } from 'vitest';
import { canBindCode, choiceOptions, choiceWrites } from '../../resources/js/scanner/code-choice.js';

// «Welches Produkt?» (docs/barcode-scanning-plan.md 3.5, 4.6; phase 4).
const IN_STORE = '02112345012506';
const GLOBAL = '07610200000002';
const row = (id, name, fields = {}) => ({ id, kind: 'gtin', code: IN_STORE, product_name: name, store: null, is_own: true, owner_email: 'me@x.ch', ...fields });

describe('options', () => {
    const rows = [
        row('1', 'Gruyère', { store: 'M' }),
        row('2', 'Appenzeller', { store: 'C', is_own: false, owner_email: 'anna@x.ch' }),
        row('3', 'appenzeller', { is_own: false, owner_email: 'ben@x.ch' }),
        row('4', 'Tilsiter', { _deleted: true }),
    ];

    it('one option per offered name with its shops and owners', () => {
        expect(choiceOptions(rows, ['Gruyère', 'Appenzeller'])).toEqual([
            { name: 'Gruyère', own: true, owners: [], stores: ['M'], here: false },
            { name: 'Appenzeller', own: false, owners: ['anna@x.ch', 'ben@x.ch'], stores: ['C', null], here: false },
        ]);
    });

    it('options bound to the current shop come first, otherwise the resolver order stays', () => {
        expect(choiceOptions(rows, ['Gruyère', 'Appenzeller'], { store: 'c' }).map((option) => [option.name, option.here])).toEqual([
            ['Appenzeller', true], ['Gruyère', false],
        ]);
    });

    it('deleted rows are not counted', () => {
        expect(choiceOptions(rows, ['Tilsiter'])).toEqual([{ name: 'Tilsiter', own: false, owners: [], stores: [], here: false }]);
    });
});

describe('binding to the current shop', () => {
    const rows = [row('1', 'Gruyère'), row('2', 'Appenzeller', { store: 'M' })];

    it.each([
        ['in-store code, a shop, not bound there yet', { kind: 'gtin', code: IN_STORE }, 'Gruyère', 'M', true],
        ['already bound there (sameName)', { kind: 'gtin', code: IN_STORE }, 'Appenzeller', 'm', false],
        ['no current shop', { kind: 'gtin', code: IN_STORE }, 'Gruyère', null, false],
        ['a global GTIN', { kind: 'gtin', code: GLOBAL }, 'Gruyère', 'M', false],
        ['an «other» code', { kind: 'other', code: '2112345' }, 'Gruyère', 'M', false],
        ['no product picked', { kind: 'gtin', code: IN_STORE }, '', 'M', false],
    ])('%s', (label, code, name, store, expected) => expect(canBindCode(code, rows, name, store)).toBe(expected));
});

describe('writes of a choice', () => {
    const rows = [
        row('own-gruyere', 'Gruyère'),
        row('own-emmi', 'Emmentaler', { store: 'C' }),
        row('anna-appenzeller', 'Appenzeller', { is_own: false, owner_email: 'anna@x.ch' }),
        row('anna-gruyere', 'Gruyère', { is_own: false, owner_email: 'anna@x.ch' }),
    ];

    it('picking alone writes nothing', () => {
        expect(choiceWrites(rows, { name: 'Gruyère' })).toEqual({ remove: [], patch: [], insert: [] });
    });

    it('«Nur noch diese Zuordnung»: the other OWN rows go (any shop), never a household member\'s', () => {
        expect(choiceWrites(rows, { name: 'Gruyère', only: true })).toEqual({ remove: ['own-emmi'], patch: [], insert: [] });
    });

    it('«Nur noch diese Zuordnung» for a household member\'s product: own rows go and an own row makes it stick', () => {
        expect(choiceWrites(rows, { name: 'Appenzeller', only: true })).toEqual({
            remove: ['own-gruyere', 'own-emmi'], patch: [], insert: [{ product_name: 'Appenzeller', store: null }],
        });
    });

    it('binding: an own row without shop is bound to the shop', () => {
        expect(choiceWrites(rows, { name: 'Gruyère', bindStore: 'M' })).toEqual({ remove: [], patch: [{ id: 'own-gruyere', store: 'M' }], insert: [] });
    });

    it('binding without an own row of the product: an own row for the shop', () => {
        expect(choiceWrites(rows, { name: 'Appenzeller', bindStore: 'M' })).toEqual({ remove: [], patch: [], insert: [{ product_name: 'Appenzeller', store: 'M' }] });
    });

    it('binding when the own row is bound to the shop already: nothing', () => {
        expect(choiceWrites(rows, { name: 'Emmentaler', bindStore: 'c' })).toEqual({ remove: [], patch: [], insert: [] });
    });

    it('binding an own row of another shop adds one for this shop (the other stays)', () => {
        expect(choiceWrites(rows, { name: 'Emmentaler', bindStore: 'M' })).toEqual({ remove: [], patch: [], insert: [{ product_name: 'Emmentaler', store: 'M' }] });
    });

    it('both: the others go and the picked one is bound', () => {
        expect(choiceWrites(rows, { name: 'Gruyère', only: true, bindStore: 'M' })).toEqual({
            remove: ['own-emmi'], patch: [{ id: 'own-gruyere', store: 'M' }], insert: [],
        });
    });
});
