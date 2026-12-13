import Alpine from 'alpinejs';
import { displayCode, isInStore } from './barcodes.js';
import { sameName, uuid7 } from './helpers.js';
import { closeDialogThen } from './layers.js';
import { codeRowsOf, scanLookup, suggestCode } from './product-codes-area.js';
import { canBindCode } from './scanner/code-choice.js';
import { openScanner, pauseScanner, resumeScanner, scannerOpen } from './scanner/scan-dialog.js';
import {
    addDoneFields, changesShopping, connectOptions, countersAfter, countersUndone, countPackage, currentScanStore, decideShopping,
    SCAN_LIST_KEY, SCAN_STORE_KEY, scanTargetList, shoppingRowText, shoppingSummary,
} from './scanner/shopping-scan.js';

// Shopping scan «Einkauf» (docs/barcode-scanning-plan.md 3.6, 4.5, 4.6; phase 4). Mixin of the root component
// (app.js `shoppinglist`, methods and plain state only: a spread mixin would evaluate getters); uses the root's
// `shownLists`, `itemsOf`, `insertItemInto`, `patchItem`, `removeItems`, `storeFilters`, `newItemStore`, `storeTag`,
// `storeLabel`, `choosableStores`, `addProductCode`, `setProductCategory`, `chooseScanProduct` and `route`.
//
// Entry points: the scan button next to the lists switcher (one list and «Alle Listen»; there the dialog has a target
// list select, the last used one remembered on the device, `SCAN_LIST_KEY`) opens the scan dialog continuous; a
// keyboard-wedge scan on the lists tab (no dialog open, product-codes-area.js handleScan) runs the same flow and shows
// the result in the undo toast or the notice. Decisions are the pure ones of scanner/shopping-scan.js: an open item of
// the product ticks (counted 1/n … for piece-like amounts, counters per item kept for the dialog session), a known
// product not on the list waits for a tap («Hinzufügen (erledigt)», «Mit offenem Eintrag verbinden», «Ignorieren»),
// an unknown code offers «Produkt zuordnen» (the shopping variant of «Neues Produkt»: name, category, «Code merken»,
// «Auf die Liste (erledigt)») and «Mit offenem Eintrag verbinden» (ticks an open item and remembers the code for its
// name). The shop chip of the dialog («Laden: M ▾», `SCAN_STORE_KEY`) scopes in-store codes in the resolver; an
// in-store code scanned with a shop chosen is offered to be bound to that shop. Several products with the code: the
// «Welches Produkt?» dialog (product-codes-area.js). Every row undoes its change. RxDB only (offline).

const ROW_ICONS = { count: '·', tick: '✓', 'already-done': 'i', 'not-on-list': '?', 'add-done': '+', unknown: '?', missing: '?', bound: '⌂' };
const MAX_ROWS = 50;

function stored(key) {
    try {
        return localStorage.getItem(key);
    } catch {
        return null;
    }
}

