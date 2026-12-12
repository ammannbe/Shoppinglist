import { describe, expect, it } from 'vitest';
import { backLinkFor, settingsBackFrom, shownTabs, tabOf, tabOfHash } from '../../resources/js/navigation.js';

describe('tabs', () => {
    it('shows lists and Vorrat always, recipes for verified accounts, the planner with the assistant', () => {
        expect(shownTabs(false).map((entry) => entry.tab)).toEqual(['lists', 'pantry']);
        expect(shownTabs(false, true).map((entry) => entry.tab)).toEqual(['lists', 'pantry', 'recipes']);
        expect(tabOf('recipes', false, true)).toBe('recipes');
        expect(tabOf('planner', false, true)).toBe(null);
        expect(shownTabs(true).map((entry) => entry.tab)).toEqual(['lists', 'pantry', 'planner', 'recipes']);
        expect(shownTabs(true).map((entry) => entry.href)).toEqual(['#/', '#/pantry', '#/planner', '#/recipes']);
    });

    it('knows the tab of a view; planner and recipes without the assistant are plain pages', () => {
        expect(tabOf('lists', false)).toBe('lists');
        expect(tabOf('pantry', false)).toBe('pantry');
        expect(tabOf('planner', false)).toBe(null);
        expect(tabOf('recipes', false)).toBe(null);
        expect(tabOf('planner', true)).toBe('planner');
        expect(tabOf('list', true)).toBe(null);
        expect(tabOf('settings', true)).toBe(null);
    });

    it('knows the tab a hash opens', () => {
        expect(tabOfHash('#/')).toBe('lists');
        expect(tabOfHash('')).toBe('lists');
        expect(tabOfHash('#/pantry')).toBe('pantry');
        expect(tabOfHash('#/planner/offers')).toBe('planner');
        expect(tabOfHash('#/recipes/12')).toBe('recipes');
        expect(tabOfHash('#/list/abc')).toBe(null);
    });
});

describe('back structure', () => {
    it('goes up: a place to the Vorrat, shopping lists and tabs to the lists', () => {
        expect(backLinkFor('list', { pantryList: true })).toBe('#/pantry');
        expect(backLinkFor('list', { pantryList: false })).toBe('#/');
        expect(backLinkFor('planner')).toBe('#/');
        expect(backLinkFor('news')).toBe('#/');
        // The offers are managed in the settings (planner redesign): back goes there.
        expect(backLinkFor('offers')).toBe('#/settings');
        expect(backLinkFor('categories')).toBe('#/settings');
        expect(backLinkFor('settings', { settingsBack: '#/pantry' })).toBe('#/pantry');
    });

    it('remembers where the settings were opened from', () => {
        expect(settingsBackFrom('#/list/abc', '#/')).toBe('#/list/abc');
        expect(settingsBackFrom('#/pantry', '#/')).toBe('#/pantry');
        expect(settingsBackFrom('#/products', '#/pantry')).toBe('#/pantry');
        expect(settingsBackFrom('#/install', '#/list/x')).toBe('#/list/x');
        expect(settingsBackFrom('#/planner/offers', '#/pantry')).toBe('#/');
        // Opened from the planner («Aktionen verwalten»): back to it; from the offers page or another section: unchanged.
        expect(settingsBackFrom('#/planner', '#/')).toBe('#/planner');
        expect(settingsBackFrom('#/offers', '#/planner')).toBe('#/planner');
        expect(settingsBackFrom('#/settings/offers', '#/planner')).toBe('#/planner');
        expect(settingsBackFrom('#/', '#/list/x')).toBe('#/');
    });
});
