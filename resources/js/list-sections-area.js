import Alpine from 'alpinejs';
import { mergedAmount, parseItemInput, sameName } from './helpers.js';
import { listSections, sectionsEmptyState } from './list-sections.js';
import { isPantry } from './pantry.js';

// «Alle Listen» (#/, `allLists`) and «Alle Orte» (#/pantry, pantry-area.js) share one markup (`<x-list-sections>`)
// and this state: one section per list/place with its open items, a quick entry (input + «+», 44 px; same product
// open → merge or add anyway), the done (used up) items collapsed per section with «Erledigte entfernen» (undo), and
// a search over all sections. Reads and writes the local database only (works offline).

/**
 * State and actions of the sections. Spread into a component (`...listSectionsState(…)`): methods only, no getters
 * (spreading would evaluate them).
 *
 * @param {object} options
 * @param {(listId: string) => object[]} options.itemsOf items of a list (sorted, without hidden ones)
 * @param {() => string[]} options.units known units
 * @param {(listId: string, fields: object) => Promise<string>} options.addItem new item on a list
 * @param {(id: string, patch: object) => Promise<void>} options.updateItem
 * @param {(ids: string[]) => Promise<void>} options.removeItems
 * @param {() => boolean} [options.searchable] whether the search applies (only in «Alle …»)
 */
export function listSectionsState({ itemsOf, units, addItem, updateItem, removeItems, searchable = () => true }) {
    return {
        // Search over all sections (device only, not kept).
        sectionSearch: '',
        // Quick entry text per list: { listId: text }.
        sectionTexts: {},
        // Same product already open in the list: { listId, existing, parsed, merged }.
        sectionDuplicate: null,
        // Done (used up) items shown per list: { listId: true }.
        sectionDoneShown: {},

        /** Sections of the given lists (`listSections`), filtered by the search. */
        sectionsOf(lists) {
            return listSections(lists, itemsOf, this.sectionSearching() ? this.sectionSearch : '');
        },
        sectionSearching() {
            return searchable() && this.sectionSearch.trim() !== '';
        },
        /** Empty state instead of sections (`sectionsEmptyState`): 'none', 'nothing-found', 'missing' or null. */
        sectionEmpty(all = true) {
            return sectionsEmptyState({ entries: this.sectionEntries, sections: this.sections.length, searching: this.sectionSearching(), all });
        },
        sectionDoneVisible(listId) {
            return this.sectionSearching() || Boolean(this.sectionDoneShown[listId]);
        },
        toggleSectionDone(listId) {
            this.sectionDoneShown = { ...this.sectionDoneShown, [listId]: !this.sectionDoneShown[listId] };
        },

        /** Quick entry of a section: adds the item at the end, asks first when the product is open there already. */
        async addToSection(list) {
            const parsed = parseItemInput(this.sectionTexts[list.id] ?? '', units());
            if (!parsed.name) return;
            // Clear before awaiting, the next entry may already be typed.
            this.sectionTexts[list.id] = '';
            const existing = itemsOf(list.id).find((item) => !item.done && sameName(item.name, parsed.name));
            if (existing) {
                this.sectionDuplicate = { listId: list.id, existing, parsed, merged: mergedAmount(existing, parsed) };
                return;
            }
            this.sectionDuplicate = null;
            await addItem(list.id, parsed);
        },
        async addSectionDuplicate() {
            const { listId, parsed } = this.sectionDuplicate;
            this.sectionDuplicate = null;
            await addItem(listId, parsed);
        },
        async mergeSectionDuplicate() {
            const { existing, parsed, merged } = this.sectionDuplicate;
            this.sectionDuplicate = null;
            await updateItem(existing.id, { amount: merged, unit: existing.unit ?? parsed.unit });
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
