// First-level tabs and the "up" structure of the app shell (pure, used by app.js, tested).
// Lists (#/) and the Vorrat (#/pantry) are always tabs; the recipes (the recipe week plan) for every
// logged-in verified account, the week planner only with the assistant (/me `assistant`). Otherwise
// they are plain pages with a back button.

export const TABS = [
    { tab: 'lists', href: '#/', label: 'Lists' },
    { tab: 'pantry', href: '#/pantry', label: 'Pantry' },
    { tab: 'planner', href: '#/planner', label: 'Planner', assistant: true },
    { tab: 'recipes', href: '#/recipes', label: 'Recipes', account: true },
];

/**
 * Tabs shown in the header.
 *
 * @param {boolean} assistant the AI assistant is enabled (planner)
 * @param {boolean} account logged in and verified (recipes); the assistant implies it
 */
export function shownTabs(assistant, account = assistant) {
    return TABS.filter((entry) => (!entry.assistant || assistant) && (!entry.account || account || assistant));
}

/** Tab of a view (route.view), null if the view is no tab (it then gets a back button). */
export function tabOf(view, assistant, account = assistant) {
    return shownTabs(assistant, account).find((entry) => entry.tab === view)?.tab ?? null;
}

/** Tab a hash opens ('#/' = lists, '#/planner' = planner, also its former steps), null for other pages. */
export function tabOfHash(hash) {
    const view = (hash || '#/').split('/')[1] ?? '';

    return view === '' ? 'lists' : TABS.find((entry) => entry.tab === view)?.tab ?? null;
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
    if (from.startsWith('#/list/') || from === '#/pantry' || from === '#/planner') return from;
    if (from.startsWith('#/settings')) return current;
    if (SETTINGS_PAGES.some((page) => from.startsWith(`#/${page}`))) return current;

    return '#/';
}

/**
 * Up in the structure (header back button): the offers page → the offer settings («Aktionen»), sub pages →
 * settings, settings → where they were opened from, a place of the Vorrat → the Vorrat, others → lists.
 *
 * @param {string} view route.view
 * @param {{ settingsBack?: string, pantryList?: boolean }} context
 */
export function backLinkFor(view, { settingsBack = '#/', pantryList = false } = {}) {
    if (view === 'offers') return '#/offer-settings';
    if (SETTINGS_PAGES.includes(view)) return '#/settings';
    if (view === 'settings') return settingsBack;
    if (view === 'list' && pantryList) return '#/pantry';

    return '#/';
}
