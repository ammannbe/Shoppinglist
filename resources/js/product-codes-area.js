import Alpine from 'alpinejs';
import { createApi } from './api.js';
import { createCodeLookup, requestSuggestion, takeSuggestion } from './code-lookup.js';
import { displayCode, isInStore, normalizeCode } from './barcodes.js';
import { codesIndex, resolveScan, staleForeignCodes, standardCodesIndex } from './code-resolver.js';
import { normalizeName, sameName, uuid7 } from './helpers.js';
import { closeDialogThen } from './layers.js';
import { openScanner, pauseScanner, resumeScanner } from './scanner/scan-dialog.js';
import { canBindCode, choiceOptions, choiceWrites } from './scanner/code-choice.js';
import { codeCounts, codeRows, codeToAdd, ownCodesAt, ownCodesOf, standardCodeRows } from './product-codes.js';

// Product codes on the device (RxDB `productcodes`, synced in the background, docs/barcode-scanning-plan.md phase 1):
// the product dialog of #/products (name + codes), the codes in the item edit dialog, the scan result of a
// keyboard-wedge scanner (scanner/wedge.js) and the renaming hooks. Everything is local (offline). app.js hands over
// the database (setCodesDatabase), keeps Alpine.store('data').productcodes up to date and spreads the mixin
// `productCodesArea()` into its root component (methods only: a spread mixin would evaluate getters).

let db = null;

/** A keyboard-wedge scan in the Vorrat (no dialog open): pantry-scan-area.js applies the current scan mode. */
export const PANTRY_SCAN_EVENT = 'pantry-scan';
/** Views of the lists tab where a keyboard-wedge scan is a shopping scan (shopping-scan-area.js). */
const SHOPPING_VIEWS = ['list', 'lists'];

// Open Food Facts suggestions (code-lookup.js): one request per code and page session.
const codeLookups = createCodeLookup((path) => createApi().get(path));

/**
 * Starts the Open Food Facts suggestion for an unknown code of a dialog (opt-in setting, online, logged in); the
 * answer lands in `state.suggestion` while `current()` still returns that state.
 */
export function suggestCode(state, code, current) {
    const sync = Alpine.store('sync');

    return requestSuggestion(state, code, {
        lookup: codeLookups,
        enabled: Alpine.store('prefs')?.code_lookup === true,
        online: Boolean(sync?.online && sync?.user && navigator.onLine !== false),
        current,
    }).catch(() => null);
}

export function setCodesDatabase(database) {
    db = database;
}

const data = () => Alpine.store('data');

let cached = { codes: null, index: null, counts: null };
function cache() {
    const codes = data().productcodes ?? [];
    if (cached.codes !== codes) cached = { codes, index: codesIndex(codes), counts: codeCounts(codes) };

    return cached;
}

// Public standard codes (phase 6, pull only): the resolver's last tier, «Standard» rows in the product dialog.
let standardCached = { rows: null, index: null, counts: null };
function standardCache() {
    const rows = data().standardcodes ?? [];
    if (standardCached.rows !== rows) standardCached = { rows, index: standardCodesIndex(rows), counts: codeCounts(rows) };

    return standardCached;
}

/**
 * A scanned or typed code resolved against the local codes (cached index), products and items (code-resolver.js
 * `resolveScan`): null for a value that is no storable code. `store`: the current shop (scopes in-store codes). Used by
 * the Vorrat scan (pantry-scan-area.js) and the shopping scan (shopping-scan-area.js).
 */
export function scanLookup(raw, { format = null, store = null } = {}) {
    return resolveScan(raw, { index: cache().index, standard: standardCache().index, products: data().products, items: data().items, format, store: store || null });
}

/**
 * Whether a product name has any code (own or a household member's): the Inventur ticks only such missing items.
 * Standard codes do not count (a standard product has a few brands' codes, the user's package may have another).
 */
export function nameHasCode(name) {
    return (cache().counts.get(normalizeName(name)) ?? 0) > 0;
}

/** The live codes (own and the household members') with a normalised code. */
export function codeRowsOf(normalized) {
    return (cache().index.get(normalized?.code) ?? []).filter((row) => row.kind === normalized.kind);
}

/** A product was renamed (products page, edit dialog): the user's own codes of the old name follow. */
export async function renameProductCodes(oldName, newName) {
    if (!db || !newName?.trim() || oldName === newName) return;
    const ids = ownCodesOf(data().productcodes, oldName).map((code) => code.id);
    const docs = await db.productcodes.findByIds(ids).exec();
    await Promise.all([...docs.values()].map((doc) => doc.incrementalPatch({ product_name: newName.trim().slice(0, 255) })));
}

