import { describe, expect, it } from 'vitest';
import {
    ALL, backLinkFor, manageHash, manageTab, nextStack, offersBackFrom, redirectedHash, resolveView, routeOf, settingsBackFrom, shownTabs, switcherTab, tabFlagsOf, tabOf, tabOfHash,
    tabState, tabStep, viewHash, viewTarget,
} from '../../resources/js/navigation.js';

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
        // A list is a view of the lists tab (switcher), no page with a back button.
        expect(tabOf('list', false)).toBe('lists');
        expect(tabOf('settings', true)).toBe(null);
    });

    it('knows the tab a hash opens', () => {
        expect(tabOfHash('#/')).toBe('lists');
        expect(tabOfHash('')).toBe('lists');
        expect(tabOfHash('#/pantry')).toBe('pantry');
        expect(tabOfHash('#/planner/offers')).toBe('planner');
        expect(tabOfHash('#/recipes/12')).toBe('recipes');
        expect(tabOfHash('#/list/abc')).toBe('lists');
        expect(tabOfHash('#/pantry/abc')).toBe('pantry');
        expect(tabOfHash('#/settings')).toBe(null);
    });
});

describe('back structure', () => {
    it('goes up: pages that are no tab to the lists, sub pages to their parent', () => {
        expect(backLinkFor('planner')).toBe('#/');
        expect(backLinkFor('news')).toBe('#/');
        // The offers page belongs to the offer settings («Aktionen»), a sub page of the settings.
        expect(backLinkFor('offers')).toBe('#/offer-settings');
        // Opened from the planner («Alle ansehen»): back to the planner.
        expect(backLinkFor('offers', { offersBack: '#/planner' })).toBe('#/planner');
        expect(backLinkFor('offer-settings')).toBe('#/settings');
        expect(backLinkFor('categories')).toBe('#/settings');
        expect(backLinkFor('settings', { settingsBack: '#/pantry' })).toBe('#/pantry');
    });

    it('remembers where the settings were opened from', () => {
        expect(settingsBackFrom('#/list/abc', '#/')).toBe('#/list/abc');
        expect(settingsBackFrom('#/pantry', '#/')).toBe('#/pantry');
        expect(settingsBackFrom('#/pantry/p1', '#/')).toBe('#/pantry/p1');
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

    it('remembers where the offers page was opened from', () => {
        expect(offersBackFrom('#/planner')).toBe('#/planner');
        expect(offersBackFrom('#/offer-settings', '#/planner')).toBe('#/offer-settings');
        // Back from a page opened on the offers page (e.g. «Deine Region wählen»): unchanged.
        expect(offersBackFrom('#/products', '#/planner')).toBe('#/planner');
        expect(offersBackFrom('#/', '#/planner')).toBe('#/offer-settings');
        expect(offersBackFrom('#/pantry')).toBe('#/offer-settings');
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

const shop = (id) => ({ id, kind: 'shopping' });
const place = (id) => ({ id, kind: 'pantry' });

describe('views of the lists and the Vorrat tab', () => {
    it('reads routes and builds the hashes of the views', () => {
        expect(routeOf('')).toEqual({ view: 'lists', id: null });
        expect(routeOf('#/')).toEqual({ view: 'lists', id: null });
        expect(routeOf('#/list/a')).toEqual({ view: 'list', id: 'a' });
        expect(routeOf('#/pantry')).toEqual({ view: 'pantry', id: null });
        expect(routeOf('#/pantry/p')).toEqual({ view: 'pantry', id: 'p' });
        expect(routeOf('#/recipes/key-1')).toEqual({ view: 'recipes', id: 'key-1' });
        expect(viewHash('lists')).toBe('#/');
        expect(viewHash('lists', 'a')).toBe('#/list/a');
        expect(viewHash('pantry')).toBe('#/pantry');
        expect(viewHash('pantry', 'p')).toBe('#/pantry/p');
        expect(switcherTab('lists')).toBe('lists');
        expect(switcherTab('list')).toBe('lists');
        expect(switcherTab('pantry')).toBe('pantry');
        expect(switcherTab('recipes')).toBe(null);
    });

    it('resolves the remembered view with its defaults and fallbacks', () => {
        const lists = [shop('a'), shop('b')];
        expect(resolveView('b', lists)).toBe('b');
        expect(resolveView(ALL, lists)).toBe(null);
        // Gone (deleted, unshared): «Alle …» without an error, also with one list left.
        expect(resolveView('gone', lists)).toBe(null);
        expect(resolveView('gone', [shop('a')], { single: true })).toBe(null);
        // Nothing remembered: the lists open their only list, otherwise «Alle Listen»; the Vorrat «Alle Orte».
        expect(resolveView(null, [shop('a')], { single: true })).toBe('a');
        expect(resolveView(null, lists, { single: true })).toBe(null);
        expect(resolveView(null, [], { single: true })).toBe(null);
        expect(resolveView(null, [place('p')])).toBe(null);
        expect(resolveView(ALL, [shop('a')], { single: true })).toBe(null);
    });

    it('lands the tabs in their remembered view', () => {
        const lists = [shop('a'), shop('b'), place('p'), place('q')];
        const landing = { lists, landing: true };
        expect(viewTarget({ view: 'lists', id: null }, { ...landing, listView: 'b' })).toEqual({ replace: '#/list/b' });
        expect(viewTarget({ view: 'lists', id: null }, { ...landing, listView: ALL })).toEqual({});
        expect(viewTarget({ view: 'lists', id: null }, { ...landing, listView: 'gone' })).toEqual({});
        // Only places are not lists: the lists tab never lands in a place.
        expect(viewTarget({ view: 'lists', id: null }, { ...landing, listView: 'p' })).toEqual({});
        expect(viewTarget({ view: 'lists', id: null }, { lists: [shop('a'), place('p')], landing: true })).toEqual({ replace: '#/list/a' });
        expect(viewTarget({ view: 'pantry', id: null }, { ...landing, pantryView: 'q' })).toEqual({ replace: '#/pantry/q' });
        expect(viewTarget({ view: 'pantry', id: null }, { lists: [shop('a'), place('p')], landing: true })).toEqual({});
        // Not just opened (e.g. a list deleted on «Alle Listen» leaves one list): no jump.
        expect(viewTarget({ view: 'lists', id: null }, { lists: [shop('a')] })).toEqual({});
        // Other pages: nothing.
        expect(viewTarget({ view: 'recipes', id: null }, landing)).toEqual({});
        expect(viewTarget({ view: 'list', id: null }, { lists })).toEqual({ replace: '#/' });
    });

    it('remembers the shown list, moves lists into their tab and falls back when one is gone', () => {
        const lists = [shop('a'), place('p')];
        // Deep link #/list/<id>: shown and remembered.
        expect(viewTarget({ view: 'list', id: 'a' }, { lists })).toEqual({ remember: { tab: 'lists', value: 'a' } });
        expect(viewTarget({ view: 'pantry', id: 'p' }, { lists })).toEqual({ remember: { tab: 'pantry', value: 'p' } });
        // Older links to a place as list page, or a kind changed in the rename dialog: into the right tab.
        expect(viewTarget({ view: 'list', id: 'p' }, { lists })).toEqual({ replace: '#/pantry/p', remember: { tab: 'pantry', value: 'p' } });
        expect(viewTarget({ view: 'pantry', id: 'a' }, { lists })).toEqual({ replace: '#/list/a', remember: { tab: 'lists', value: 'a' } });
        // Gone (deleted, unshared): «Alle …», remembered; while the sync runs it may still arrive.
        expect(viewTarget({ view: 'list', id: 'gone' }, { lists })).toEqual({ replace: '#/', remember: { tab: 'lists', value: ALL } });
        expect(viewTarget({ view: 'pantry', id: 'gone' }, { lists })).toEqual({ replace: '#/pantry', remember: { tab: 'pantry', value: ALL } });
        expect(viewTarget({ view: 'list', id: 'gone' }, { lists, settled: false })).toEqual({});
    });
});

describe('history', () => {
    it('keeps the visited hashes in step with the browser history', () => {
        expect(nextStack(['#/x'], '#/', { changed: false })).toEqual(['#/']);
        expect(nextStack(['#/'], '#/pantry')).toEqual(['#/', '#/pantry']);
        expect(nextStack(['#/', '#/pantry'], '#/')).toEqual(['#/']);
        // Switching the view replaces the tab's entry.
        expect(nextStack(['#/list/a'], '#/list/b', { replacing: true })).toEqual(['#/list/b']);
        expect(nextStack(['#/list/a', '#/pantry'], '#/pantry/p', { replacing: true })).toEqual(['#/list/a', '#/pantry/p']);
        expect(nextStack(['#/', '#/recipes', '#/recipes/k'], '#/', { pops: 2 })).toEqual(['#/']);
        expect(nextStack(['#/'], '#/', { pops: 5 })).toEqual(['#/']);
    });

    it('opens tabs as siblings via the lists entry, views of the same tab replace it', () => {
        // Within a tab: the view replaces the entry (the back gesture never steps through views).
        expect(tabStep(['#/list/a'], '#/list/b')).toEqual({ pops: 0, then: { hash: '#/list/b', replace: true } });
        expect(tabStep(['#/list/a'], '#/')).toEqual({ pops: 0, then: { hash: '#/', replace: true } });
        expect(tabStep(['#/list/a', '#/pantry'], '#/pantry/p')).toEqual({ pops: 0, then: { hash: '#/pantry/p', replace: true } });
        // From the lists another tab is pushed.
        expect(tabStep(['#/list/a'], '#/pantry')).toEqual({ pops: 0, then: { hash: '#/pantry', replace: false } });
        // Between other tabs: back to the lists entry, then push.
        expect(tabStep(['#/list/a', '#/pantry/p'], '#/recipes')).toEqual({ pops: 1, then: { hash: '#/recipes', replace: false } });
        // Back to the lists (tab bar): the lists entry keeps its view; a list (Menüplan link) replaces it.
        expect(tabStep(['#/list/a', '#/recipes'], '#/')).toEqual({ pops: 1, then: null });
        expect(tabStep(['#/list/a', '#/recipes'], '#/list/b')).toEqual({ pops: 1, then: { hash: '#/list/b', replace: true } });
        expect(tabStep(['#/list/a', '#/recipes'], '#/list/a')).toEqual({ pops: 1, then: null });
        // Started on another tab (deep link, no lists entry): the entry is replaced, back leaves the app.
        expect(tabStep(['#/pantry/p'], '#/recipes')).toEqual({ pops: 0, then: { hash: '#/recipes', replace: true } });
        expect(tabStep(['#/pantry/p'], '#/')).toEqual({ pops: 0, then: { hash: '#/', replace: true } });
        // Settings opened from a list, then a tab: via the lists entry.
        expect(tabStep(['#/list/a', '#/settings'], '#/pantry')).toEqual({ pops: 1, then: { hash: '#/pantry', replace: false } });
    });

    it('pushes the manage pages and goes back to the tab entry when a view is chosen there', () => {
        // «…» → «Listen verwalten»: a page on top of «Alle Listen» (navigate pushes it).
        expect(nextStack(['#/'], '#/lists/manage')).toEqual(['#/', '#/lists/manage']);
        // A list chosen there (row, new list): back to the lists entry, which is replaced (one entry per tab).
        expect(tabStep(['#/', '#/lists/manage'], '#/list/a')).toEqual({ pops: 1, then: { hash: '#/list/a', replace: true } });
        expect(tabStep(['#/', '#/lists/manage'], '#/')).toEqual({ pops: 1, then: null });
        // «Orte verwalten» on top of «Alle Orte» (below the lists entry): back to the Vorrat entry, replaced by the place.
        expect(tabStep(['#/', '#/pantry', '#/pantry/manage'], '#/pantry/p')).toEqual({ pops: 1, then: { hash: '#/pantry/p', replace: true } });
        // Opened as a deep link (no tab entry below): replaced, back then leaves the app like any tab.
        expect(tabStep(['#/pantry/manage'], '#/pantry/p')).toEqual({ pops: 0, then: { hash: '#/pantry/p', replace: true } });
        expect(tabStep(['#/', '#/lists/manage'], '#/pantry/p')).toEqual({ pops: 1, then: { hash: '#/pantry/p', replace: false } });
        // Back gesture sequence: manage → «Alle Orte» → lists → out.
        let stack = nextStack([], '#/', { changed: false });
        stack = nextStack(stack, '#/pantry');
        stack = nextStack(stack, '#/pantry/manage');
        expect(stack).toEqual(['#/', '#/pantry', '#/pantry/manage']);
        stack = nextStack(stack, '#/pantry');
        expect(stack).toEqual(['#/', '#/pantry']);
        stack = nextStack(stack, '#/');
        expect(stack).toEqual(['#/']);
    });
});

describe('manage pages', () => {
    it('reads the manage routes as pages of their tab with a back link to «Alle …»', () => {
        expect(routeOf('#/lists/manage')).toEqual({ view: 'lists-manage', id: null });
        expect(routeOf('#/pantry/manage')).toEqual({ view: 'pantry-manage', id: null });
        expect(routeOf('#/pantry/0190f5c2-aaaa-7000-8000-000000000000')).toEqual({ view: 'pantry', id: '0190f5c2-aaaa-7000-8000-000000000000' });
        expect(manageHash('lists')).toBe('#/lists/manage');
        expect(manageHash('pantry')).toBe('#/pantry/manage');
        expect(manageTab('lists-manage')).toBe('lists');
        expect(manageTab('pantry-manage')).toBe('pantry');
        expect(manageTab('lists')).toBeNull();
        // No tab page (no tab bar, a back button), not a view of the switchers (nothing remembered).
        expect(tabOf('lists-manage', true)).toBeNull();
        expect(tabOfHash('#/lists/manage')).toBeNull();
        expect(tabOfHash('#/pantry/manage')).toBeNull();
        expect(switcherTab('pantry-manage')).toBeNull();
        expect(viewTarget(routeOf('#/pantry/manage'), { lists: [], landing: true })).toEqual({});
        expect(backLinkFor('lists-manage')).toBe('#/');
        expect(backLinkFor('pantry-manage')).toBe('#/pantry');
    });
});
