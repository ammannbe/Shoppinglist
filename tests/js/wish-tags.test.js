import { describe, expect, it } from 'vitest';
import { WISHES, wishesText } from '../../resources/js/planner-state.js';
import {
    addWishes, customWishes, presetsLeft, removeLastWish, removeWish, splitWishInput, WISH_TEXT_LIMIT, wishTags, wishText,
} from '../../resources/js/wish-tags.js';

const labels = { vegetarian: 'vegetarisch', quick: 'schnell', 'no fish': 'ohne Fisch', 'child-friendly': 'kinderfreundlich' };
const label = (key) => labels[key] ?? key;

describe('customWishes / wishText (stored format)', () => {
    it('reads an older free text as one tag and comma separated text as several', () => {
        expect(customWishes('mit Reis')).toEqual(['mit Reis']);
        expect(customWishes(' mit Reis,  ohne   Pilze ;scharf\nmit Reis ')).toEqual(['mit Reis', 'ohne Pilze', 'scharf']);
        expect(customWishes('')).toEqual([]);
        expect(customWishes(null)).toEqual([]);
    });

    it('writes the own wishes as one comma separated text within the server limit', () => {
        expect(wishText(['mit Reis', 'ohne Pilze'])).toBe('mit Reis, ohne Pilze');
        expect(wishText([])).toBe('');
        const long = Array.from({ length: 12 }, (_, index) => `${index}`.padEnd(60, 'x'));
        expect(wishText(long).length).toBeLessThanOrEqual(WISH_TEXT_LIMIT);
    });

    it('sends the AI the same text as before', () => {
        expect(wishesText(['quick'], wishText(['mit Reis', 'ohne Pilze']), label)).toBe('schnell, mit Reis, ohne Pilze');
    });
});

describe('wishTags', () => {
    it('shows the chosen presets first, then the own wishes', () => {
        expect(wishTags({ wishes: ['quick', 'vegetarian'], wish_text: 'mit Reis' }, WISHES, label)).toEqual([
            { id: 'preset:vegetarian', label: 'vegetarisch', key: 'vegetarian' },
            { id: 'preset:quick', label: 'schnell', key: 'quick' },
            { id: 'own:mit reis', label: 'mit Reis', key: null },
        ]);
    });

    it('keeps the presets not chosen as quick-add pills', () => {
        expect(presetsLeft(['quick'], WISHES).map((wish) => wish.key)).toEqual(['vegetarian', 'no_fish', 'child_friendly']);
    });
});

describe('addWishes (Enter or a comma)', () => {
    it('adds own wishes once and turns a preset label into the preset', () => {
        const state = { wishes: [], wish_text: 'mit Reis' };

        expect(addWishes(state, 'ohne Pilze', WISHES, label)).toEqual({ wishes: [], wish_text: 'mit Reis, ohne Pilze' });
        expect(addWishes(state, 'MIT reis', WISHES, label)).toEqual({ wishes: [], wish_text: 'mit Reis' });
        expect(addWishes(state, 'Vegetarisch, scharf', WISHES, label)).toEqual({ wishes: ['vegetarian'], wish_text: 'mit Reis, scharf' });
        expect(addWishes({ wishes: ['quick'], wish_text: '' }, 'kinderfreundlich', WISHES, label)).toEqual({ wishes: ['quick', 'child_friendly'], wish_text: '' });
        expect(addWishes(state, '  ,  ', WISHES, label)).toEqual({ wishes: [], wish_text: 'mit Reis' });
    });

    it('splits the field at the last comma while typing', () => {
        expect(splitWishInput('mit Reis')).toEqual({ done: '', rest: 'mit Reis' });
        expect(splitWishInput('mit Reis,')).toEqual({ done: 'mit Reis', rest: '' });
        expect(splitWishInput('mit Reis, oh')).toEqual({ done: 'mit Reis', rest: 'oh' });
        expect(splitWishInput('a, b, c')).toEqual({ done: 'a, b', rest: 'c' });
    });
});

describe('removing tags (✕ and Backspace)', () => {
    const state = { wishes: ['vegetarian', 'quick'], wish_text: 'mit Reis, ohne Pilze' };

    it('removes a preset or an own wish', () => {
        const [veg, , rice] = wishTags(state, WISHES, label);

        expect(removeWish(state, veg)).toEqual({ wishes: ['quick'], wish_text: 'mit Reis, ohne Pilze' });
        expect(removeWish(state, rice)).toEqual({ wishes: ['vegetarian', 'quick'], wish_text: 'ohne Pilze' });
    });

    it('Backspace removes the last tag: own wishes first, then the presets', () => {
        let current = state;
        const steps = [];
        for (let index = 0; index < 5; index += 1) {
            current = removeLastWish(current, WISHES);
            steps.push([current.wishes.join('+'), current.wish_text]);
        }

        expect(steps).toEqual([
            ['vegetarian+quick', 'mit Reis'],
            ['vegetarian+quick', ''],
            ['vegetarian', ''],
            ['', ''],
            ['', ''],
        ]);
    });
});