/** An own shop got another tag (code or name): the user's own codes bound to it follow (like the items). */
export async function retagProductCodes(oldTag, newTag) {
    if (!db || !newTag || oldTag === newTag) return;
    const ids = ownCodesAt(data().productcodes, oldTag).map((code) => code.id);
    const docs = await db.productcodes.findByIds(ids).exec();
    await Promise.all([...docs.values()].map((doc) => doc.incrementalPatch({ store: newTag })));
}

/** Own codes of a product name (deleting the product takes them along, unless a standard product keeps the name). */
export function deletableCodesOf(name) {
    const standard = data().products.some((product) => product.is_public && sameName(product.name, name));

    return standard ? [] : ownCodesOf(data().productcodes, name).map((code) => code.id);
}

export async function removeCodes(ids) {
    if (db && ids.length) await db.productcodes.bulkRemove(ids);
}

/**
 * After a fresh `/me`: codes of people the user no longer shares a household with (e.g. a deleted account, whose
 * codes never arrive as deletions) are dropped. Pushing such a deletion is harmless: the server ignores codes the
 * user cannot see and returns the ones still visible (they come back).
 */
export async function pruneForeignCodes(owners) {
    const ids = staleForeignCodes(data().productcodes, owners);
    await removeCodes(ids);
}

