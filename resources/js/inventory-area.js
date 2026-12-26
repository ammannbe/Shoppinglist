import Alpine from 'alpinejs';
import { displayCode } from './barcodes.js';
import { closeDialogThen } from './layers.js';
import { nameHasCode, scanLookup } from './product-codes-area.js';
import { openScanner } from './scanner/scan-dialog.js';
import { scanPlace } from './scanner/pantry-scan.js';
import {
    addUnknown, ALL_PLACES, countOf, countScan, INVENTORY_CAMERA_KEY, INVENTORY_KEY, INVENTORY_SCOPE_KEY, inventoryDiff, inventoryScope,
    applyInventory, inventoryWrites, newInventory, parseInventory, removeUnknown, restockState, setAllRestock, setChoice, writesCount,
} from './scanner/inventory.js';
import { parseVoiceSession, sessionHasContent, VOICE_KEY } from './voice/session.js';

// Inventur (docs/barcode-scanning-plan.md 4.7, decisions 5 and 6; phase 5). Mixin of `pantryArea` (pantry-area.js,
// methods and plain state only), next to the Vorrat scan (pantry-scan-area.js, whose result rows, «Neues Produkt»
// dialog and restock path it reuses). Entry: «Inventur starten» in the «…» of a place (scope: that place) and of
// «Alle Orte» (scope: the last one chosen there, `INVENTORY_SCOPE_KEY`, else «Alle Orte»); an open session makes it
// «Inventur fortsetzen» with «Inventur verwerfen» next to it (discards the stored session without opening the dialog,
// undo toast; the Vorrat stays untouched); the same for a voice Inventur kept on the device. The scan dialog runs continuous in the session's scope (changeable on top), with «Kamera aus»
// for keyboard-wedge scanners (the dialog's code field takes their scans), the result view (Gefunden / Neu / Fehlt /
// unknown codes, inventory.js `inventoryDiff`) and the footer «Später weiter» / «Inventur abschliessen»; «Inventur
// verwerfen» in its «…». The session lives in localStorage only (`INVENTORY_KEY`): it survives reloads and closing the
// dialog; nothing is written to the Vorrat before «Inventur abschliessen», which applies everything with one undo
// (every touched item restored, created items and restock copies removed, the session back). Shared places: normal
// item writes, the last apply wins per item (no locking). Local only (RxDB + localStorage), works offline.

const PLACE_KEY = 'shoppinglist.pantry-place';
// Account of the device (app.js): the session belongs to it (scanner/inventory.js `parseInventory`).
const OWNER_KEY = 'shoppinglist.owner';
const UNDO_DELAY = 8000;

function stored(key) {
    try {
        return localStorage.getItem(key);
    } catch {
        return null;
    }
}

function store(key, value) {
    try {
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
    } catch {
        // Private mode: kept for this page only.
    }
}

const scanDialogElement = () => document.querySelector('dialog[data-scan-dialog]');

/**
 * @param {object} options
 * @param {(listId: string, fields: object) => Promise<string>} options.addItem
 * @param {(id: string, patch: object) => Promise<void>} options.updateItem
 * @param {(ids: string[]) => Promise<void>} options.removeItems
 * @param {(id: string) => Promise<object|null>} options.getItem the current item (plain, from the database), null when gone
 * @param {(name: string, kind: string) => Promise<string>} options.createList new own list, returns its id
 * @param {(listId: string, removedIds: string[]) => Promise<void>} options.removeList removes a list the apply created
 *        while it is unused (scanner/inventory.js `listUnused`)
 * @param {(item: object) => string} [options.amountText]
 * @param {(request: { lookup: object }) => Promise<{ name: string }|null>} [options.chooseProduct] «Welches Produkt?»
 */