function remember(key, value) {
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

export function shoppingScanArea() {
    // Scans are applied one after the other (no races between the camera, the field and a keyboard scanner).
    let queue = Promise.resolve();
    // Packages counted per item id (1/n …): kept for the dialog session, also used by keyboard-wedge scans.
    let counters = {};

    return {
        // The open shopping scan session of the scan dialog (target list, shop chip, rows, summary); null without it.
        shoppingScan: null,
        // «Produkt zuordnen» (unknown code, shopping variant of «Neues Produkt»), see openShopProduct.
        shopProduct: null,
        // «Mit offenem Eintrag verbinden»: { code, name, options, bind, error }.
        connecting: null,

        /** Target list: the shown list; in «Alle Listen» the dialog's choice, else the last used or the first one. */
        shoppingTarget() {
            if (this.route.view === 'list') return this.shownLists.some((list) => list.id === this.route.id) ? this.route.id : null;
            if (this.shoppingScan?.targets) return this.shoppingScan.targets.value || null;

            return scanTargetList(this.shownLists, stored(SCAN_LIST_KEY));
        },
        shoppingListName(id) {
            return this.shownLists.find((list) => list.id === id)?.name ?? '';
        },
        /** Default shop of a scan on a list: one filtered shop, the quick entry's shop, the last chosen one, none. */
        defaultScanStore(listId) {
            return currentScanStore({
                filter: this.storeFilters[listId] ?? [],
                quickStore: this.route.view === 'list' ? this.newItemStore : '',
                stored: stored(SCAN_STORE_KEY),
                known: this.choosableStores.map((each) => this.storeTag(each)),
            });
        },
        /** The current shop: the dialog's chip, else (keyboard-wedge scan) the default of the target list. */
        currentShop() {
            if (this.shoppingScan?.shop) return this.shoppingScan.shop.value || null;
            const listId = this.shoppingTarget();

            return listId ? this.defaultScanStore(listId) || null : null;
        },

        /** The scan button of the lists tab: the scan dialog, continuous, with the shop chip (and the list in «Alle Listen»). */
        startShoppingScan() {
            const lists = this.shownLists;
            if (!lists.length) return;
            const shown = this.route.view === 'list' ? lists.find((list) => list.id === this.route.id) : null;
            const area = this;
            counters = {};
            const target = shown?.id ?? scanTargetList(lists, stored(SCAN_LIST_KEY));
            const shopValue = this.defaultScanStore(target);
            this.shoppingScan = {
                modes: [],
                targets: shown ? null : {
                    label: this.$t('List'),
                    placeholder: this.$t('Choose a list …'),
                    value: target ?? '',
                    options: lists.map((list) => ({ value: list.id, label: list.name })),
                    set(value) {
                        this.value = value;
                        if (value) remember(SCAN_LIST_KEY, value);
                    },
                },
                shop: {
                    label: this.$t('Shop'),
                    value: shopValue,
                    options: [
                        { value: '', label: this.$t('No shop') },
                        ...this.choosableStores.map((each) => ({ value: this.storeTag(each), label: each.name })),
                    ],
                    text() {
                        return area.$t('Shop: :shop', { shop: this.value ? area.storeLabel(this.value) : area.$t('none') });
                    },
                    // The scan dialog's own shop (device only): the list's filter and the quick entry's shop stay.
                    set(value) {
                        this.value = value;
                        remember(SCAN_STORE_KEY, value);
                    },
                },
                rows: [],
                announcement: '',
                summary: () => {
                    const listId = this.shoppingTarget();
                    if (!listId) return '';
                    const { open, done } = shoppingSummary(this.itemsOf(listId));

                    return this.$t('Open: :open · Done: :done', { open, done });
                },
                undo: (row) => area.undoShoppingRow(row),
                run: (row, action) => action.run(row),
            };
            openScanner({
                mode: 'shopping',
                continuous: true,
                title: shown ? this.$t('Shopping · :list', { list: shown.name }) : this.$t('Shopping'),
                session: this.shoppingScan,
                onResult: (result) => this.shoppingScanned(result),
                onClose: () => { this.shoppingScan = null; },
            });
        },

        /** A code from the camera, the dialog's field or a keyboard-wedge scan: one after the other. */
        shoppingScanned(result) {
            queue = queue.then(() => this.applyShoppingScan(result)).catch((error) => console.error(error));

            return queue;
        },

        async applyShoppingScan({ raw, format = null }) {
            const listId = this.shoppingTarget();
            if (!listId) {
                Alpine.store('notice').show(this.$t(this.shownLists.length ? 'Choose a list first.' : 'Create a shopping list first.'));
                return;
            }
            const store = this.currentShop();
            const lookup = scanLookup(raw, { format, store });
            if (!lookup) {
                this.reportShopping({ kind: 'missing', text: this.$t('No valid code: :code', { code: String(raw).slice(0, 40) }) });
                return;
            }
            const { normalized } = lookup;
            const code = {
                raw: String(raw), format, normalized,
                display: normalized.kind === 'gtin' ? displayCode(normalized.code, normalized.format) : normalized.code,
                inStore: normalized.kind === 'gtin' && isInStore(normalized.code),
            };
            if (lookup.status === 'unknown') return this.unknownShopping(code, listId);
            let { name } = lookup;
            if (lookup.status === 'ambiguous') {
                const choice = await this.chooseScanProduct({ lookup, store });
                if (!choice) return;
                name = choice.name;
            }

            return this.applyShoppingName(name, code, { listId });
        },

        /**
         * A product name scanned on the list: tick or count its open item (`item`: this one, «Mit offenem Eintrag
         * verbinden»); `addDone`: not on the list → added as done right away («Auf die Liste (erledigt)»).
         */
        async applyShoppingName(name, code, { listId = this.shoppingTarget(), item = null, addDone = false } = {}) {
            if (!listId) return;
            const action = item ? countPackage(item, counters) : decideShopping({ name, items: this.itemsOf(listId), counters });
            if (action.kind === 'not-on-list' && addDone) return this.addShoppingDone(name, listId);

            return this.runShoppingAction(action, code, listId);
        },

        async runShoppingAction(action, code, listId) {
            let undo = null;
            if (action.kind === 'count') {
                counters = countersAfter(action, counters);
                undo = async () => { counters = countersUndone(action, counters); };
            } else if (action.kind === 'tick') {
                await this.patchItem(action.item.id, action.patch);
                counters = countersAfter(action, counters);
                undo = async () => {
                    await this.patchItem(action.item.id, action.before);
                    counters = countersUndone(action, counters);
                };
            }
            const store = this.currentShop();
            const name = action.item?.name ?? action.name;
            const rows = codeRowsOf(code.normalized);
            const actions = [];
            if (action.kind === 'not-on-list') {
                actions.push({ label: this.$t('Add (done)'), run: (row) => this.followUpShopping(row, () => this.addShoppingDone(name, listId)) });
                if (this.itemsOf(listId).some((each) => !each.done)) {
                    actions.push({ label: this.$t('Connect with an open item'), run: (row) => this.followUpShopping(row, () => this.openConnect(code, { name, listId })) });
                }
                actions.push({ label: this.$t('Ignore'), run: (row) => this.ignoreShoppingRow(row) });
            } else if (['count', 'tick', 'already-done'].includes(action.kind) && canBindCode(code.normalized, rows, name, store)) {
                actions.push({
                    label: this.$t('Remember only at :shop', { shop: this.storeLabel(store) }),
                    run: (row) => this.followUpShopping(row, () => this.bindShoppingCode(name, code, store)),
                });
            }
            this.reportShopping({
                kind: action.kind,
                text: shoppingRowText(action, { t: this.$t, listName: this.shoppingListName(listId) }),
                undo: changesShopping(action) ? undo : null,
                actions,
            });
        },

        async addShoppingDone(name, listId) {
            const id = await this.insertItemInto(listId, addDoneFields(name, this.currentShop()));
            this.reportShopping({
                kind: 'add-done',
                text: shoppingRowText({ kind: 'add-done', name }, { t: this.$t, listName: this.shoppingListName(listId) }),
                undo: () => this.removeItems([id]),
            });
        },

        unknownShopping(code, listId) {
            const actions = [{ label: this.$t('Assign product'), run: (row) => this.followUpShopping(row, () => this.openShopProduct(code)) }];
            if (this.itemsOf(listId).some((item) => !item.done)) {
                actions.push({ label: this.$t('Connect with an open item'), run: (row) => this.followUpShopping(row, () => this.openConnect(code, { listId })) });
            }
            this.reportShopping({ kind: 'unknown', text: this.$t('Unknown code :code', { code: code.display }), actions });
        },

        /** «Nur bei <Laden> merken» of a row: the product's code is bound to the current shop (in-store codes). */
        async bindShoppingCode(name, code, store) {
            const error = await this.addProductCode(name, code.raw, store, code.format, { move: true });
            this.reportShopping({
                kind: 'bound',
                text: error || this.$t('Code of :name only applies at :shop now', { name, shop: this.storeLabel(store) }),
            });
        },

        /** A row's follow-up action runs once (its buttons go). */
        followUpShopping(row, run) {
            if (row) row.actions = [];
            return run();
        },
        ignoreShoppingRow(row) {
            if (!row) return;
            row.actions = [];
            row.undone = true;
            if (this.shoppingScan) this.shoppingScan.announcement = this.$t('Ignored: :text', { text: row.text });
        },

        /**
         * A result: a row of the scan dialog (the newest first, announced), or without the dialog (keyboard-wedge scan)
         * the undo toast (changes) or the notice (nothing changed), with the row's first action.
         */
        reportShopping(row) {
            const entry = { id: uuid7(), undone: false, actions: [], undo: null, icon: ROW_ICONS[row.kind] ?? '·', ...row };
            if (this.shoppingScan && scannerOpen()) {
                this.shoppingScan.rows = [entry, ...this.shoppingScan.rows].slice(0, MAX_ROWS);
                this.shoppingScan.announcement = entry.text;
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

        async undoShoppingRow(row) {
            if (!row?.undo || row.undone) return;
            row.undone = true;
            row.actions = [];
            await row.undo();
            if (this.shoppingScan) this.shoppingScan.announcement = this.$t('Undone: :text', { text: row.text });
        },

        // ---- «Produkt zuordnen»: the shopping variant of «Neues Produkt» (no place/amount, «Auf die Liste (erledigt)»)

        openShopProduct(code) {
            pauseScanner();
            const store = this.currentShop();
            const listId = this.shoppingTarget();
            this.shopProduct = {
                code, listId, name: '', category: 'other', categoryTouched: false, remember: true,
                // An in-store code with a shop chosen: offered to be bound to that shop (on by default).
                store: code.inStore && store ? store : null,
                bind: Boolean(code.inStore && store),
                error: '',
                submitted: false,
                // Open Food Facts suggestion (phase 6): code-lookup.js, <x-code-suggestion>.
                suggestion: null,
            };
            suggestCode(this.shopProduct, code.normalized ?? code, () => this.shopProduct);
            this.$nextTick(() => {
                this.$refs.shopProductDialog?.showModal();
                requestAnimationFrame(() => this.$refs.shopProductDialog?.querySelector('[data-scan-product-name]')?.focus());
            });
        },
        shopProductNameChanged() {
            const product = this.shopProduct;
            if (!product) return;
            product.error = '';
            if (!product.categoryTouched) product.category = this.categoryOf(product.name);
        },
        shopCategoryGuessed() {
            const product = this.shopProduct;

            return Boolean(product && !product.categoryTouched && product.name.trim()
                && !Alpine.store('data').products.some((each) => sameName(each.name, product.name)));
        },
        closeShopProduct() {
            this.$refs.shopProductDialog?.close();
        },
        shopProductClosed() {
            const product = this.shopProduct;
            this.shopProduct = null;
            if (product && !product.submitted) resumeScanner();
        },
        async submitShopProduct() {
            const product = this.shopProduct;
            if (!product) return;
            const name = String(product.name ?? '').trim().replace(/\s+/g, ' ').slice(0, 255);
            if (!name) return;
            if (product.remember) {
                const error = await this.addProductCode(name, product.code.raw, product.bind ? product.store : null, product.code.format);
                if (error) {
                    product.error = error;
                    return;
                }
            }
            const products = () => Alpine.store('data').products;
            const exists = () => products().some((each) => sameName(each.name, name));
            if (!exists()) {
                // A new name becomes an own product with the (guessed or chosen) category.
                await this.setProductCategory(name, product.category);
                await until(exists);
            } else if (product.categoryTouched && product.category !== this.categoryOf(name)) {
                await this.setProductCategory(name, product.category);
            }
            product.submitted = true;
            closeDialogThen(this.$refs.shopProductDialog, () => {
                resumeScanner();
                queue = queue.then(() => this.applyShoppingName(name, product.code, { listId: product.listId, addDone: true }))
                    .catch((error) => console.error(error));
            });
        },

        // ---- «Mit offenem Eintrag verbinden»: tick an open item and remember the code for its name

        openConnect(code, { name = null, listId = this.shoppingTarget() } = {}) {
            if (!listId) return;
            const options = connectOptions(this.itemsOf(listId), name ? this.categoryOf(name) : null, (each) => this.categoryOf(each));
            if (!options.length) return;
            pauseScanner();
            const store = this.currentShop();
            this.connecting = { code, listId, options, store: code.inStore && store ? store : null, error: '', done: false };
            this.$nextTick(() => this.$refs.connectDialog?.showModal());
        },
        async connectTo(item) {
            const connecting = this.connecting;
            if (!connecting || connecting.done) return;
            const { code, listId, store } = connecting;
            // The user picked the product for this very code: an own code of another product moves without asking.
            const error = await this.addProductCode(item.name, code.raw, store, code.format, { move: true });
            if (error && error !== this.$t('“:name” has this code already.', { name: item.name })) {
                connecting.error = error;
                return;
            }
            connecting.done = true;
            closeDialogThen(this.$refs.connectDialog, () => {
                resumeScanner();
                queue = queue.then(() => {
                    const current = this.itemsOf(listId).find((each) => each.id === item.id && !each.done);
                    return current
                        ? this.applyShoppingName(current.name, code, { listId, item: current })
                        : this.applyShoppingName(item.name, code, { listId });
                }).catch((failure) => console.error(failure));
            });
        },
        closeConnect() {
            this.$refs.connectDialog?.close();
        },
        connectClosed() {
            const connecting = this.connecting;
            this.connecting = null;
            if (connecting && !connecting.done) resumeScanner();
        },
    };
}
