import { describe, expect, it } from 'vitest';
import { backLinkFor, redirectedHash, settingsBackFrom, shownTabs, tabFlagsOf, tabOf, tabOfHash, tabState } from '../../resources/js/navigation.js';

describe('tabs', () => {
    it('shows lists and Vorrat always, recipes for verified accounts, the planner with the assistant', () => {
        expect(shownTabs(false).map((entry) => entry.tab)).toEqual(['lists', 'pantry']);
        expect(shownTabs(false, true).map((entry) => entry.tab)).toEqual(['lists', 'pantry', 'recipes']);
        expect(tabOf('recipes', false, true)).toBe('recipes');
        expect(tabOf('planner', false, true)).toBe(null);
        expect(shownTabs(true).map((entry) => entry.tab)).toEqual(['lists', 'pantry', 'planner', 'recipes']);
        expect(shownTabs(true).map((entry) => entry.href)).toEqual(['#/', '#/pantry', '#/planner', '#/recipes']);
        // The recipe week plan is labelled «Menüplan» (route #/recipes stays).
        expect(shownTabs(true).map((entry) => entry.label)).toEqual(['Lists', 'Pantry', 'Planner', 'Meal plan']);
    });

    it('renders the tab bar from the cached flags until /me answers (no jumping tabs)', () => {
        const flags = tabFlagsOf({ email: 'a@example.com', assistant: true, verified: true, recipes: { connected: true } });
        expect(flags).toEqual({ email: 'a@example.com', assistant: true, verified: true });
        expect(tabFlagsOf(null)).toBeNull();

        // Before /me: the device owner's cached flags.
        expect(tabState(null, 'starting', flags, 'a@example.com')).toEqual({ assistant: true, account: true });
        expect(tabState(null, 'starting', flags, null)).toEqual({ assistant: true, account: true });
        // Flags of another account, or no cache: only lists and Vorrat.
        expect(tabState(null, 'starting', flags, 'b@example.com')).toEqual({ assistant: false, account: false });
        expect(tabState(null, 'starting', null, 'a@example.com')).toEqual({ assistant: false, account: false });
        expect(tabState(null, 'starting', 'broken', null)).toEqual({ assistant: false, account: false });
        // Signed out, expired or blocked: never the cache.
        expect(tabState(null, 'local', flags, null)).toEqual({ assistant: false, account: false });
        expect(tabState(null, 'expired', flags, 'a@example.com')).toEqual({ assistant: false, account: false });
        // /me answered: it wins (stale-while-revalidate).
        expect(tabState({ email: 'a@example.com', assistant: false, verified: true }, 'starting', flags, 'a@example.com')).toEqual({ assistant: false, account: true });
        expect(tabState({ email: 'a@example.com', assistant: true, verified: false }, 'unverified', flags)).toEqual({ assistant: false, account: false });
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
        // The offers page belongs to the offer settings («Aktionen»), a sub page of the settings.
        expect(backLinkFor('offers')).toBe('#/offer-settings');
        expect(backLinkFor('offer-settings')).toBe('#/settings');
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
        expect(settingsBackFrom('#/offer-settings', '#/planner')).toBe('#/planner');
        expect(settingsBackFrom('#/', '#/list/x')).toBe('#/');
    });

    it('redirects the former section link of the offers to the sub page', () => {
        expect(redirectedHash('#/settings/offers')).toBe('#/offer-settings');
        expect(redirectedHash('#/settings/offers/')).toBe('#/offer-settings');
        expect(redirectedHash('#/settings')).toBe(null);
        expect(redirectedHash('#/settings/offersx')).toBe(null);
        expect(redirectedHash('#/offer-settings')).toBe(null);
        expect(redirectedHash('')).toBe(null);
    });
});
