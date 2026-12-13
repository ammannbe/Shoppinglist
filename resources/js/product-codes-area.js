import Alpine from 'alpinejs';
import { displayCode, isInStore, normalizeCode } from './barcodes.js';
import { codesIndex, resolveScan, staleForeignCodes } from './code-resolver.js';
import { normalizeName, sameName, uuid7 } from './helpers.js';
import { closeDialogThen } from './layers.js';
import { openScanner } from './scanner/scan-dialog.js';
import { codeCounts, codeRows, codeToAdd, ownCodesAt, ownCodesOf } from './product-codes.js';

// Product codes on the device (RxDB `productcodes`, synced in the background, docs/barcode-scanning-plan.md phase 1):
// the product dialog of #/products (name + codes), the codes in the item edit dialog, the scan result of a
// keyboard-wedge scanner (scanner/wedge.js) and the renaming hooks. Everything is local (offline). app.js hands over
// the database (setCodesDatabase), keeps Alpine.store('data').productcodes up to date and spreads the mixin
// `productCodesArea()` into its root component (methods only: a spread mixin would evaluate getters).

let db = null;

/** A keyboard-wedge scan in the Vorrat (no dialog open): pantry-scan-area.js applies the current scan mode. */
export const PANTRY_SCAN_EVENT = 'pantry-scan';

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

/**
 * A scanned or typed code resolved against the local codes (cached index), products and items (code-resolver.js
 * `resolveScan`): null for a value that is no storable code. Used by the Vorrat scan (pantry-scan-area.js).
 */
export function scanLookup(raw, { format = null } = {}) {
    return resolveScan(raw, { index: cache().index, products: data().products, items: data().items, format });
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
        // A scanned code several products have: { display, options }.
        codeChoice: null,
        // «Code zuweisen» for an unknown code: { raw, display, format, name }.
        assigning: null,

        /** Codes of a product name for the dialogs (own first; the household members' read only). */
        codesOf(name) {
            return codeRows(data().productcodes, name);
        },
        codeCountOf(name) {
            return cache().counts.get(normalizeName(name)) ?? 0;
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
         * A code the user gave another product moves after asking (one per code and shop).
         */
        async addProductCode(name, raw, store = null, format = null) {
            name = String(name ?? '').trim();
            if (!name) return this.$t('Save the product first.');
            const result = codeToAdd({ raw, name, store, format, codes: data().productcodes, ownerEmail: Alpine.store('sync').user?.email ?? null });
            if (result.error === 'empty') return '';
            if (result.error === 'check') return this.$t('The check digit is wrong. Please check the code.');
            if (result.error) return this.$t('This is not a valid code.');
            if (result.already) return this.$t('“:name” has this code already.', { name });
            if (result.moveFrom && !confirm(this.$t('This code belongs to “:from”. Move it to “:to”?', { from: result.moveFrom, to: name }))) return '';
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
                this.codeChoice = { display, options: result.options };
                this.$nextTick(() => this.$refs.codeChoiceDialog?.showModal());
                return;
            }
            Alpine.store('notice').show(this.$t('Unknown code :code', { code: display }), {
                action: { label: this.$t('Assign'), run: () => this.openAssign(raw, format) },
                delay: 8000,
            });
        },
        chooseCodeOption(option) {
            const display = this.codeChoice?.display ?? null;
            closeDialogThen(this.$refs.codeChoiceDialog, () => this.openProduct(option.name, { scanned: display }));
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
            Object.assign(this.assigning, { raw: result.raw, format: result.format, display: result.display, error: '' });
        },

        /** «Code zuweisen»: pick or type the product an unknown code belongs to. */
        openAssign(raw, format = null) {
            const normalized = resolveScan(raw, { format })?.normalized;
            if (!normalized) return;
            this.assigning = {
                raw: String(raw), format, error: '',
                display: normalized.kind === 'gtin' ? displayCode(normalized.code, normalized.format) : normalized.code,
                name: '', store: '',
            };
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
