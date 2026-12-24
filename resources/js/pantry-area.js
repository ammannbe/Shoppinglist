import Alpine from 'alpinejs';
import { createApi, HttpError } from './api.js';
import { sameName } from './helpers.js';
import { prepareForAi } from './image.js';
import { offlineTips } from './offline-tip.js';
import { listSectionsState } from './list-sections-area.js';
import { inventoryArea } from './inventory-area.js';
import { pantryScanArea } from './pantry-scan-area.js';
import { pauseScanner, resumeScanner } from './scanner/scan-dialog.js';
import { ALL } from './navigation.js';
import { STORED_KEY } from './checkoff-hint.js';
import {
    openPantryItems, pantryItemsToSave, pantryLists, placeTarget, restockItem, restockTarget, shoppingLists, storeActions, storePlan,
} from './pantry.js';

// Vorrat area (#/pantry, partials/pantry.blade.php): the switcher on top shows «Alle Orte» (#/pantry: all places
// (pantry lists) with their open items, a «+» per place (quick add composer), used up items (collapsed) with "Restock" and a search
// over all places; the same markup and state as «Alle Listen», `<x-list-sections>` + list-sections-area.js; «…» →
// «Orte verwalten» #/pantry/manage) or one place (#/pantry/<id>: sorting and dragging, open and used
// up items; its «…» with rename, share, delete in the switcher). The view is remembered per device
// (shoppinglist.pantry-view, navigation.js). Also owns "Restock" from a row of a place (event `pantry-restock`, also used on
// a place shown alone) with its dialog, and «Aus Foto erfassen» (AI assistant only, the camera icon of the quick add
// composer, <x-quick-add kind="pantry">): photos of the fridge or pantry are read by POST /planner/pantry and the
// recognized items saved into that place. Reads and writes the local database only (works offline), except
// the photos. The scan button next to the switcher (camera scan dialog, continuous) and keyboard-wedge scans in the
// Vorrat store or use up products by their codes: pantry-scan-area.js (mixin) + scanner/pantry-scan.js; the Inventur
// («Inventur starten» in the «…» of a place and of «Alle Orte»): inventory-area.js (mixin) + scanner/inventory.js.
// «In den Vorrat» of the shopping lists' «Erledigt» hint (checkoff-hint.js, event `pantry-store`): `storeBought`.

// Shopping list a pantry item was last restocked to (device only): used without asking.
const RESTOCK_LIST_KEY = 'shoppinglist.restock-list';
// Place photos were saved into last (device only): the choice of the dialog starts there.
const PLACE_KEY = 'shoppinglist.pantry-place';
const RESTOCK_EVENT = 'pantry-restock';
const STORE_EVENT = 'pantry-store';
const api = createApi();

/** Open items of all places (the planner considers them), without rows waiting for undo. */
export function currentPantryItems() {
    const undo = Alpine.store('undo');
    const { lists, items } = Alpine.store('data');

    return openPantryItems(lists.filter((list) => !undo.hidden(list.id)), items.filter((item) => !undo.hidden(item.id)));
}

/** "Restock" of a pantry item (row action in the Vorrat). */
export function requestRestock(item) {
    window.dispatchEvent(new CustomEvent(RESTOCK_EVENT, { detail: { item: { ...item } } }));
}

/** «In den Vorrat» of items ticked off on a shopping list (checkoff-hint.js). */
export function requestStore(items) {
    window.dispatchEvent(new CustomEvent(STORE_EVENT, { detail: { items: items.map((item) => ({ ...item })) } }));
}

