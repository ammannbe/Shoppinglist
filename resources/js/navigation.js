// First-level tabs, their views and the "up" structure of the app shell (pure, used by app.js, tested).
// Lists (#/) and the Vorrat (#/pantry) are always tabs; the Menüplan (#/recipes, the recipe week plan) for
// every logged-in verified account, the week planner only with the assistant (/me `assistant`). Otherwise
// they are plain pages with a back button.
//
// Lists and Vorrat show one view at a time, chosen with the switcher on top (like the Menüplan's plans):
// «Alle Listen» (#/) or one shopping list (#/list/<id>), «Alle Orte» (#/pantry) or one place (#/pantry/<id>).
// The last chosen view is remembered per device (LIST_VIEW_KEY, PANTRY_VIEW_KEY) and opened when the tab's
// landing hash (#/, #/pantry) is opened. History model: every tab has ONE history entry; switching the view
// replaces it (no new entry), so the back gesture never steps through the views of a tab.
// «Listen verwalten» (#/lists/manage) and «Orte verwalten» (#/pantry/manage) are pages of their tab (no tab bar, a back
// button to the «Alle …» view): pushed from the «…» of «Alle Listen»/«Alle Orte»; choosing a view there goes back to the
// tab's entry and replaces it (`tabStep`).

import { isPantry, pantryLists, shoppingLists } from './pantry.js';

// View of the tab last chosen on this device: a list/place id or ALL (removed with the local data).
export const LIST_VIEW_KEY = 'shoppinglist.list-view';
export const PANTRY_VIEW_KEY = 'shoppinglist.pantry-view';
// «Alle Listen» / «Alle Orte».
export const ALL = 'all';

export const TABS = [
    { tab: 'lists', href: '#/', label: 'Lists' },
    { tab: 'pantry', href: '#/pantry', label: 'Pantry' },
    { tab: 'planner', href: '#/planner', label: 'Planner', assistant: true },
    { tab: 'recipes', href: '#/recipes', label: 'Meal plan', account: true },
];

/**
 * Flags the tab bar depends on, as cached on the device (`shoppinglist.tab-flags`): the last known /me of the
 * device's owner, so the first render shows all tabs at once instead of adding Planer and Menüplan when /me
 * arrives (stale-while-revalidate).
 */
export function tabFlagsOf(user) {
    return user ? { email: user.email ?? null, assistant: Boolean(user.assistant), verified: Boolean(user.verified) } : null;
}

/**
 * What the tabs are computed from: the current /me user once known; before (status `starting`) the cached
 * flags, if they belong to the device's owner (`shoppinglist.owner`; no owner yet: unverified, the cache
 * has `verified` false anyway).
 *
 * @param {object|null} user /me user (sync.user)
 * @param {string} status sync status
 * @param {object|null} cached tabFlagsOf() as stored
 * @param {string|null} owner email of the device's owner
 * @returns {{ assistant: boolean, account: boolean }}
 */
export function tabState(user, status, cached, owner = null) {
    if (user) return { assistant: Boolean(user.assistant && user.verified), account: Boolean(user.verified) };
    const usable = status === 'starting' && cached && typeof cached === 'object' && (!owner || cached.email === owner);
    if (!usable) return { assistant: false, account: false };

    return { assistant: Boolean(cached.assistant && cached.verified), account: Boolean(cached.verified) };
}

/**
 * Tabs shown in the header.
 *
 * @param {boolean} assistant the AI assistant is enabled (planner)
 * @param {boolean} account logged in and verified (recipes); the assistant implies it
 */
export function shownTabs(assistant, account = assistant) {
    return TABS.filter((entry) => (!entry.assistant || assistant) && (!entry.account || account || assistant));
}

/** Tab of a view (route.view), null if the view is no tab (it then gets a back button). A list (`list`) is a view of the lists tab. */
export function tabOf(view, assistant, account = assistant) {
    const tab = view === 'list' ? 'lists' : view;

    return shownTabs(assistant, account).find((entry) => entry.tab === tab)?.tab ?? null;
}

/**
 * Tab a hash opens ('#/' and '#/list/<id>' = lists, '#/planner' = planner, also its former steps), null for other
 * pages (also the manage pages #/lists/manage, #/pantry/manage).
 */
export function tabOfHash(hash) {
    const { view } = routeOf(hash);
    if (view === 'lists' || view === 'list') return 'lists';

    return TABS.find((entry) => entry.tab === view)?.tab ?? null;
}

// Manage pages of the lists and the Vorrat tab: route view => tab.
const MANAGE_VIEWS = { 'lists-manage': 'lists', 'pantry-manage': 'pantry' };

/** Tab of a manage page (route.view `lists-manage`/`pantry-manage`), else null. */
export function manageTab(view) {
    return MANAGE_VIEWS[view] ?? null;
}

