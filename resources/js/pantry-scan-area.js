import Alpine from 'alpinejs';
import { displayCode, isInStore, normalizeCode } from './barcodes.js';
import { sameName, uuid7 } from './helpers.js';
import { closeDialogThen } from './layers.js';
import { pantryLists } from './pantry.js';
import { PANTRY_SCAN_EVENT, scanLookup, suggestCode } from './product-codes-area.js';
import { openScanner, pauseScanner, resumeScanner, scannerOpen } from './scanner/scan-dialog.js';
import {
    changesData, decideStock, decideUse, dialogAmount, inStoreShop, MODE_KEY, MODES, rowText, scanMode, scanPlace, stepUp, stockFromDialog,
} from './scanner/pantry-scan.js';
import { SCAN_STORE_KEY } from './scanner/shopping-scan.js';

// Vorrat scan (docs/barcode-scanning-plan.md 4.1, 4.4, decision 6; phase 3). Mixin of `pantryArea` (pantry-area.js,
// methods and plain state only: a spread mixin would evaluate getters). Entry points: the scan button next to the
// switcher of the Vorrat («Alle Orte» and one place) opens the scan dialog in continuous mode with the mode switch
// «Einlagern | Aufbrauchen | Aufbrauchen + Nachkaufen» (device only, `MODE_KEY`) and, in «Alle Orte», the place for new
// items (the last used one, `shoppinglist.pantry-place`, else the only one, else chosen there or asked); a
// keyboard-wedge scan while the Vorrat is shown (no dialog open, `pantry-scan` event of product-codes-area.js) applies
// the current mode as well and shows the result in the undo toast. Decisions are the pure ones of
// scanner/pantry-scan.js; known codes resolve by product name (code-resolver.js, own codes win). Unknown codes open
// «Neues Produkt» (Einlagern) or offer «Produkt zuordnen» (Aufbrauchen); the camera pauses meanwhile. Every result is a
// row of the dialog with «Rückgängig» (the inverse patch, or removing a new item and a restock copy). A code several
// products have asks «Welches Produkt?» (phase 4, the app shell's dialog, `chooseProduct`). Local only.

const PLACE_KEY = 'shoppinglist.pantry-place';
const MODE_LABELS = { stock: 'Put away', use: 'Use up', 'use-restock': 'Use up + restock' };
const ROW_ICONS = { increment: '+', decrement: '−', reopen: '↺', add: '+', 'use-up': '✓', exists: 'i', 'already-used-up': 'i', missing: '?', unknown: '?' };
const MAX_ROWS = 50;

function stored(key) {
    try {
        return localStorage.getItem(key);
    } catch {
        return null;
    }
}

function store(key, value) {
    try {
        localStorage.setItem(key, value);
    } catch {
        // Private mode: not remembered.
    }
}

/** Waits until `condition()` holds (the RxDB subscriptions update the store asynchronously), at most `timeout` ms. */
async function until(condition, timeout = 1000) {
    const end = Date.now() + timeout;
    while (!condition() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 20));
}

/**
 * @param {object} options
 * @param {() => object[]} options.lists
 * @param {(listId: string) => object[]} options.itemsOf items of a list (without hidden ones)
 * @param {(listId: string, fields: object) => Promise<string>} options.addItem
 * @param {(id: string, patch: object) => Promise<void>} options.updateItem
 * @param {(ids: string[]) => Promise<void>} options.removeItems
 * @param {() => string|null} options.view the place shown alone, null in «Alle Orte»
 * @param {() => object[]} options.products local products
 * @param {(name: string, raw: string, store: string|null, format: string|null) => Promise<string>} options.addCode
 *        product-codes-area.js addProductCode: '' = added, else the error text
 * @param {(name: string, category: string) => Promise<void>} options.setCategory app.js setProductCategory
 * @param {(name: string) => string} options.categoryOf
 * @param {(item: object) => string} options.amountText «3 Stk.»
 * @param {(request: { lookup: object }) => Promise<{ name: string }|null>} [options.chooseProduct] «Welches Produkt?»
 *        for a code several products have (product-codes-area.js chooseScanProduct)
 * @param {() => string[]} [options.storeTags] tags of the choosable shops (an in-store code is bound to one)
 */
