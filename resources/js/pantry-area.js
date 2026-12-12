import Alpine from 'alpinejs';
import { mergedAmount, parseItemInput, sameName } from './helpers.js';
import {
    openPantryItems, pantryItemsToSave, pantryLists, placeSections, placeTarget, restockItem, restockTarget, shoppingLists,
} from './pantry.js';

// Vorrat area (#/pantry, partials/pantry.blade.php): all places (pantry lists) on one page with
// their open items, a quick entry per place, used up items (collapsed) with "Restock", a search
// over all places and new places. A place opens as list page (#/list/<id>) for renaming, sharing,
// sorting and deleting. Also owns the pantry actions used elsewhere: "Restock" from a row of a place
// (event `pantry-restock`) and "Save to pantry" of the week planner (event `pantry-save`), each
// with its dialog. Reads and writes the local database only (works offline).

// Shopping list a pantry item was last restocked to (device only): used without asking.
const RESTOCK_LIST_KEY = 'shoppinglist.restock-list';
// Place the planner saved into last (device only): used without asking.
const PLACE_KEY = 'shoppinglist.pantry-place';
const RESTOCK_EVENT = 'pantry-restock';
const SAVE_EVENT = 'pantry-save';

/** Open items of all places (planner "Take from pantry"), without rows waiting for undo. */
export function currentPantryItems() {
    const undo = Alpine.store('undo');
    const { lists, items } = Alpine.store('data');

    return openPantryItems(lists.filter((list) => !undo.hidden(list.id)), items.filter((item) => !undo.hidden(item.id)));
}

/** "Restock" of a pantry item (row action, list page or Vorrat). */
export function requestRestock(item) {
    window.dispatchEvent(new CustomEvent(RESTOCK_EVENT, { detail: { item: { ...item } } }));
}

/** Planner "Save to pantry": `entries` ({ name, amount }) into the last used place, otherwise asks. */
export function requestPantrySave(entries) {
    const plain = entries.map(({ name, amount }) => ({ name: String(name ?? ''), amount: amount ?? null }));
    window.dispatchEvent(new CustomEvent(SAVE_EVENT, { detail: { entries: plain } }));
}

/**
 * @param {object} options
 * @param {() => object[]} options.lists all lists (sorted like the overview)
 * @param {(listId: string) => object[]} options.itemsOf items of a list (sorted, without hidden ones)
 * @param {() => string[]} options.units known units
 * @param {(listId: string, fields: object) => Promise<string>} options.addItem new item on a list, returns its id
 * @param {(id: string, patch: object) => Promise<void>} options.updateItem
 * @param {(ids: string[]) => Promise<void>} options.removeItems
 * @param {(name: string, kind: string) => Promise<string>} options.createList new own list, returns its id
 */