/** Hash of the manage page of a tab: «Listen verwalten» #/lists/manage, «Orte verwalten» #/pantry/manage. */
export function manageHash(tab) {
    return tab === 'pantry' ? '#/pantry/manage' : '#/lists/manage';
}

/**
 * Route of a hash: `{ view, id }` (`#/` = lists, `#/list/<id>`, `#/pantry/<id>`, `#/recipes/<key>` …); the manage
 * pages are the views `lists-manage` and `pantry-manage`.
 */
export function routeOf(hash) {
    const [, view = '', id = ''] = (hash || '#/').split('/');
    if (id === 'manage' && (view === 'lists' || view === 'pantry')) return { view: `${view}-manage`, id: null };

    return { view: view || 'lists', id: id || null };
}

/** Hash of a view of the lists or the Vorrat tab: `id` null = «Alle Listen» / «Alle Orte». */
export function viewHash(tab, id = null) {
    if (tab === 'pantry') return id ? `#/pantry/${id}` : '#/pantry';

    return id ? `#/list/${id}` : '#/';
}

/** Tab with a view switcher of a route view: `lists` (overview and one list), `pantry`, else null. */
export function switcherTab(view) {
    if (view === 'lists' || view === 'list') return 'lists';

    return view === 'pantry' ? 'pantry' : null;
}

/**
 * View a tab lands in (its landing hash #/ or #/pantry): the remembered entry if it still exists, null («Alle
 * Listen»/«Alle Orte») when ALL was chosen or the remembered entry is gone (deleted, unshared; no error).
 * Nothing remembered: with `single` (lists) the only entry if there is exactly one, else null.
 *
 * @param {string|null} remembered LIST_VIEW_KEY / PANTRY_VIEW_KEY
 * @param {{ id: string }[]} entries shopping lists or places
 * @param {{ single?: boolean }} options
 * @returns {string|null} id, null = all
 */
export function resolveView(remembered, entries, { single = false } = {}) {
    if (remembered === ALL) return null;
    if (remembered) return entries.some((entry) => entry.id === remembered) ? remembered : null;

    return single && entries.length === 1 ? entries[0].id : null;
}

/**
 * What the lists or Vorrat tab does with its route once the local lists are loaded (app.js `applyView`):
 * - landing (`#/`, `#/pantry` just opened): replaced by the resolved remembered view (`resolveView`; the lists
 *   default to their only list, the Vorrat to «Alle Orte»);
 * - a list in the wrong tab (`#/list/<place>` of older links, `#/pantry/<shopping list>`, or a kind changed in the
 *   rename dialog): replaced by the hash of its tab;
 * - an unknown id (deleted, unshared, or never synced) once the sync settled: «Alle …» (remembered as ALL);
 * - a known id: remembered.
 *
 * @param {{ view: string, id: string|null }} route
 * @param {object} context
 * @param {object[]} context.lists all lists (shopping and places, without the ones waiting for undo)
 * @param {string|null} context.listView remembered view of the lists tab
 * @param {string|null} context.pantryView remembered view of the Vorrat
 * @param {boolean} context.settled the sync is not starting or running (an unknown id will not arrive)
 * @param {boolean} context.landing the route was just opened (hashchange or start)
 * @returns {{ replace?: string, remember?: { tab: string, value: string } }}
 */
export function viewTarget(route, { lists = [], listView = null, pantryView = null, settled = true, landing = false } = {}) {
    const tab = switcherTab(route.view);
    if (!tab) return {};
    if (!route.id) {
        // `#/list` without an id: the lists.
        if (route.view === 'list') return { replace: viewHash(tab) };
        if (!landing) return {};
        const id = tab === 'lists'
            ? resolveView(listView, shoppingLists(lists), { single: true })
            : resolveView(pantryView, pantryLists(lists));

        return id ? { replace: viewHash(tab, id) } : {};
    }
    const list = lists.find((each) => each.id === route.id);
    if (!list) return settled ? { replace: viewHash(tab), remember: { tab, value: ALL } } : {};
    const own = isPantry(list) ? 'pantry' : 'lists';
    if (own !== tab) return { replace: viewHash(own, list.id), remember: { tab: own, value: list.id } };

    return { remember: { tab, value: list.id } };
}

// Sub pages of the settings: the settings keep where they were opened from. `offer-settings` («Aktionen»,
// also opened from the planner) is the parent of the offers page `offers`.
const SETTINGS_PAGES = ['products', 'units', 'stores', 'categories', 'install', 'offer-settings', 'offers'];

/** Former links to a section of the settings that is a sub page now (#/settings/offers → #/offer-settings). */
export function redirectedHash(hash) {
    return /^#\/settings\/offers(\/|$)/.test(hash ?? '') ? '#/offer-settings' : null;
}