/** Recognized entries as plain values (no Alpine proxies, RxDB clones what it stores). */
function plain(entries) {
    return entries.map(({ name, amount }) => ({ name: String(name ?? ''), amount: amount ?? null }));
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
 * @param {(id: string) => Promise<object|null>} [options.getItem] the current item from the database (Inventur apply/undo)
 * @param {(listId: string, removedIds: string[]) => Promise<void>} [options.removeList] removes a list the Inventur
 *        created for its restock copies while unused (undo, rollback)
 * @param {() => string|null} [options.view] id of the place shown alone (#/pantry/<id>), null = «Alle Orte»
 * @param {object} [options.scan] what the Vorrat scan needs besides (pantry-scan-area.js): products, addCode,
 *        setCategory, categoryOf, amountText
 */
export function pantryArea({
    lists, itemsOf, units, addItem, updateItem, removeItems, createList, getItem = async () => null, removeList = async () => {}, view = () => null, shown = () => true, scan = {},
}) {
    // Resolves the restock list asked for by a scan (askRestockList): the id, '' for a new list, null when closed.
    let restockResolve = null;
    // Resolves the place asked for by «In den Vorrat» (askPlace): the id (a new place is created first), null when closed.
    let placeResolve = null;

    return {
        // Sections, used up items and the search (only in «Alle Orte»), shared with «Alle Listen».
        ...listSectionsState({ itemsOf, removeItems, searchable: () => !view() }),
        // Scan button and keyboard-wedge scans of the Vorrat («Einlagern», «Aufbrauchen», «+ Nachkaufen»).
        ...pantryScanArea({ lists, itemsOf, addItem, updateItem, removeItems, view, ...scan }),
        // Inventur («Inventur starten» in the «…» of a place and of «Alle Orte»): inventory-area.js + scanner/inventory.js.
        ...inventoryArea({
            addItem, updateItem, removeItems, getItem, createList, removeList, amountText: scan.amountText, chooseProduct: scan.chooseProduct,
        }),
        // Pantry item to restock when the shopping list has to be picked or created (dialog).
        restocking: null,
        // Recognized entries waiting for a place (dialog) and the name of a new one.
        pantrySaving: null,
        newSavePlace: '',
        // «In den Vorrat»: names of the bought items waiting for a place (the same dialog), null without.
        placeAsk: null,
        // «Aus Foto erfassen» (camera icon of the composer): id of the place whose photos are read (POST /planner/pantry),
        // and the error with its place ({ placeId, message }).
        photoBusy: null,
        photoError: null,
        // Offline: the camera icons are greyed out, a tap shows the tooltip (<x-offline-tip key="photo-<place id>">).
        ...offlineTips(),

        init() {
            window.addEventListener(RESTOCK_EVENT, (event) => this.restock(event.detail.item));
            window.addEventListener(STORE_EVENT, (event) => this.storeBought(event.detail.items));
            this.initPantryScan();
            this.initInventory();
            this.watchOfflineTip();
        },

        /** Tap on the camera icon of a place: offline (or busy) no file picker, offline the tooltip (reading needs the AI). */
        photoPicked(event, place) {
            if (this.photoBusy) {
                event.preventDefault();
                return;
            }
            if (!this.requireOnline(`photo-${place.id}`)) event.preventDefault();
        },

        /** Error of «Aus Foto erfassen» of a place, null without one. */
        photoErrorOf(placeId) {
            return this.photoError?.placeId === placeId ? this.photoError.message : null;
        },

        get places() {
            return pantryLists(lists());
        },
        /** Places of the save dialog: the one used last first. */
        get savePlaces() {
            const last = localStorage.getItem(PLACE_KEY);

            return [...this.places].sort((a, b) => (b.id === last) - (a.id === last));
        },
        /** Place shown alone (#/pantry/<id>), null in «Alle Orte». */
        get shownPlace() {
            const id = view();

            return id ? this.places.find((place) => place.id === id) ?? null : null;
        },
        /** «Alle Orte» (also while a place of the route is unknown, until the fallback). */
        get allPlaces() {
            return !view();
        },
        /** Options of the switcher: «Alle Orte» and every place with its open count. */
        get placeViewOptions() {
            return [
                { value: ALL, label: this.$t('All places') },
                ...this.places.map((place) => ({ value: place.id, label: `${place.name} (${itemsOf(place.id).filter((item) => !item.done).length})` })),
            ];
        },
        /** Sections: every place in «Alle Orte» (filtered by the search), the shown place alone in its view. */
        get sections() {
            // A hidden view builds no rows (app start).
            if (!shown()) return [];
            if (view()) return this.shownPlace ? this.sectionsOf([this.shownPlace]) : [];

            return this.sectionsOf(this.places);
        },
        get sectionEntries() {
            return this.places.length;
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

        /** A list of the restock dialog: the scan waiting for it gets it, otherwise the item is restocked there. */
        restockPick(target) {
            if (restockResolve) {
                const resolve = restockResolve;
                restockResolve = null;
                this.$refs.restockDialog.close();
                resolve(target);
                return;
            }
            this.restockTo(this.restocking, target);
        },
        /** The restock dialog closed: a scan waiting for a list gets none. */
        restockClosed() {
            this.restocking = null;
            if (!restockResolve) return;
            const resolve = restockResolve;
            restockResolve = null;
            resolve(null);
        },

        /**
         * The shopping list a scanned item is restocked to: the last used or only one, otherwise asked in the restock
         * dialog (the camera pauses); '' = a new list (chosen there, never created silently), null = closed.
         */
        restockListFor(item) {
            const target = restockTarget(shoppingLists(lists()), localStorage.getItem(RESTOCK_LIST_KEY));
            if (target.action === 'add') return Promise.resolve(target.list.id);
            pauseScanner();

            return new Promise((resolve) => {
                restockResolve = (listId) => {
                    resumeScanner();
                    resolve(listId);
                };
                this.restocking = item;
                this.$nextTick(() => this.$refs.restockDialog.showModal());
            });
        },

        /**
         * Copies the item (name, amount, unit, photo) onto the shopping list ('' = a new one) unless it is open there
         * already; remembers the list. Returns { listId, list (name), open, copyId }.
         */
        async restockCopy(item, target) {
            const listId = target || await createList(this.$t('Shopping list'), 'shopping');
            localStorage.setItem(RESTOCK_LIST_KEY, listId);
            const list = lists().find((each) => each.id === listId)?.name ?? this.$t('Shopping list');
            const open = itemsOf(listId).some((each) => !each.done && sameName(each.name, item.name));
            const copyId = open ? null : await addItem(listId, restockItem(item));

            return { listId, list, open, copyId };
        },

        /**
         * Copies the item onto the shopping list ('' = a new one) unless it is open there already (restockCopy), and
         * marks it used up in the pantry; undo removes the copy.
         */
        async restockTo(item, target) {
            if (this.restocking) this.$refs.restockDialog.close();
            const { list: listName, open, copyId } = await this.restockCopy(item, target);
            const message = open
                ? this.$t('“:name” is already on “:list”', { name: item.name, list: listName })
                : this.$t('“:name” added to “:list”', { name: item.name, list: listName });
            Alpine.store('undo').schedule(item.id, message, async () => {
                if (!item.done) await updateItem(item.id, { done: true });
            }, copyId && (() => removeItems([copyId])));
        },

        // ---- «Aus Foto erfassen»: the AI reads the photos, the items go into a place

        /** Photos of the fridge, freezer or pantry (max. 6): the recognized items are saved into this place (no dialog). */
        async readPhotos(event, place) {
            const files = [...event.target.files].slice(0, 6);
            event.target.value = '';
            if (!files.length || this.photoBusy) return;
            this.photoError = null;
            const fail = (message) => { this.photoError = { placeId: place.id, message }; };
            if (!navigator.onLine) {
                fail(this.$t('This needs an internet connection.'));
                return;
            }
            this.photoBusy = place.id;
            try {
                const form = new FormData();
                for (const file of files) form.append('photos[]', await prepareForAi(file), file.name);
                const { items } = await api.post('/planner/pantry', form);
                if (!items?.length) {
                    fail(this.$t('Nothing recognized on the photos.'));
                    return;
                }
                // The place may have been deleted meanwhile (another device): then ask for one.
                if (this.places.some((each) => each.id === place.id)) await this.saveInto(place.id, plain(items));
                else this.saveToPlace(items, { ask: true });
            } catch (error) {
                fail(error instanceof HttpError
                    ? (error.status === 429 ? this.$t('Too many requests. Please try again later.') : error.body?.message ?? error.message)
                    : this.$t('This needs an internet connection.'));
            } finally {
                this.photoBusy = null;
            }
        },

        /**
         * Entries into a place: the only one directly; otherwise (or without one) the dialog to pick one,
         * the last used one first, or to name a new one. `ask` false: also the last used one directly.
         */
        saveToPlace(entries, { ask = false } = {}) {
            if (!entries?.length) return;
            const target = placeTarget(this.places, ask ? null : localStorage.getItem(PLACE_KEY));
            if (target.action === 'add') return this.saveInto(target.list.id, plain(entries));
            this.pantrySaving = plain(entries);
            this.newSavePlace = '';
            this.$nextTick(() => this.$refs.placeDialog.showModal());
        },

        // ---- «In den Vorrat»: items ticked off on a shopping list go into a place (the list keeps them done)

        /**
         * Stores the bought items: each into its usual place, else the last used or only place, else the place dialog
         * asks once (for the ones without place); then one undoable toast. Reads and writes RxDB only (offline).
         */
        async storeBought(bought) {
            if (!bought?.length) return;
            const places = this.places;
            const pantryItems = places.flatMap((place) => itemsOf(place.id));
            let placements = storePlan(bought, { places, pantryItems, lastId: localStorage.getItem(PLACE_KEY) });
            const missing = placements.filter((placement) => !placement.placeId);
            if (missing.length) {
                const chosen = await this.askPlace(missing.map((placement) => placement.item.name));
                if (!chosen) placements = placements.filter((placement) => placement.placeId);
                else placements = placements.map((placement) => (placement.placeId ? placement : { ...placement, placeId: chosen }));
            }
            const actions = storeActions(placements, pantryItems);
            if (!actions.length) return;
            const updates = [];
            const added = [];
            for (const action of actions) {
                if (action.kind === 'add') {
                    added.push(await addItem(action.placeId, action.fields));
                } else {
                    await updateItem(action.id, action.patch);
                    updates.push(action);
                }
            }
            Alpine.store('undo').schedule([], this.storedMessage(placements), async () => {}, async () => {
                for (const action of updates) await updateItem(action.id, action.before);
                if (added.length) await removeItems(added);
            }, { key: STORED_KEY });
        },

        /** ««Milch» in «Kühlschrank» eingeräumt», «3 Artikel in «Kühlschrank» eingeräumt» or (several places) «… in den Vorrat …». */
        storedMessage(placements) {
            const placeIds = [...new Set(placements.map((placement) => placement.placeId))];
            // A place just named in the dialog may not be in the lists yet.
            const place = placeIds.length === 1 ? lists().find((each) => each.id === placeIds[0])?.name ?? (this.newSavePlace.trim() || null) : null;
            if (placements.length === 1 && place) return this.$t('“:name” added to “:place”', { name: placements[0].item.name, place });
            if (place) return this.$t(':count items added to “:place”', { count: placements.length, place });

            return this.$t(':count items added to the pantry', { count: placements.length });
        },

        /** The place dialog for «In den Vorrat»: resolves with the chosen (or newly named) place, null when closed. */
        askPlace(names) {
            return new Promise((resolve) => {
                placeResolve = resolve;
                this.placeAsk = { names };
                this.newSavePlace = '';
                this.$nextTick(() => this.$refs.placeDialog.showModal());
            });
        },

        /** A place of the dialog ('' = the new one named there): «In den Vorrat» gets it, otherwise the photos' entries go there. */
        async placeChosen(placeId) {
            if (!placeResolve) return this.saveInto(placeId);
            let id = placeId;
            if (!id) {
                const name = this.newSavePlace.trim().slice(0, 255);
                if (!name) return;
                id = await createList(name, 'pantry');
            }
            localStorage.setItem(PLACE_KEY, id);
            const resolve = placeResolve;
            placeResolve = null;
            this.$refs.placeDialog.close();
            resolve(id);
        },

        /** The place dialog closed: «In den Vorrat» waiting for a place gets none. */
        placeClosed() {
            this.pantrySaving = null;
            this.placeAsk = null;
            if (!placeResolve) return;
            const resolve = placeResolve;
            placeResolve = null;
            resolve(null);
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
