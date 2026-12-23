import { describe, expect, it, vi } from 'vitest';

// The mixin only needs Alpine for its requests; the texts are plain methods.
vi.mock('alpinejs', () => ({ default: { store: () => ({}) } }));

const { servingsCheck } = await import('../../resources/js/servings-check.js');

describe('servings text of the recipe dialog', () => {
    const check = { ...servingsCheck(), $t: (key, params = {}) => key.replace(':count', params.count) };

    it('names one person in the singular («1 Person», not «1 Personen»)', () => {
        expect(check.servingsText({ name: 'Müesli', servings: 1 })).toBe('1 serving');
        expect(check.servingsText({ name: 'Suppe', servings: 4 })).toBe('4 servings');
        expect(check.servingsText({ name: 'Suppe', servings: 2.5 })).toBe('2.5 servings');
        expect(check.servingsText({ name: 'Suppe', servings: null })).toBe(null);
    });
});