export function pantryScanArea({ lists, itemsOf, addItem, updateItem, removeItems, view, products, addCode, setCategory, categoryOf, amountText, chooseProduct = async () => null, storeTags = () => [] }) {
    let queue = Promise.resolve();

    return {
        // The open scan session (scan dialog): modes, place select and result rows; null without the dialog.
        scanSession: null,
        // «Neues Produkt» / «Produkt zuordnen» / «Neu erfassen» dialog on top of the scan: see openScanProduct.
        scanProduct: null,

        initPantryScan() {
            window.addEventListener(PANTRY_SCAN_EVENT, (event) => this.pantryScanned(event.detail));
        },

        scanPlaces() {
            return pantryLists(lists());
        },
        /** Open and used up items of all places (rows waiting for undo excluded). */
        scanItems() {
            return this.scanPlaces().flatMap((place) => itemsOf(place.id));
        },
        placeNameOf(id) {
            return this.scanPlaces().find((place) => place.id === id)?.name ?? '';
        },
        currentScanMode() {
            return this.scanSession?.mode ?? scanMode(stored(MODE_KEY));
        },
        /** Target place: the shown one; in «Alle Orte» the dialog's choice, else the remembered or only one (null: ask). */
        scanTarget() {
            if (view()) return view();
            if (this.scanSession?.targets) return this.scanSession.targets.value || null;

            return scanPlace(this.scanPlaces(), stored(PLACE_KEY));
        },

        /** The scan button of the Vorrat: the scan dialog, continuous, with the mode switch (and the place in «Alle Orte»). */
        startPantryScan() {
            const places = this.scanPlaces();
            if (!places.length) return;
            const shown = view() ? places.find((place) => place.id === view()) : null;
            const area = this;
            this.scanSession = {
                modeLabel: this.$t('Scan mode'),
                modes: MODES.map((value) => ({ value, label: this.$t(MODE_LABELS[value]) })),
                mode: scanMode(stored(MODE_KEY)),
                targets: shown ? null : {
                    label: this.$t('New items go to'),
                    placeholder: this.$t('Choose a place …'),
                    value: scanPlace(places, stored(PLACE_KEY)) ?? '',
                    options: places.map((place) => ({ value: place.id, label: place.name })),
                    set(value) {
                        this.value = value;
                        if (value) store(PLACE_KEY, value);
                    },
                },
                rows: [],
                announcement: '',
                setMode(value) {
                    this.mode = scanMode(value);
                    store(MODE_KEY, this.mode);
                },
                undo: (row) => area.undoScanRow(row),
                run: (row, action) => action.run(row),
            };
            openScanner({
                mode: 'pantry',
                continuous: true,
                title: shown ? this.$t('Scan · :place', { place: shown.name }) : this.$t('Scan pantry'),
                session: this.scanSession,
                onResult: (result) => this.pantryScanned(result),
                onClose: () => { this.scanSession = null; },
            });
        },

        /** A code from the camera, the dialog's field or a keyboard-wedge scan: one after the other (no races). */
        pantryScanned(result) {
            queue = queue.then(() => this.applyPantryScan(result)).catch((error) => console.error(error));

            return queue;
        },

        async applyPantryScan({ raw, format = null }) {
            if (!this.scanPlaces().length) {
                Alpine.store('notice').show(this.$t('Create a place first.'));
                return;
            }
            const lookup = scanLookup(raw, { format });
            if (!lookup) {
                this.reportScan({ kind: 'missing', icon: '?', text: this.$t('No valid code: :code', { code: String(raw).slice(0, 40) }) });
                return;
            }
            const { normalized } = lookup;
            const code = {
                raw: String(raw), format,
                display: normalized.kind === 'gtin' ? displayCode(normalized.code, normalized.format) : normalized.code,
            };
            const mode = this.currentScanMode();
            if (lookup.status === 'unknown') return this.unknownScan(code, mode);
            let { name } = lookup;
            if (lookup.status === 'ambiguous') {
                // «Welches Produkt?» (the app shell's dialog, also used by the shopping scan); closed: nothing happens.
                const choice = await chooseProduct({ lookup });
                if (!choice) return;
                name = choice.name;
            }

            return this.applyScannedName(name, mode, code);
        },

        /** The scan of a product name in the current mode. */
        async applyScannedName(name, mode, code) {
            const items = this.scanItems();
            const placeId = this.scanTarget();
            const action = mode === 'stock'
                ? decideStock({ name, items, placeId, everywhere: !view() })
                : decideUse({ name, items, placeId, restock: mode === 'use-restock' });
            if (action.kind === 'ask-place') return this.openScanProduct({ purpose: 'stock', code, known: true, name, fixedName: true });

            return this.runScanAction(action, code);
        },

        unknownScan(code, mode) {
            if (mode === 'stock') return this.openScanProduct({ purpose: 'stock', code, known: false });
            this.reportScan({
                kind: 'unknown', icon: '?', text: this.$t('Unknown code :code', { code: code.display }),
                actions: [{ label: this.$t('Assign product'), run: () => this.openScanProduct({ purpose: 'use', code, known: false }) }],
            });
        },

        /** Applies a decision (pantry-scan.js) and reports it as a row (with its undo). */
        async runScanAction(action, code = null) {
            let undo = null;
            let restocked = null;
            if (['increment', 'decrement', 'reopen', 'use-up'].includes(action.kind)) {
                await updateItem(action.item.id, action.patch);
                undo = () => updateItem(action.item.id, action.before);
            } else if (action.kind === 'add') {
                const id = await addItem(action.placeId, action.fields);
                undo = () => removeItems([id]);
            }
            if (action.kind === 'use-up' && action.restock) {
                restocked = await this.scanRestock({ ...action.item, done: true });
            }
            const row = {
                kind: action.kind,
                icon: ROW_ICONS[action.kind] ?? '·',
                text: rowText(action, { t: this.$t, amountText, placeName: (id) => this.placeNameOf(id), restocked }),
                undo: changesData(action) ? this.withRestockUndo(undo, restocked) : null,
                actions: this.scanRowActions(action, code, Boolean(restocked)),
            };
            this.reportScan(row);
        },

        /** Undo of a row: the inverse change, then the restock copy (if one was made). */
        withRestockUndo(undo, restocked) {
            if (!restocked?.copyId) return undo;

            return async () => {
                await undo?.();
                await removeItems([restocked.copyId]);
            };
        },

        /** Further actions of a row: [+<amount>] and [Neu erfassen] for «ist schon da», [Nachkaufen] for used up ones. */
        scanRowActions(action, code, restocked) {
            const { item } = action;
            if (action.kind === 'exists') {
                return [
                    { label: `+${amountText({ amount: action.step, unit: item.unit })}`, run: (row) => this.followUp(row, () => this.runScanAction(stepUp(item, action.step), code)) },
                    {
                        label: this.$t('Add as new'),
                        run: (row) => this.followUp(row, () => this.openScanProduct({
                            purpose: 'stock', code, known: true, name: item.name, fixedName: true, separate: true,
                            amount: item.amount ?? 1, unit: item.unit ?? '', placeId: item.shopping_list_id,
                        })),
                    },
                ];
            }
            if ((action.kind === 'use-up' && !restocked) || action.kind === 'already-used-up') {
                return [{ label: this.$t('Restock'), run: (row) => this.followUp(row, () => this.restockScanned(item)) }];
            }

            return [];
        },
        /** A row's action runs once (its buttons go). */
        followUp(row, run) {
            if (row) row.actions = [];
            return run();
        },

        /** [Nachkaufen] of a row: onto a shopping list (asks when needed), as its own undoable row. */
        async restockScanned(item) {
            const restocked = await this.scanRestock({ ...item, done: true });
            if (!restocked) return;
            this.reportScan({
                kind: 'use-up', icon: '✓',
                text: rowText({ kind: 'use-up', item }, { t: this.$t, amountText, restocked }),
                undo: restocked.copyId ? () => removeItems([restocked.copyId]) : null,
            });
        },

        /**
         * A result: a row of the scan dialog (the newest first, announced), or without the dialog (keyboard-wedge scan)
         * the undo toast (changes) or the notice (nothing changed), with the row's first action.
         */
        reportScan(row) {
            const entry = { id: uuid7(), undone: false, actions: [], undo: null, ...row };
            if (this.scanSession && scannerOpen()) {
                this.scanSession.rows = [entry, ...this.scanSession.rows].slice(0, MAX_ROWS);
                this.scanSession.announcement = entry.text;
                return;
            }
            const first = entry.actions[0];
            const action = first ? { label: first.label, run: () => first.run(null) } : null;
            if (entry.undo) {
                Alpine.store('undo').schedule([], entry.text, async () => {}, entry.undo, { action, delay: 6000 });
            } else {
                Alpine.store('notice').show(entry.text, { action, delay: 6000 });
            }
        },

        async undoScanRow(row) {
            if (!row?.undo || row.undone) return;
            row.undone = true;
            row.actions = [];
            await row.undo();
            if (this.scanSession) this.scanSession.announcement = this.$t('Undone: :text', { text: row.text });
        },

        // ---- «Aufbrauchen + Nachkaufen»: the restock path of the Vorrat (pantry-area.js), without its toast

        /** Copies a used up item onto the restock list (last used or only one, else asked); null when cancelled. */
        async scanRestock(item) {
            const listId = await this.restockListFor(item);
            if (listId === null) return null;

            return this.restockCopy(item, listId);
        },

        // ---- «Neues Produkt» (unknown code, Einlagern), «Produkt zuordnen» (Aufbrauchen), «Neu erfassen», a place to ask

        /**
         * @param {object} options
         * @param {'stock'|'use'|'inventory'} options.purpose stock: name, category, place, amount; use: only the product;
         *        inventory (phase 5, an unknown code of the Inventur): name and category, then counted in the session
         * @param {{ raw: string, format: string|null, display: string }} options.code
         * @param {boolean} options.known the code resolves already («Code merken» only for another product)
         * @param {string} [options.name] @param {boolean} [options.fixedName] @param {boolean} [options.separate]
         */
        openScanProduct({ purpose, code, known, name = '', fixedName = false, separate = false, amount = 1, unit = '', placeId = null }) {
            pauseScanner();
            const normalized = normalizeCode(code.raw, code.format ?? null);
            const inStore = normalized?.kind === 'gtin' && isInStore(normalized.code);
            this.scanProduct = {
                purpose, code, known, name, fixedName, separate, amount, unit,
                // In-store code (phase 6, plan 3.6): the shop it is remembered for, '' = everywhere (asked in the dialog).
                inStore,
                store: inStoreShop(normalized, inStore, stored(SCAN_STORE_KEY), storeTags()),
                category: categoryOf(name),
                categoryTouched: false,
                placeId: placeId ?? this.scanTarget() ?? '',
                remember: !known,
                error: '',
                submitted: false,
                mode: this.currentScanMode(),
                // Open Food Facts suggestion (phase 6, opt-in, online, unknown GTINs only): code-lookup.js, <x-code-suggestion>.
                suggestion: null,
            };
            if (!known) suggestCode(this.scanProduct, code, () => this.scanProduct);
            this.$nextTick(() => {
                this.$refs.scanProductDialog?.showModal();
                if (!fixedName) requestAnimationFrame(() => this.$refs.scanProductDialog?.querySelector('[data-scan-product-name]')?.focus());
            });
        },
        scanProductNameChanged() {
            const product = this.scanProduct;
            if (!product) return;
            product.error = '';
            if (!product.categoryTouched) product.category = categoryOf(product.name);
        },
        /** «(geraten)» next to the category: a new name whose category comes from the keywords. */
        scanCategoryGuessed() {
            const product = this.scanProduct;

            return Boolean(product && !product.categoryTouched && product.name.trim() && !products().some((each) => sameName(each.name, product.name)));
        },
        /** «Code merken» is offered unless the code belongs to this name already. */
        scanCanRemember() {
            const product = this.scanProduct;
            if (!product) return false;
            if (!product.known) return true;
            const lookup = scanLookup(product.code.raw, { format: product.code.format });

            return Boolean(product.name.trim()) && !(lookup?.options ?? []).some((option) => sameName(option.name, product.name));
        },
        closeScanProduct() {
            this.$refs.scanProductDialog?.close();
        },
        /** `close` of the dialog: cancelled → the camera goes on; an unknown code stays as a row to come back to. */
        scanProductClosed() {
            const product = this.scanProduct;
            this.scanProduct = null;
            if (!product || product.submitted) return;
            resumeScanner();
            if (product.purpose === 'stock' && !product.known && this.scanSession) {
                this.reportScan({
                    kind: 'unknown', icon: '?', text: this.$t('Unknown code :code', { code: product.code.display }),
                    actions: [{ label: this.$t('New product'), run: (row) => this.followUp(row, () => this.openScanProduct({ purpose: 'stock', code: product.code, known: false })) }],
                });
            }
        },

        async submitScanProduct() {
            const product = this.scanProduct;
            if (!product) return;
            const name = String(product.name ?? '').trim().replace(/\s+/g, ' ').slice(0, 255);
            if (!name) return;
            if (product.purpose === 'stock' && !product.placeId) {
                product.error = this.$t('Choose a place.');
                return;
            }
            // The shop of an in-store code is remembered for the next scan dialogs (like the shop chip of «Einkauf»).
            if (product.inStore && product.store) store(SCAN_STORE_KEY, product.store);
            if (product.remember && this.scanCanRemember()) {
                const shop = product.inStore ? (product.store || null) : null;
                const error = await addCode(name, product.code.raw, shop, product.code.format);
                if (error) {
                    product.error = error;
                    return;
                }
            }
            const exists = () => products().some((each) => sameName(each.name, name));
            if (!exists()) {
                // A new name becomes an own product with the (guessed or chosen) category.
                await setCategory(name, product.category);
                await until(exists);
            } else if (product.categoryTouched && product.category !== categoryOf(name)) {
                await setCategory(name, product.category);
            }
            if (product.purpose === 'stock' && !view()) {
                store(PLACE_KEY, product.placeId);
                if (this.scanSession?.targets) this.scanSession.targets.value = product.placeId;
            }
            product.submitted = true;
            const { purpose, placeId, separate, mode } = product;
            const amount = dialogAmount(product.amount);
            const unit = String(product.unit ?? '').trim().slice(0, 255) || null;
            closeDialogThen(this.$refs.scanProductDialog, () => {
                resumeScanner();
                // Inventur (inventory-area.js): the code is counted under the name, nothing is written to the Vorrat.
                if (purpose === 'inventory') {
                    this.inventoryAssigned(product.code, name);
                    return;
                }
                queue = queue.then(() => (purpose === 'stock'
                    ? this.runScanAction(stockFromDialog({ name, items: this.scanItems(), placeId, amount, unit, separate }), product.code)
                    : this.applyScannedName(name, mode === 'stock' ? 'use' : mode, product.code))).catch((error) => console.error(error));
            });
        },
    };
}
