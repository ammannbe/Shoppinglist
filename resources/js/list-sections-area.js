import Alpine from 'alpinejs';
import { listSections, sectionsEmptyState } from './list-sections.js';
import { isPantry } from './pantry.js';

// «Alle Listen» (#/, `allLists`) and «Alle Orte» (#/pantry, pantry-area.js) share one markup (`<x-list-sections>`)
// and this state: one section per list/place with its open items (adding: the «+» of the section opens the quick add
// composer for that list, <x-quick-add>), the done (used up) items collapsed per section with «Erledigte entfernen»
// (undo), and a search over all sections (the magnifier left of the «+» opens the search bar of the app shell,
// item-search.js; no field on top). Reads and writes the local database only (works offline).

/**
 * State and actions of the sections. Spread into a component (`...listSectionsState(…)`): methods only, no getters
 * (spreading would evaluate them).
 *
 * @param {object} options
 * @param {(listId: string) => object[]} options.itemsOf items of a list (sorted, without hidden ones)
 * @param {(ids: string[]) => Promise<void>} options.removeItems
 * @param {() => string} [options.query] the search to apply: the magnifier bar's (item-search.js), '' without one
 */
export function listSectionsState({ itemsOf, removeItems, query = () => '' }) {
    return {
        // Done (used up) items shown per list: { listId: true }.
        sectionDoneShown: {},

        /** Sections of the given lists (`listSections`), filtered by the search. */
        sectionsOf(lists) {
            return listSections(lists, itemsOf, this.sectionQuery());
        },
        /** The search applied: the magnifier bar's, in «Alle …» and in one place (`query`). */
        sectionQuery() {
            return String(query() ?? '');
        },
        sectionSearching() {
            return this.sectionQuery().trim() !== '';
        },
        /** Empty state instead of sections (`sectionsEmptyState`): 'none', 'nothing-found', 'missing' or null. */
        sectionEmpty(all = true) {
            return sectionsEmptyState({
                entries: this.sectionEntries, sections: this.sections.length, searching: this.sectionSearching(), all,
                exists: this.sectionTargetExists ? this.sectionTargetExists() : true,
            });
        },
        sectionDoneVisible(listId) {
            return this.sectionSearching() || Boolean(this.sectionDoneShown[listId]);
        },
        toggleSectionDone(listId) {
            this.sectionDoneShown = { ...this.sectionDoneShown, [listId]: !this.sectionDoneShown[listId] };
        },

        /** Deletes the done (used up) items of a section's list, undoable. */
        clearSectionDone(section) {
            const ids = itemsOf(section.list.id).filter((item) => item.done).map((item) => item.id);
            if (!ids.length) return;
            const message = isPantry(section.list) ? this.$t('Used up items deleted') : this.$t('Done items deleted');
            Alpine.store('undo').schedule(ids, message, () => removeItems(ids));
        },
    };
}

/**
 * «Alle Listen» (#/): the items of every shopping list, one section per list in the user's list order.
 *
 * @param {object} options as listSectionsState, plus
 * @param {() => object[]} options.lists shopping lists in the order shown
 * @param {() => boolean} [options.shown] whether «Alle Listen» is the current view
 */
export function allLists({ lists, shown = () => true, ...options }) {
    return {
        ...listSectionsState(options),
        get sections() {
            // A hidden view builds no rows (app start).
            return shown() ? this.sectionsOf(lists()) : [];
        },
        get sectionEntries() {
            return lists().length;
        },
    };
}
