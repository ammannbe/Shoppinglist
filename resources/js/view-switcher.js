// View switcher (`<x-view-switcher>`): a native select on top of a tab page with the views of the tab (a leading
// option like «Alle Listen», then the entries) and actions as trailing options («Neue Liste …»), plus a «…» menu
// for the shown entry. Used by the lists (#/), the Vorrat (#/pantry) and the Menüplan (#/recipes). Choosing an
// action runs it and keeps the shown view selected.

// Prefix of the option values of actions (views are ids or `all`).
export const ACTION_PREFIX = '__action:';

/**
 * Options of the select: the views, then the actions. A current value missing from the views (e.g. a list
 * not synced yet) gets an empty placeholder, so the select does not show another view as chosen.
 *
 * @param {{ value: string, label: string }[]} views
 * @param {{ id: string, label: string }[]} actions
 * @param {string} current
 * @returns {{ value: string, label: string, action?: boolean, placeholder?: boolean }[]}
 */
export function switcherOptions(views, actions = [], current = '') {
    const missing = current !== '' && !views.some((view) => view.value === current);

    return [
        ...(missing ? [{ value: current, label: '–', placeholder: true }] : []),
        ...views,
        ...actions.map((action) => ({ value: `${ACTION_PREFIX}${action.id}`, label: action.label, action: true })),
    ];
}

/**
 * What a chosen option means: `{ action }` (run it, the shown view stays) or `{ view }` (switch to it; null
 * when the shown view or a placeholder was chosen again).
 */
export function switcherChoice(value, actions = [], current = '') {
    if (String(value).startsWith(ACTION_PREFIX)) {
        const id = String(value).slice(ACTION_PREFIX.length);

        return { action: actions.find((action) => action.id === id) ?? null, view: null };
    }

    return { action: null, view: value === current ? null : value };
}

/**
 * Alpine component of `<x-view-switcher>`; the options are functions evaluated in the page's scope.
 *
 * @param {object} options
 * @param {() => string|null} options.value shown view
 * @param {() => { value: string, label: string }[]} options.views
 * @param {() => { id: string, label: string, run: () => void }[]} options.actions trailing options
 * @param {(view: string) => void} options.choose switches the view
 * @param {() => object[]} options.menu actions of the «…» menu (empty: no button)
 * @param {() => string} options.shared line below («Geteilt mit …»), empty: none
 */
export function viewSwitcher({ value, views, actions = () => [], choose, menu = () => [], shared = () => '' }) {
    return {
        get current() {
            return value() ?? '';
        },
        get switcherOptions() {
            return switcherOptions(views(), actions(), this.current);
        },
        get menuActions() {
            return menu() ?? [];
        },
        get sharedText() {
            return shared() ?? '';
        },
        changed(event) {
            const current = this.current;
            const { action, view } = switcherChoice(event.target.value, actions(), current);
            if (action || !view) event.target.value = current;
            if (action) action.run();
            else if (view) choose(view);
        },
    };
}