export function inventoryArea({
    addItem, updateItem, removeItems, getItem, createList, removeList, amountText = () => '', chooseProduct = async () => null,
}) {
    let queue = Promise.resolve();
    let memo = { key: null, value: null };

    return {
        // The open Inventur of this device (mirror of localStorage), null without one.
        inventory: null,
        inventoryBusy: false,
        inventoryError: '',

        initInventory() {
            const json = stored(INVENTORY_KEY);
            this.inventory = parseInventory(json, stored(OWNER_KEY));
            // A session of another account (shared device, left behind by an older version): gone for good.
            if (json !== null && !this.inventory) store(INVENTORY_KEY, null);
            // Another tab of this device changed it.
            window.addEventListener('storage', (event) => {
                if (event.key === INVENTORY_KEY) this.inventory = parseInventory(event.newValue, stored(OWNER_KEY));
            });
        },

        /** Stores the session (null removes it). */
        saveInventory(session) {
            this.inventory = session;
            this.inventoryError = '';
            store(INVENTORY_KEY, session ? JSON.stringify(session) : null);
        },

        /** «Inventur starten» / «Inventur fortsetzen» of a «…» menu (`placeId` null: «Alle Orte»). */
        inventoryMenuAction(placeId = null) {
            return {
                label: this.inventory ? this.$t('Continue inventory') : this.$t('Start inventory'),
                icon: 'inventory',
                run: () => this.startInventory(placeId),
            };
        },

        /**
         * The Inventur entries of a «…» menu: «Inventur starten», or with an open session «Inventur fortsetzen» and
         * «Inventur verwerfen» (the session goes at once, undo toast; nothing in the Vorrat changes).
         */
        inventoryMenuActions(placeId = null) {
            const actions = [this.inventoryMenuAction(placeId)];
            if (this.inventory) actions.push({ label: this.$t('Discard inventory'), icon: 'inventory', danger: true, run: () => this.discardInventory() });

            return actions;
        },

        /** The voice Inventur kept on this device (voice sheet, mode Inventur, something said), null without. */
        voiceInventorySession() {
            const session = parseVoiceSession(stored(VOICE_KEY), stored(OWNER_KEY));

            return session?.kind === 'pantry' && session.mode === 'inventory' && sessionHasContent(session) ? session : null;
        },
        /** «Inventur per Sprache» next to «Inventur starten» (voice input, `/me` `voice`): the voice sheet in the mode Inventur. */
        voiceInventoryAction(placeId = null) {
            const open = this.voiceInventorySession();
            // The sheet continues a session of the same scope (voice-sheet-area.js openSheet).
            const continues = open && open.scope === (placeId ?? ALL_PLACES);

            return {
                label: continues ? this.$t('Continue inventory by voice') : this.$t('Inventory by voice'),
                icon: 'inventory',
                run: () => window.dispatchEvent(new CustomEvent('voice-open', { detail: { kind: 'pantry', listId: placeId, mode: 'inventory' } })),
            };
        },
        voiceActions(placeId = null) {
            if (!this.$store?.sync?.user?.voice) return [];
            const actions = [this.voiceInventoryAction(placeId)];
            if (this.voiceInventorySession()) {
                actions.push({ label: this.$t('Discard inventory by voice'), icon: 'inventory', danger: true, run: () => this.discardVoiceInventory() });
            }

            return actions;
        },
        /** «Inventur per Sprache verwerfen»: the kept voice session goes (undo brings it back), the Vorrat stays. */
        discardVoiceInventory() {
            const json = stored(VOICE_KEY);
            if (!this.voiceInventorySession()) return;
            store(VOICE_KEY, null);
            Alpine.store('undo').schedule([], this.$t('Inventory by voice discarded'), async () => {}, async () => store(VOICE_KEY, json), { delay: UNDO_DELAY });
        },

        /** Starts an Inventur of the place (or «Alle Orte»), or continues the open one (its scope stays). */
        startInventory(placeId = null) {
            const places = this.scanPlaces();
            if (!places.length) return;
            let session = this.inventory;
            if (!session) {
                const scope = placeId && places.some((place) => place.id === placeId) ? placeId : inventoryScope(places, stored(INVENTORY_SCOPE_KEY));
                session = newInventory({ scope, target: scanPlace(places, stored(PLACE_KEY)), owner: stored(OWNER_KEY) });
                this.saveInventory(session);
            } else if (inventoryScope(places, session.scope) !== session.scope) {
                this.saveInventory({ ...session, scope: ALL_PLACES });
            }
            this.openInventoryDialog();
        },

        /** Name of a scope: «Alle Orte» or the place. */
        inventoryScopeName(scope) {
            return scope === ALL_PLACES ? this.$t('All places') : (this.placeNameOf(scope) || this.$t('All places'));
        },

        openInventoryDialog() {
            const area = this;
            const places = this.scanPlaces();
            this.scanSession = {
                kind: 'inventory',
                title: () => area.$t('Inventory · :place', { place: area.inventoryScopeName(area.inventory?.scope ?? ALL_PLACES) }),
                modeLabel: '',
                modes: [],
                targets: {
                    label: this.$t('Inventory of'),
                    placeholder: this.$t('All places'),
                    get value() {
                        return area.inventory?.scope ?? ALL_PLACES;
                    },
                    options: [{ value: ALL_PLACES, label: this.$t('All places') }, ...places.map((place) => ({ value: place.id, label: place.name }))],
                    set: (value) => area.setInventoryScope(value),
                },
                rows: [],
                announcement: '',
                undo: (row) => area.undoScanRow(row),
                run: (row, action) => action.run(row),
                camera: {
                    on: stored(INVENTORY_CAMERA_KEY) !== 'off',
                    set(on) {
                        this.on = on;
                        store(INVENTORY_CAMERA_KEY, on ? null : 'off');
                    },
                },
                menuLabel: this.$t('Inventory actions'),
                menu: [{ label: this.$t('Discard inventory'), danger: true, run: () => area.discardInventory() }],
                footer: {
                    secondary: { label: this.$t('Continue later'), run: () => area.inventoryLater() },
                    primary: { label: this.$t('Finish inventory'), run: () => area.finishInventory(), disabled: () => area.inventoryBusy || !area.inventory },
                },
                inventory: {
                    view: () => area.inventoryView(),
                    error: () => area.inventoryError,
                    busy: () => area.inventoryBusy,
                    all: () => (area.inventory?.scope ?? ALL_PLACES) === ALL_PLACES,
                    toggle: (row) => area.setInventoryChoice(row.key, { ticked: !row.ticked }),
                    restock: (row) => area.setInventoryChoice(row.key, { restock: !row.restock }),
                    restockAll: (on) => area.inventoryRestockAll(on),
                    restockState: () => restockState(area.inventoryView().missing),
                    target: {
                        get value() {
                            return area.inventory?.target ?? '';
                        },
                        options: places.map((place) => ({ value: place.id, label: place.name })),
                        set: (value) => area.setInventoryTarget(value),
                    },
                    assign: (entry) => area.assignInventoryCode(entry),
                    ignore: (entry) => area.ignoreInventoryCode(entry),
                    amountText: (item) => amountText(item),
                    placeName: (id) => area.placeNameOf(id),
                },
            };
            openScanner({
                mode: 'inventory',
                continuous: true,
                title: this.$t('Inventory'),
                session: this.scanSession,
                onResult: (result) => this.inventoryScanned(result),
                onClose: () => { this.scanSession = null; },
            });
        },

        /** The diff of the session against the scope's items (memoised per data change: the view reads it often). */
        inventoryView() {
            const session = this.inventory;
            const data = Alpine.store('data');
            const hidden = Object.keys(Alpine.store('undo').pending).join();
            const key = [session, data.items, data.lists, data.productcodes, hidden];
            if (memo.key && memo.key.every((part, index) => part === key[index])) return memo.value;
            const places = this.scanPlaces();
            const value = session
                ? inventoryDiff({ session: { ...session, scope: inventoryScope(places, session.scope) }, items: this.scanItems(), places, hasCode: nameHasCode })
                : { found: [], added: [], missing: [], unknown: [], scanned: 0, placeIds: [], target: null };
            memo = { key, value };

            return value;
        },

        setInventoryScope(scope) {
            if (!this.inventory) return;
            store(INVENTORY_SCOPE_KEY, scope);
            this.saveInventory({ ...this.inventory, scope });
        },
        setInventoryTarget(placeId) {
            if (!this.inventory) return;
            if (placeId) store(PLACE_KEY, placeId);
            this.saveInventory({ ...this.inventory, target: placeId || null });
        },
        setInventoryChoice(key, patch) {
            if (this.inventory) this.saveInventory(setChoice(this.inventory, key, patch));
        },
        inventoryRestockAll(on) {
            if (this.inventory) this.saveInventory(setAllRestock(this.inventory, this.inventoryView().missing, on));
        },

        // ---- scans

        /** A code from the camera, the dialog's field or a keyboard-wedge scanner: one after the other. */
        inventoryScanned(result) {
            queue = queue.then(() => this.applyInventoryScan(result)).catch((error) => console.error(error));

            return queue;
        },

        async applyInventoryScan({ raw, format = null }) {
            if (!this.inventory) return;
            const lookup = scanLookup(raw, { format });
            if (!lookup) {
                this.reportScan({ kind: 'missing', icon: '?', text: this.$t('No valid code: :code', { code: String(raw).slice(0, 40) }) });
                return;
            }
            const { normalized } = lookup;
            const code = {
                kind: normalized.kind, code: normalized.code, raw: String(raw), format,
                display: normalized.kind === 'gtin' ? displayCode(normalized.code, normalized.format) : normalized.code,
            };
            if (lookup.status === 'unknown') {
                const { session, added } = addUnknown(this.inventory, code);
                if (added) this.saveInventory(session);
                const entry = session.unknown.find((each) => each.kind === code.kind && each.code === code.code) ?? code;
                this.reportScan({
                    kind: 'unknown', icon: '?', text: this.$t('Unknown code :code', { code: code.display }),
                    actions: [{ label: this.$t('Assign product'), run: (row) => this.followUp(row, () => this.assignInventoryCode(entry)) }],
                });
                return;
            }
            let { name } = lookup;
            if (lookup.status === 'ambiguous') {
                const choice = await chooseProduct({ lookup });
                if (!choice || !this.inventory) return;
                name = choice.name;
            }
            this.countInventory(name);
        },

        /** One more scan of the name: a row with «Rückgängig» (one scan back). */
        countInventory(name, text = null) {
            this.saveInventory(countScan(this.inventory, name, 1));
            const count = countOf(this.inventory, name);
            this.reportScan({
                kind: 'counted', icon: '+',
                text: text ?? this.$t(':name · scanned :count×', { name, count }),
                undo: async () => {
                    if (this.inventory) this.saveInventory(countScan(this.inventory, name, -1));
                },
            });
        },

        /** «Produkt zuordnen» of an unknown code: the «Neues Produkt» dialog without place and amount (pantry-scan-area.js). */
        assignInventoryCode(entry) {
            this.openScanProduct({ purpose: 'inventory', code: { ...entry }, known: false });
        },
        /** The dialog was submitted (code remembered, product created): counted under the name. */
        inventoryAssigned(code, name) {
            if (!this.inventory) return;
            this.saveInventory(removeUnknown(this.inventory, code));
            this.countInventory(name, this.$t(':name assigned · scanned :count×', { name, count: countOf(this.inventory, name) + 1 }));
        },
        ignoreInventoryCode(entry) {
            if (!this.inventory) return;
            this.saveInventory(removeUnknown(this.inventory, entry));
            if (this.scanSession) this.scanSession.announcement = this.$t('Code :code ignored', { code: entry.display });
        },

        // ---- footer and menu

        /** «Später weiter»: the dialog closes, the session stays on this device. */
        inventoryLater() {
            closeDialogThen(scanDialogElement(), () => Alpine.store('notice').show(this.$t('Inventory saved on this device. Continue it in the «…» menu.')));
        },

        /** «Inventur verwerfen» (the dialog's «…» or the «…» menu of the Vorrat): the session goes (undoable from the toast). */
        discardInventory() {
            const session = this.inventory;
            if (!session) return;
            this.saveInventory(null);
            closeDialogThen(scanDialogElement(), () => {
                Alpine.store('undo').schedule([], this.$t('Inventory discarded'), async () => {}, async () => this.saveInventory(session), { delay: UNDO_DELAY });
            });
        },

        /**
         * «Inventur abschliessen»: counts, new and re-opened items, used up items (+ restock copies) in one go; one undo
         * restores every touched item, removes the created items and copies and brings the session back.
         */
        async finishInventory() {
            const session = this.inventory;
            if (!session || this.inventoryBusy) return;
            const writes = inventoryWrites(this.inventoryView());
            if (writes.needsPlace.length) {
                this.inventoryError = this.$t('Choose the place for new items.');
                return;
            }
            this.inventoryBusy = true;
            this.inventoryError = '';
            let applied;
            try {
                // The shopping list for «Nachkaufen» first (asked once for the whole batch; closed: nothing is written).
                let listId = null;
                if (writes.restock.length) {
                    const asked = writes.restock.length === 1
                        ? { ...writes.restock[0], done: true }
                        : { name: '', title: this.$t('Restock :count items on', { count: writes.restock.length }) };
                    listId = await this.restockListFor(asked);
                    if (listId === null) {
                        this.inventoryBusy = false;
                        return;
                    }
                }
                // All or nothing (scanner/inventory.js): an error takes back what was written, also a list created
                // for the restock copies; the undo restores what the apply changed and nobody changed since.
                applied = await applyInventory(writes, listId, {
                    getItem, updateItem, addItem, removeItems, removeList,
                    createList: () => createList(this.$t('Shopping list'), 'shopping'),
                    restockCopy: (item, target) => this.restockCopy(item, target),
                });
            } catch (error) {
                // The session stays.
                console.error(error);
                this.inventoryBusy = false;
                this.inventoryError = this.$t('The inventory could not be applied. Nothing was changed, please try again.');
                return;
            }
            const { undo, restocked, listName } = applied;
            this.inventoryBusy = false;
            this.saveInventory(null);
            const count = writesCount(writes);
            const message = [
                count ? this.$t('Inventory finished: :count changes', { count }) : this.$t('Inventory finished: nothing changed'),
                restocked ? this.$t(':count on “:list”', { count: restocked, list: listName }) : null,
            ].filter(Boolean).join(' · ');
            closeDialogThen(scanDialogElement(), () => {
                Alpine.store('undo').schedule([], message, async () => {}, async () => {
                    await undo();
                    this.saveInventory(session);
                }, { delay: UNDO_DELAY });
            });
        },
    };
}
