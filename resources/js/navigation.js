// First-level tabs and the "up" structure of the app shell (pure, used by app.js, tested).
// Lists (#/) and the Vorrat (#/pantry) are always tabs; the week planner and the recipes only
// with the assistant (/me `assistant`), without it they are plain pages with a back button.

export const TABS = [
    { tab: 'lists', href: '#/', label: 'Lists' },
    { tab: 'pantry', href: '#/pantry', label: 'Pantry' },
    { tab: 'planner', href: '#/planner', label: 'Planner', assistant: true },
    { tab: 'recipes', href: '#/recipes', label: 'Recipes', assistant: true },
];

/** Tabs shown in the header. */
export function shownTabs(assistant) {
    return TABS.filter((entry) => assistant || !entry.assistant);
}

/** Tab of a view (route.view), null if the view is no tab (it then gets a back button). */
export function tabOf(view, assistant) {
    return shownTabs(assistant).find((entry) => entry.tab === view)?.tab ?? null;
}

/** Tab a hash opens ('#/' = lists, '#/planner/offers' = planner), null for other pages. */
export function tabOfHash(hash) {
    const view = (hash || '#/').split('/')[1] ?? '';

    return view === '' ? 'lists' : TABS.find((entry) => entry.tab === view)?.tab ?? null;
}

// Sub pages of the settings: the settings keep where they were opened from.
const SETTINGS_PAGES = ['products', 'units', 'stores', 'categories', 'install'];

/**
 * Where the back button of the settings leads after opening them from `from` (hash): a list or the
 * Vorrat they were opened from, the previous target when coming back from a sub page, else the lists.
 */
export function settingsBackFrom(from, current = '#/') {
    if (from.startsWith('#/list/') || from === '#/pantry') return from;
    if (SETTINGS_PAGES.some((page) => from.startsWith(`#/${page}`))) return current;

    return '#/';
}

/**
 * Up in the structure (header back button): sub pages → settings, settings → where they were
 * opened from, a place of the Vorrat → the Vorrat, offers → planner step 1, others → lists.
 *
 * @param {string} view route.view
 * @param {{ settingsBack?: string, pantryList?: boolean }} context
 */
export function backLinkFor(view, { settingsBack = '#/', pantryList = false } = {}) {
    if (SETTINGS_PAGES.includes(view)) return '#/settings';
    if (view === 'offers') return '#/planner/offers';
    if (view === 'settings') return settingsBack;
    if (view === 'list' && pantryList) return '#/pantry';

    return '#/';
}
