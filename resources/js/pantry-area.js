import Alpine from 'alpinejs';
import { createApi, HttpError } from './api.js';
import { mergedAmount, parseItemInput, sameName } from './helpers.js';
import { prepareForAi } from './image.js';
import {
    openPantryItems, pantryItemsToSave, pantryLists, placeSections, placeTarget, restockItem, restockTarget, shoppingLists,
} from './pantry.js';

// Vorrat area (#/pantry, partials/pantry.blade.php): all places (pantry lists) on one page with
// their open items, a quick entry per place, used up items (collapsed) with "Restock", a search
// over all places and new places. A place opens as list page (#/list/<id>) for renaming, sharing,
// sorting and deleting. Also owns "Restock" from a row of a place (event `pantry-restock`, also used on
// the list page) with its dialog, and «Aus Foto erfassen» (AI assistant only): photos of the fridge or
// pantry are read by POST /planner/pantry and the recognized items saved into a place (dialog unless
// there is exactly one). Reads and writes the local database only (works offline), except the photos.

// Shopping list a pantry item was last restocked to (device only): used without asking.
const RESTOCK_LIST_KEY = 'shoppinglist.restock-list';
// Place photos were saved into last (device only): the choice of the dialog starts there.
const PLACE_KEY = 'shoppinglist.pantry-place';
const RESTOCK_EVENT = 'pantry-restock';
const api = createApi();

/** Open items of all places (the planner considers them), without rows waiting for undo. */
export function currentPantryItems() {
    const undo = Alpine.store('undo');
    const { lists, items } = Alpine.store('data');

    return openPantryItems(lists.filter((list) => !undo.hidden(list.id)), items.filter((item) => !undo.hidden(item.id)));
}

/** "Restock" of a pantry item (row action, list page or Vorrat). */
export function requestRestock(item) {
    window.dispatchEvent(new CustomEvent(RESTOCK_EVENT, { detail: { item: { ...item } } }));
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
        // Recognized entries waiting for a place (dialog) and the name of a new one.
        pantrySaving: null,
        newSavePlace: '',
        // «Aus Foto erfassen»: reading the photos (POST /planner/pantry) and its error.
        photoBusy: false,
        photoError: null,

        init() {
            window.addEventListener(RESTOCK_EVENT, (event) => this.restock(event.detail.item));
        },

        get places() {
            return pantryLists(lists());
        },
        /** Places of the save dialog: the one used last first. */
        get savePlaces() {
            const last = localStorage.getItem(PLACE_KEY);

            return [...this.places].sort((a, b) => (b.id === last) - (a.id === last));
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

        // ---- «Aus Foto erfassen»: the AI reads the photos, the items go into a place

        /** Photos of the fridge, freezer or pantry (max. 6): the recognized items are saved into a place. */
        async readPhotos(event) {
            const files = [...event.target.files].slice(0, 6);
            event.target.value = '';
            if (!files.length || this.photoBusy) return;
            this.photoError = null;
            if (!navigator.onLine) {
                this.photoError = this.$t('This needs an internet connection.');
                return;
            }
            this.photoBusy = true;
            try {
                const form = new FormData();
                for (const file of files) form.append('photos[]', await prepareForAi(file), file.name);
                const { items } = await api.post('/planner/pantry', form);
                if (!items?.length) {
                    this.photoError = this.$t('Nothing recognized on the photos.');
                    return;
                }
                this.saveToPlace(items, { ask: true });
            } catch (error) {
                this.photoError = error instanceof HttpError
                    ? (error.status === 429 ? this.$t('Too many requests. Please try again later.') : error.body?.message ?? error.message)
                    : this.$t('This needs an internet connection.');
            } finally {
                this.photoBusy = false;
            }
        },

        /**
         * Entries into a place: the only one directly; otherwise (or without one) the dialog to pick one,
         * the last used one first, or to name a new one. `ask` false: also the last used one directly.
         */
        saveToPlace(entries, { ask = false } = {}) {
            if (!entries?.length) return;
            const plain = entries.map(({ name, amount }) => ({ name: String(name ?? ''), amount: amount ?? null }));
            const target = placeTarget(this.places, ask ? null : localStorage.getItem(PLACE_KEY));
            if (target.action === 'add') return this.saveInto(target.list.id, plain);
            this.pantrySaving = plain;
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
