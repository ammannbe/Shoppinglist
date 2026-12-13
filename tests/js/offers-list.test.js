import { describe, expect, it } from 'vitest';
import {
    chipCounts, chipFilter, compareNames, discountBadge, discountPercent, GROUP_LIMIT, groupShown, offersIntro, sortOffers,
} from '../../resources/js/offers-list.js';

const offer = (fields) => ({ id: fields.name, price: null, regular_price: null, discount: null, valid_until: null, ...fields });

describe('natural order of names', () => {
    it('puts «Nr. 24» before «Nr. 124» and ignores case and accents', () => {
        const names = ['Butter Nr. 124', 'butter Nr. 24', 'Butter Nr. 3', 'Äpfel', 'Apfel'];
        expect([...names].sort(compareNames)).toEqual(['Äpfel', 'Apfel', 'Butter Nr. 3', 'butter Nr. 24', 'Butter Nr. 124']);
    });
});

describe('discountPercent (same basis as OfferSelection::discountPercent)', () => {
    it('comes from the prices first, then from a percentage in the text', () => {
        expect(discountPercent(offer({ price: 7, regular_price: 14 }))).toBe(50);
        expect(discountPercent(offer({ price: 7, regular_price: 14, discount: '−10 %' }))).toBe(50);
        expect(discountPercent(offer({ discount: '−30 %' }))).toBe(30);
        expect(discountPercent(offer({ discount: '12,5% Rabatt' }))).toBe(12.5);
        expect(discountPercent(offer({ discount: '150 %' }))).toBe(100);
    });

    it('is null without a percentage («2 für 1», a price not below the regular one)', () => {
        expect(discountPercent(offer({ discount: '2 für 1' }))).toBeNull();
        expect(discountPercent(offer({ price: 5, regular_price: 5 }))).toBeNull();
        expect(discountPercent(offer({}))).toBeNull();
    });
});

describe('discountBadge', () => {
    it('shows the rounded percentage or the discount text', () => {
        expect(discountBadge(offer({ price: 1.99, regular_price: 4.25 }))).toEqual({ text: '−53 %', fromText: true });
        expect(discountBadge(offer({ discount: '−30 %' }))).toEqual({ text: '−30 %', fromText: true });
        expect(discountBadge(offer({ discount: '2 für 1' }))).toEqual({ text: '2 für 1', fromText: true });
        // Another text next to a percentage from the prices stays in the details line.
        expect(discountBadge(offer({ price: 5, regular_price: 10, discount: 'SPECIAL' }))).toEqual({ text: '−50 %', fromText: false });
    });

    it('has none without a discount or with 0 %', () => {
        expect(discountBadge(offer({}))).toBeNull();
        expect(discountBadge(offer({ discount: '−0 %' }))).toBeNull();
    });
});

describe('sortOffers', () => {
    const offers = [
        offer({ name: 'Butter Nr. 124', discount: '−20 %', valid_until: '2026-12-20' }),
        offer({ name: 'Butter Nr. 24', discount: '2 für 1', valid_until: '2026-12-15' }),
        offer({ name: 'Milch', price: 1, regular_price: 2, valid_until: null }),
        offer({ name: 'Käse', discount: '−20 %', price: 3, valid_until: '2026-12-15' }),
        offer({ name: 'Brot', discount: '−0 %' }),
    ];
    const names = (sorted) => sorted.map((each) => each.name);

    it('ranks by discount like the planner, offers without a percentage after those with', () => {
        // Same discount: cheapest first (no price last); «−0 %» has a percentage, «2 für 1» none.
        expect(names(sortOffers(offers, 'discount'))).toEqual(['Milch', 'Käse', 'Butter Nr. 124', 'Brot', 'Butter Nr. 24']);
    });

    it('sorts by name in natural order', () => {
        expect(names(sortOffers(offers, 'name'))).toEqual(['Brot', 'Butter Nr. 24', 'Butter Nr. 124', 'Käse', 'Milch']);
    });

    it('sorts by end date, undated last, then by discount', () => {
        expect(names(sortOffers(offers, 'valid_until'))).toEqual(['Käse', 'Butter Nr. 24', 'Butter Nr. 124', 'Milch', 'Brot']);
    });

    it('falls back to the discount and keeps the given list', () => {
        const copy = [...offers];
        expect(names(sortOffers(offers, 'unknown'))).toEqual(names(sortOffers(offers, 'discount')));
        expect(offers).toEqual(copy);
    });
});

describe('groupShown', () => {
    const many = Array.from({ length: 12 }, (_, index) => offer({ name: `O${index}` }));

    it('shows the first offers with the rest behind «Alle n zeigen»', () => {
        const shown = groupShown(many);
        expect(shown.offers).toHaveLength(GROUP_LIMIT);
        expect(shown.offers[0].name).toBe('O0');
        expect(shown.more).toBe(7);
    });

    it('shows all when expanded, while searching or filtering, and for small groups', () => {
        expect(groupShown(many, { expanded: true })).toEqual({ offers: many, more: 0 });
        expect(groupShown(many, { filtering: true })).toEqual({ offers: many, more: 0 });
        expect(groupShown(many.slice(0, 5))).toEqual({ offers: many.slice(0, 5), more: 0 });
    });
});

describe('filter chips', () => {
    const offers = [
        offer({ name: 'a', own: true }),
        offer({ name: 'b', own: true }),
        offer({ name: 'c', own: false }),
        offer({ name: 'd', own: false }),
    ];
    const stateOf = (each) => (['b', 'c'].includes(each.name) ? 'excluded' : each.name === 'd' ? 'other-region' : 'active');

    it('counts the excluded and the own offers', () => {
        expect(chipCounts(offers, stateOf)).toEqual({ excluded: 2, own: 2 });
        expect(chipCounts([], stateOf)).toEqual({ excluded: 0, own: 0 });
    });

    it('filters by the pressed chips', () => {
        const names = (list) => list.map((each) => each.name);
        expect(names(chipFilter(offers, {}, stateOf))).toEqual(['a', 'b', 'c', 'd']);
        expect(names(chipFilter(offers, { excluded: true }, stateOf))).toEqual(['b', 'c']);
        expect(names(chipFilter(offers, { own: true }, stateOf))).toEqual(['a', 'b']);
        expect(names(chipFilter(offers, { excluded: true, own: true }, stateOf))).toEqual(['b']);
    });

    it('tells how many offers the planner uses', () => {
        expect(offersIntro(offers, stateOf)).toEqual({ count: 4, used: 1 });
    });
});
