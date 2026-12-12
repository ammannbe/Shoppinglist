import { describe, expect, it } from 'vitest';
import { offerState, settingsShops, toggleExcluded, toggleShop } from '../../resources/js/offer-selection.js';

describe('toggleExcluded', () => {
    it('adds an id at the end and removes it again', () => {
        expect(toggleExcluded(['a'], 'b')).toEqual(['a', 'b']);
        expect(toggleExcluded(['a', 'b'], 'a')).toEqual(['b']);
        expect(toggleExcluded(undefined, 'a')).toEqual(['a']);
    });

    it('keeps the newest ids within the limit', () => {
        expect(toggleExcluded(['a', 'b', 'c'], 'd', 3)).toEqual(['b', 'c', 'd']);
    });

    it('does not change the given list', () => {
        const ids = ['a'];
        toggleExcluded(ids, 'b');
        expect(ids).toEqual(['a']);
    });
});

describe('toggleShop', () => {
    it('switches a shop off and on again', () => {
        expect(toggleShop([], 'D')).toEqual(['D']);
        expect(toggleShop(['D', 'C'], 'D')).toEqual(['C']);
        expect(toggleShop(null, 'M')).toEqual(['M']);
    });
});

describe('offerState', () => {
    const prefs = { excluded: ['x'], shopsOff: ['D'] };

    it('names why an offer is not used by the planner', () => {
        expect(offerState({ id: 'x', store: 'D', selectable: false }, prefs)).toBe('excluded');
        expect(offerState({ id: 'y', store: 'D', selectable: true }, prefs)).toBe('shop-off');
        expect(offerState({ id: 'y', store: 'M', selectable: false }, prefs)).toBe('other-region');
        expect(offerState({ id: 'y', store: 'C', selectable: true }, prefs)).toBe('active');
    });

    it('treats offers without shop and older answers without `selectable` as active', () => {
        expect(offerState({ id: 'y', store: null }, prefs)).toBe('active');
        expect(offerState({ id: 'y', store: 'C' })).toBe('active');
    });
});

describe('settingsShops', () => {
    it('lists the shops with a tag by label with their region hint', () => {
        const summary = {
            count: 3,
            shops: [{ tag: 'M', count: 1, off: false }, { tag: 'C', count: 2, off: true }, { tag: null, count: 4, off: false }],
            needs_region: ['M'],
        };
        const labels = { M: 'Migros', C: 'Coop' };

        expect(settingsShops(summary, (tag) => labels[tag])).toEqual([
            { tag: 'C', count: 2, off: true, label: 'Coop', needsRegion: false },
            { tag: 'M', count: 1, off: false, label: 'Migros', needsRegion: true },
        ]);
    });

    it('is empty before the summary is loaded', () => {
        expect(settingsShops(null)).toEqual([]);
    });
});
