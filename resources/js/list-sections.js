// «Alle Listen» (#/) and «Alle Orte» (#/pantry) show the items of every shopping list resp. place, one section per
// list (like the Menüplan's groups): pure helpers, used by list-sections-area.js and tested in
// tests/js/list-sections.test.js.

import { normalizeName } from './helpers.js';

/** Whether an item name matches a search: every word, case and accents ignored. */
export function nameMatches(name, query) {
    const words = normalizeName(query).split(' ').filter(Boolean);
    const text = normalizeName(name);

    return words.every((word) => text.includes(word));
}

/**
 * One section per list (in the order given) with its open and done (in the Vorrat: used up) items. With a search
 * only the matching items and only the lists with a match; `openCount` always counts all open items.
 *
 * @param {object[]} lists shopping lists or places in the order shown
 * @param {(listId: string) => object[]} itemsOf items of a list (sorted by the list's item sort, without hidden ones)
 * @param {string} query search
 * @returns {{ list: object, open: object[], done: object[], openCount: number }[]}
 */
export function listSections(lists, itemsOf, query = '') {
    const searching = normalizeName(query) !== '';

    return lists
        .map((list) => {
            const items = itemsOf(list.id);
            const shown = searching ? items.filter((item) => nameMatches(item.name, query)) : items;

            return {
                list,
                open: shown.filter((item) => !item.done),
                done: shown.filter((item) => item.done),
                openCount: items.filter((item) => !item.done).length,
            };
        })
        .filter((section) => !searching || section.open.length || section.done.length);
}

/**
 * What the «Alle …» page shows instead of sections: `none` (no list/place yet), `nothing-found` (a search without
 * match), `missing` (a single place of the route unknown on this device), else null. One place (`all` false) can be
 * searched too (the magnifier bar): an existing place without match is `nothing-found`.
 *
 * @param {{ entries: number, sections: number, searching: boolean, all?: boolean, exists?: boolean }} state
 */
export function sectionsEmptyState({ entries, sections, searching, all = true, exists = true }) {
    if (!all) {
        if (sections) return null;

        return searching && exists ? 'nothing-found' : 'missing';
    }
    if (!entries) return 'none';
    if (searching && !sections) return 'nothing-found';

    return null;
}