export function productCodesArea() {
    return {
        // Product dialog of #/products and of a scan: { name, original, id, own, scanned }, null when closed.
        productDialog: null,
        // «Welches Produkt?» (scanner/code-choice.js): a scanned code several products have, see chooseScanProduct.
        productChoice: null,
        // «Code zuweisen» for an unknown code: { raw, display, format, name }.
        assigning: null,

        /** «Übernehmen» of an Open Food Facts suggestion (`<x-code-suggestion>`): fills the dialog's name field. */
        takeCodeSuggestion(state) {
            return takeSuggestion(state);
        },

        /**
         * Codes of a product name for the dialogs (own first; the household members' read only), then the public
         * standard codes of the name («Standard» with the brand, read only) that no own or household code has.
         */
        codesOf(name) {
            const rows = codeRows(data().productcodes, name);
            const taken = new Set(rows.map((row) => row.code));

            return [...rows, ...standardCodeRows(data().standardcodes, name).filter((row) => !taken.has(row.code))];
        },
        codeCountOf(name) {
            const key = normalizeName(name);

            return (cache().counts.get(key) ?? 0) + (standardCache().counts.get(key) ?? 0);
        },
        /** A typed in-store code (weighed goods, shop labels): the field hints to choose the shop. */
        codeIsInStore(text) {
            const code = normalizeCode(String(text ?? '').replace(/[\s-]/g, ''));

            return code?.kind === 'gtin' && isInStore(code.code);
        },
        /** Whether a product of the name exists (own or standard): the item edit dialog then shows its codes. */
        productKnown(name) {
            return data().products.some((product) => !Alpine.store('undo').hidden(product.id) && sameName(product.name, name));
        },
        /** Shops a code can be bound to (the shops of the edit dialog). */
        codeStoreOptions() {
            return this.choosableStores.map((store) => ({ tag: this.storeTag(store), label: store.name }));
        },

        /**
         * Adds a typed, pasted or scanned code to a product name. Returns an error text for the field ('' = added).
         * A code the user gave another product moves after asking (one per code and shop); `move` moves it without
         * asking (the user picked the product for this very code, e.g. «Mit offenem Eintrag verbinden»).
         */
        async addProductCode(name, raw, store = null, format = null, { move = false } = {}) {
            name = String(name ?? '').trim();
            if (!name) return this.$t('Save the product first.');
            const result = codeToAdd({ raw, name, store, format, codes: data().productcodes, ownerEmail: Alpine.store('sync').user?.email ?? null });
            if (result.error === 'empty') return '';
            if (result.error === 'check') return this.$t('The check digit is wrong. Please check the code.');
            if (result.error) return this.$t('This is not a valid code.');
            if (result.already) return this.$t('“:name” has this code already.', { name });
            if (result.moveFrom && !move && !confirm(this.$t('This code belongs to “:from”. Move it to “:to”?', { from: result.moveFrom, to: name }))) return '';
            await removeCodes(result.replaces);
            await db.productcodes.insert(result.doc);

            return '';
        },
        async removeProductCode(id) {
            const row = data().productcodes.find((code) => code.id === id);
            if (!row?.is_own) return;
            await (await db.productcodes.findOne(id).exec())?.remove();
        },
        async setProductCodeStore(id, store) {
            const doc = await db.productcodes.findOne(id).exec();
            if (!doc || !doc.is_own) return;
            store = store || null;
            // One code per shop: an own duplicate there goes.
            const twins = data().productcodes.filter((code) => code.id !== id && code.is_own && code.code === doc.code
                && (code.store ?? null) === store);
            await removeCodes(twins.map((code) => code.id));
            await doc.incrementalPatch({ store });
        },

        /** Product dialog: an entry of #/products (own or standard) or a product name (scan result). */
        openProduct(entry, { scanned = null } = {}) {
            const name = typeof entry === 'string' ? entry : entry.name;
            const own = typeof entry === 'string'
                ? data().products.find((product) => !product.is_public && !Alpine.store('undo').hidden(product.id) && sameName(product.name, name))
                : (entry.is_public ? null : entry);
            this.productDialog = { name: own?.name ?? name, original: own?.name ?? name, id: own?.id ?? null, own: Boolean(own), scanned };
            this.$nextTick(() => this.$refs.productDialog?.showModal());
        },
        closeProduct() {
            this.$refs.productDialog?.close();
        },
        /** Own product renamed: its codes follow; renamed to an existing product, that one is kept (like saveRename). */
        async saveProduct() {
            const { id, original, own } = this.productDialog ?? {};
            const name = String(this.productDialog?.name ?? '').trim().replace(/\s+/g, ' ');
            if (!own || !name || name === original) return this.closeProduct();
            const doc = await db.products.findOne(id).exec();
            const duplicate = data().products.some((entry) => entry.id !== id && !Alpine.store('undo').hidden(entry.id) && sameName(entry.name, name));
            await renameProductCodes(original, name);
            if (duplicate) await doc?.remove();
            else await doc?.incrementalPatch({ name });
            this.closeProduct();
        },

        /**
         * A keyboard-wedge scan (or a typed code) outside of a «Code» field: the product of the code opens, an
         * unknown code offers «Zuweisen», several products a choice. On #/products the code goes into the search.
         */
        handleScan(raw, { format = null } = {}) {
            // In the Vorrat (all places or one) a scan applies the Vorrat scan mode there (pantry-scan-area.js).
            if (this.route?.view === 'pantry') {
                window.dispatchEvent(new CustomEvent(PANTRY_SCAN_EVENT, { detail: { raw: String(raw), format } }));
                return;
            }
            // On the lists tab («Alle Listen» or one list) a scan is a shopping scan (shopping-scan-area.js).
            if (SHOPPING_VIEWS.includes(this.route?.view) && this.shoppingScanned) {
                this.shoppingScanned({ raw: String(raw), format });
                return;
            }
            const result = resolveScan(raw, { index: cache().index, products: data().products, items: data().items, format });
            if (!result) {
                Alpine.store('notice').show(this.$t('No valid code: :code', { code: String(raw).slice(0, 40) }));
                return;
            }
            const { normalized } = result;
            const display = normalized.kind === 'gtin' ? displayCode(normalized.code, normalized.format) : normalized.code;
            const onProducts = this.route?.view === 'products';
            if (onProducts) {
                this.catalogSearch = display;
                this.catalogLimit = 200;
            }
            if (result.status === 'found') {
                Alpine.store('notice').show(this.$t(':name found', { name: result.name }));
                if (!onProducts) this.openProduct(result.product ?? result.name, { scanned: display });
                return;
            }
            if (result.status === 'ambiguous') {
                this.chooseScanProduct({ lookup: result }).then((choice) => choice && this.openProduct(choice.name, { scanned: display }));
                return;
            }
            Alpine.store('notice').show(this.$t('Unknown code :code', { code: display }), {
                action: { label: this.$t('Assign'), run: () => this.openAssign(raw, format) },
                delay: 8000,
            });
        },

        /**
         * «Welches Produkt?» for an ambiguous scan (`lookup` of scanLookup/resolveScan with status 'ambiguous'): the
         * products as a radio list with their shops and owners, «Nur noch diese Zuordnung (für dich)» and, for an
         * in-store code with a current `store`, «Nur bei <Laden> merken». Resolves with { name } once the dialog is
         * closed (the writes on the user's own codes are done then), or null when it was closed without a choice. The
         * scan dialog's camera pauses meanwhile.
         */
        chooseScanProduct({ lookup, store = null }) {
            const { normalized } = lookup;
            const rows = codeRowsOf(normalized);
            const names = lookup.options.map((option) => option.name);
            const previous = this.productChoice;
            previous?.resolve(null);

            return new Promise((resolve) => {
                pauseScanner();
                this.productChoice = {
                    display: normalized.kind === 'gtin' ? displayCode(normalized.code, normalized.format) : normalized.code,
                    code: { kind: normalized.kind, code: normalized.code, format: normalized.format ?? null },
                    options: choiceOptions(rows, names, { store }),
                    store: store || null,
                    selected: '',
                    only: false,
                    bind: false,
                    chosen: null,
                    resolve,
                };
                this.$nextTick(() => {
                    const dialog = this.$refs.productChoiceDialog;
                    if (dialog && !dialog.open) dialog.showModal();
                });
            });
        },
        /** «Nur bei <Laden> merken» is offered for the selected product (in-store code, a current shop, not bound yet). */
        choiceCanBind() {
            const choice = this.productChoice;
            if (!choice?.selected) return false;

            return canBindCode(choice.code, codeRowsOf(choice.code), choice.selected, choice.store);
        },
        /** «Übernehmen»: the writes on the user's own codes, then the dialog closes and the caller gets the product. */
        async submitProductChoice() {
            const choice = this.productChoice;
            if (!choice?.selected) return;
            const name = choice.selected;
            const writes = choiceWrites(codeRowsOf(choice.code), {
                name, only: choice.only, bindStore: choice.bind && this.choiceCanBind() ? choice.store : null,
            });
            await removeCodes(writes.remove);
            for (const { id, store } of writes.patch) {
                await (await db.productcodes.findOne(id).exec())?.incrementalPatch({ store });
            }
            for (const row of writes.insert) {
                await db.productcodes.insert({
                    id: uuid7(), kind: choice.code.kind, code: choice.code.code, format: choice.code.format, product_name: row.product_name.slice(0, 255),
                    store: row.store, match: null, is_own: true, owner_email: Alpine.store('sync').user?.email ?? null,
                });
            }
            choice.chosen = { name };
            closeDialogThen(this.$refs.productChoiceDialog, () => {
                resumeScanner();
                choice.resolve(choice.chosen);
            });
        },
        /** `close` of the dialog: without a choice the caller gets null and the camera goes on. */
        productChoiceClosed() {
            const choice = this.productChoice;
            this.productChoice = null;
            if (!choice || choice.chosen) return;
            resumeScanner();
            choice.resolve(null);
        },
        /** Where an option's codes apply and whose they are: «Migros · deine Zuordnung», «Überall · anna@… (Haushalt)». */
        choiceInfo(option) {
            const stores = option.stores.map((tag) => (tag ? this.storeLabel(tag) : this.$t('Everywhere')));
            const owners = [option.own ? this.$t('yours') : null, ...option.owners.map((email) => this.$t(':email (household)', { email }))];

            return [stores.join(', '), owners.filter(Boolean).join(', ')].filter(Boolean).join(' · ');
        },

        /**
         * «Code scannen» (camera, single shot): `onResult` gets the code ({ raw, format, kind, code, display, label })
         * after the scan dialog closed. Product dialogs add it, the #/products search searches it.
         */
        scanCode(onResult, { title = null } = {}) {
            openScanner({ mode: 'single', continuous: false, title: title ?? this.$t('Scan code'), onResult });
        },
        /** «Code zuweisen» with a code scanned again by the camera (the keyboard scanner may have misread it). */
        rescanAssign(result) {
            if (!this.assigning || !result) return;
            Object.assign(this.assigning, { raw: result.raw, format: result.format, display: result.display, error: '', suggestion: null });
            suggestCode(this.assigning, { raw: result.raw, format: result.format }, () => this.assigning);
        },

        /** «Code zuweisen»: pick or type the product an unknown code belongs to. */
        openAssign(raw, format = null) {
            const normalized = resolveScan(raw, { format })?.normalized;
            if (!normalized) return;
            this.assigning = {
                raw: String(raw), format, error: '',
                display: normalized.kind === 'gtin' ? displayCode(normalized.code, normalized.format) : normalized.code,
                name: '', store: '', suggestion: null,
            };
            suggestCode(this.assigning, normalized, () => this.assigning);
            this.$nextTick(() => {
                this.$refs.assignDialog?.showModal();
                requestAnimationFrame(() => this.$refs.assignDialog?.querySelector('input')?.focus());
            });
        },
        async saveAssign() {
            const { raw, format, store } = this.assigning;
            const name = String(this.assigning.name ?? '').trim().replace(/\s+/g, ' ');
            if (!name) return;
            const error = await this.addProductCode(name, raw, store || null, format);
            if (error) {
                this.assigning.error = error;
                return;
            }
            // A new name becomes an own product (suggestions, #/products), like a typed item.
            if (!data().products.some((product) => !Alpine.store('undo').hidden(product.id) && sameName(product.name, name))) {
                await db.products.insert({ id: uuid7(), name: name.slice(0, 255) });
            }
            const { display } = this.assigning;
            closeDialogThen(this.$refs.assignDialog, () => this.openProduct(name, { scanned: display }));
        },

        /** Undoable deletion of an own product (#/products) with its own codes. */
        deleteProductWithCodes(entry) {
            const ids = deletableCodesOf(entry.name);
            const message = ids.length
                ? this.$t('“:name” and :count codes deleted', { name: entry.name, count: ids.length })
                : this.$t('“:name” deleted', { name: entry.name });
            Alpine.store('undo').schedule([entry.id, ...ids], message, async () => {
                await (await db.products.findOne(entry.id).exec())?.remove();
                await removeCodes(ids);
            });
        },
    };
}