/**
 * Where the back button of the settings leads after opening them from `from` (hash): a list, the
 * Vorrat or the planner they were opened from, the previous target when coming back from a sub page
 * (also the offers page and another section of the settings), else the lists.
 */
export function settingsBackFrom(from, current = '#/') {
    if (from.startsWith('#/list/') || from === '#/pantry' || from.startsWith('#/pantry/') || from === '#/planner') return from;
    if (from.startsWith('#/settings')) return current;
    if (SETTINGS_PAGES.some((page) => from.startsWith(`#/${page}`))) return current;

    return '#/';
}

/**
 * Where the back button of the offers page («Alle Aktionen») leads after opening it from `from` (hash): the planner
 * («Alle ansehen» of its offers chip) leads back to it, a page opened from the offers page (e.g. «Deine Region
 * wählen») keeps the previous target, everything else the offer settings («Aktionen für den Planer»).
 */
export function offersBackFrom(from, current = '#/offer-settings') {
    if (from === '#/planner') return '#/planner';
    if (from === '#/offer-settings' || from === '#/settings') return '#/offer-settings';
    if (SETTINGS_PAGES.some((page) => from.startsWith(`#/${page}`))) return current;

    return '#/offer-settings';
}

/**
 * Up in the structure (header back button, pages that are no tab): the manage pages → «Alle Listen»/«Alle Orte», the
 * offers page → the offer settings
 * («Aktionen für den Planer») or the planner it was opened from, sub pages → settings, settings → where they were
 * opened from, others → lists. Lists and places are views of their tabs and have no back button.
 *
 * @param {string} view route.view
 * @param {{ settingsBack?: string, offersBack?: string }} context
 */
export function backLinkFor(view, { settingsBack = '#/', offersBack = '#/offer-settings' } = {}) {
    // Manage pages: back to «Alle Listen» / «Alle Orte».
    if (manageTab(view)) return viewHash(manageTab(view));
    if (view === 'offers') return offersBack;
    if (SETTINGS_PAGES.includes(view)) return '#/settings';
    if (view === 'settings') return settingsBack;

    return '#/';
}

/**
 * Keeps the hashes visited in this browser tab in step with the history (app.js `navStack`).
 *
 * @param {string[]} stack hashes, the current one last
 * @param {string} hash the new current hash
 * @param {{ changed?: boolean, replacing?: boolean, pops?: number }} step `changed` false: start (new stack);
 *        `replacing`: location.replace; `pops`: history.go(-pops); otherwise back (the previous entry) or a push
 * @returns {string[]}
 */
export function nextStack(stack, hash, { changed = true, replacing = false, pops = 0 } = {}) {
    if (!changed || !stack.length) return [hash];
    if (replacing) return [...stack.slice(0, -1), hash];
    if (pops) return [...stack.slice(0, Math.max(1, stack.length - pops) - 1), hash];
    if (stack.at(-2) === hash) return stack.slice(0, -1);

    return [...stack, hash];
}

/**
 * How a tab (or a view of another tab) opens from the current page. Tabs are siblings with one history entry
 * each: within the same tab the view replaces the entry; the lists tab is the root: from it another tab is
 * pushed, from elsewhere the history goes back to the lists entry first (`pops`) and then pushes the target
 * (or replaces the lists entry with the target's list view), so back from any tab leads to the lists and then
 * out of the app. Without a lists entry in the history the current entry is replaced. From a manage page a view of
 * its tab goes back to the tab's entry below (if there is one) and replaces it, so the tab keeps one entry.
 *
 * @param {string[]} stack navStack (current hash last)
 * @param {string} target hash of a tab or a view (`#/`, `#/list/<id>`, `#/pantry/<id>`, `#/recipes` …)
 * @returns {{ pops: number, then: { hash: string, replace: boolean } | null }}
 */
export function tabStep(stack, target) {
    const current = stack.at(-1) ?? '#/';
    const tab = tabOfHash(target);
    const managed = manageTab(routeOf(current).view);
    if (managed && managed === tab) {
        const below = stack.at(-2);
        if (below !== undefined && tabOfHash(below) === tab) return { pops: 1, then: below === target ? null : { hash: target, replace: true } };

        return { pops: 0, then: { hash: target, replace: true } };
    }
    if (tab && tabOfHash(current) === tab) return { pops: 0, then: target === current ? null : { hash: target, replace: true } };
    const index = stack.findLastIndex((hash) => tabOfHash(hash) === 'lists');
    if (index === -1) return { pops: 0, then: { hash: target, replace: true } };
    const pops = stack.length - 1 - index;
    if (tab === 'lists') {
        // The landing hash (#/, tab bar) keeps the view of the lists entry; a list replaces it.
        const keep = target === '#/' || target === stack[index];

        return { pops, then: keep ? null : { hash: target, replace: true } };
    }

    return { pops, then: { hash: target, replace: false } };
}