export function pantryArea({ lists, itemsOf, units, addItem, updateItem, removeItems, createList }) {
    return {
        // Search over all places (device only, not kept).
        pantrySearch: '',
        newPlaceName: '',
        // Quick entry text per place: { placeId: text }.
        placeTexts: {},
        // Same product already open in the place: { placeId, existing, parsed, merged }.
        placeDuplicate: null,
        // Used up items shown per place: { placeId: true }.
        usedShown: {},
        // Pantry item to restock when the shopping list has to be picked or created (dialog).
        restocking: null,
        // Planner entries waiting for a place (dialog) and the name of a new one.
        pantrySaving: null,
        newSavePlace: '',

        init() {
            window.addEventListener(RESTOCK_EVENT, (event) => this.restock(event.detail.item));
            window.addEventListener(SAVE_EVENT, (event) => this.saveToPlace(event.detail.entries));
        },

        get places() {
            return pantryLists(lists());
        },
        get pantrySections() {
            return placeSections(this.places, itemsOf, this.pantrySearch);
        },
        get pantrySearching() {
            return this.pantrySearch.trim() !== '';
        },
        usedVisible(placeId) {
            return this.pantrySearching || Boolean(this.usedShown[placeId]);
        },
        toggleUsed(placeId) {
            this.usedShown = { ...this.usedShown, [placeId]: !this.usedShown[placeId] };
        },

        // ---- places

        async createPlace() {
            const name = this.newPlaceName.trim().slice(0, 255);
            if (!name) return;
            this.newPlaceName = '';
            await createList(name, 'pantry');
        },

        // ---- quick entry per place (like the list page: same product open → merge or add anyway)

        async addToPlace(place) {
            const parsed = parseItemInput(this.placeTexts[place.id] ?? '', units());
            if (!parsed.name) return;
            // Clear before awaiting, the next entry may already be typed.
            this.placeTexts[place.id] = '';
            const existing = itemsOf(place.id).find((item) => !item.done && sameName(item.name, parsed.name));
            if (existing) {
                this.placeDuplicate = { placeId: place.id, existing, parsed, merged: mergedAmount(existing, parsed) };
                return;
            }
            this.placeDuplicate = null;
            await addItem(place.id, parsed);
        },
        async addPlaceDuplicate() {
            const { placeId, parsed } = this.placeDuplicate;
            this.placeDuplicate = null;
            await addItem(placeId, parsed);
        },
        async mergePlaceDuplicate() {
            const { existing, parsed, merged } = this.placeDuplicate;
            this.placeDuplicate = null;
            await updateItem(existing.id, { amount: merged, unit: existing.unit ?? parsed.unit });
        },

        /** Deletes the used up items of a place, undoable. */
        clearUsed(section) {
            const ids = itemsOf(section.place.id).filter((item) => item.done).map((item) => item.id);
            if (!ids.length) return;
            Alpine.store('undo').schedule(ids, this.$t('Used up items deleted'), () => removeItems(ids));
        },

        // ---- restocking: a copy onto a shopping list, the pantry item is used up

        /** Restocks to the last used (or only) shopping list, otherwise asks for one (dialog). */
        restock(item) {
            const target = restockTarget(shoppingLists(lists()), localStorage.getItem(RESTOCK_LIST_KEY));
            if (target.action === 'add') return this.restockTo(item, target.list.id);
            this.restocking = item;
            this.$nextTick(() => this.$refs.restockDialog.showModal());
        },
        get restockLists() {
            return shoppingLists(lists());
        },

        /**
         * Copies the item (name, amount, unit, photo) onto the shopping list ('' = a new one) unless it
         * is open there already, and marks it used up in the pantry; undo removes the copy.
         */
        async restockTo(item, target) {
            if (this.restocking) this.$refs.restockDialog.close();
            const listId = target || await createList(this.$t('Shopping list'), 'shopping');
            localStorage.setItem(RESTOCK_LIST_KEY, listId);
            const listName = lists().find((list) => list.id === listId)?.name ?? this.$t('Shopping list');
            const open = itemsOf(listId).some((each) => !each.done && sameName(each.name, item.name));
            const copyId = open ? null : await addItem(listId, restockItem(item));
            const message = open
                ? this.$t('“:name” is already on “:list”', { name: item.name, list: listName })
                : this.$t('“:name” added to “:list”', { name: item.name, list: listName });
            Alpine.store('undo').schedule(item.id, message, async () => {
                if (!item.done) await updateItem(item.id, { done: true });
            }, copyId && (() => removeItems([copyId])));
        },

        // ---- week planner "Save to pantry": into the last used place, the only one, or a chosen/new one

        saveToPlace(entries) {
            if (!entries?.length) return;
            const target = placeTarget(this.places, localStorage.getItem(PLACE_KEY));
            if (target.action === 'add') return this.saveInto(target.list.id, entries);
            this.pantrySaving = entries;
            this.newSavePlace = '';
            this.$nextTick(() => this.$refs.placeDialog.showModal());
        },

        /** Saves the entries into a place ('' = a new one named in the dialog); names open there are skipped. */
        async saveInto(placeId, entries = this.pantrySaving) {
            let id = placeId;
            if (!id) {
                const name = this.newSavePlace.trim().slice(0, 255);
                if (!name) return;
                id = await createList(name, 'pantry');
            }
            if (this.pantrySaving) this.$refs.placeDialog.close();
            localStorage.setItem(PLACE_KEY, id);
            const added = pantryItemsToSave(entries ?? [], itemsOf(id), units());
            for (const fields of added) await addItem(id, fields);
            const list = lists().find((each) => each.id === id)?.name ?? (this.newSavePlace.trim() || this.$t('Pantry'));
            Alpine.store('notice').show(this.$t(':count saved to “:list”', { count: added.length, list }));
        },
    };
}
