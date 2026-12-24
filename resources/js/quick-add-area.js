import { dismissCheckoffHints } from './checkoff-hint.js';
import { mergedAmount, sameName } from './helpers.js';
import { parseItems } from './item-phrase.js';
import { closeDialogThen } from './layers.js';
import {
    CONFIRM_DELAY, closesOnBlur, defaultTarget, LIST_TARGET_KEY, PLACE_TARGET_KEY, refocus, revealAndFocus, watchViewport,
} from './quick-add.js';

// Quick add composer (<x-quick-add>): the «+» button at the bottom right of the lists tab and of the Vorrat opens a
// compact entry docked on top of the on-screen keyboard (quick-add.js). The field is focused right away; adding
// clears it and keeps the focus (the buttons do not take it), so the keyboard stays open for the next item. A short
// confirmation names the list it went to. In «Alle Listen» / «Alle Orte» the target is a chip (native select) on top:
// the last list used with the composer, else the list of the newest item; the «+» of a section opens it for that
// list. Closes with ✕, the backdrop, Escape, back (it is a <dialog>, layers.js) or when the field is empty and loses
// the focus. Reads and writes the local database only (works offline).

/**
 * @param {object} options
 * @param {'lists'|'pantry'} [options.kind]
 * @param {() => boolean} options.shown the tab is shown (the «+» is visible, leaving it closes the composer)
 * @param {() => { id: string, name: string }[]} options.targets lists (or places) that can be chosen
 * @param {() => string|null} options.fixed the list/place shown alone (no choice), null in «Alle …»
 * @param {(listId: string) => object[]} options.itemsOf items of a list
 * @param {() => string[]} options.units known units
 * @param {() => string[]} [options.products] product names (an enumeration keeps «Salz und Pfeffer» together)
 * @param {(listId: string, parsed: object) => Promise<unknown>} options.add new item on a list
 * @param {(id: string, patch: object) => Promise<unknown>} options.update
 * @param {Storage} [options.storage]
 * @param {Window} [options.win]
 */
/** The fields of a new item (the note only when there is one, e.g. «ein paar»). */
function fieldsOf(parsed) {
    const fields = { name: parsed.name, amount: parsed.amount ?? null, unit: parsed.unit ?? null };
    if (parsed.note) fields.note = parsed.note;

    return fields;
}

export function quickAdd({
    kind = 'lists', shown, targets, fixed, itemsOf, units, products = () => [], add, update, storage = globalThis.localStorage, win = globalThis.window,
}) {
    const key = kind === 'pantry' ? PLACE_TARGET_KEY : LIST_TARGET_KEY;
    let stopViewport = null;
    let confirmTimer = null;

    return {
        kind,
        composing: false,
        text: '',
        // Chosen list in «Alle …» (the fixed one wins).
        targetId: null,
        // Same product open on the target list: { listId, existing, parsed, merged }.
        duplicate: null,
        // Several items typed or dictated at once («Eier, Milch und zwei Packungen Pasta»): a preview before adding,
        // { listId, rows: [{ key, parsed, existing, merged, selected }] } (item-phrase.js parseItems).
        batch: null,
        // «Milch zu «Wocheneinkauf» hinzugefügt» (aria-live), cleared after CONFIRM_DELAY.
        confirmation: '',
        // Keyboard inset (px) and visible height while open (quick-add.js watchViewport).
        inset: 0,
        room: null,

        init() {
            this.$watch?.(() => shown(), (value) => { if (!value) this.close(); });
        },

        get fixedId() {
            return fixed();
        },
        get targetOptions() {
            return targets();
        },
        get target() {
            const id = fixed() ?? this.targetId;

            return targets().find((target) => target.id === id) ?? null;
        },
        /** Open items of the target, marked in the suggestions. */
        get targetOpenItems() {
            return this.target ? itemsOf(this.target.id).filter((item) => !item.done) : [];
        },
        get fabVisible() {
            return Boolean(shown()) && !this.composing && targets().length > 0;
        },

        field() {
            return this.$refs.composer?.querySelector('[data-quick-input]') ?? null;
        },

        /** Opens the composer (the «+», or the «+» of a section with its list) and focuses the field in the same tap. */
        start(listId = null) {
            const offered = targets();
            this.targetId = defaultTarget({
                targets: offered,
                fixed: listId ?? fixed(),
                remembered: storage?.getItem(key) ?? null,
                items: offered.flatMap((target) => itemsOf(target.id)),
            });
            this.duplicate = null;
            this.batch = null;
            this.composing = true;
            revealAndFocus(this.$refs.composer, this.field());
            // The «Erledigt» hint of the lists would sit on top of the composer (the change stays); after the focus (iOS).
            if (this.$store?.undo) dismissCheckoffHints(this.$store.undo);
            stopViewport?.();
            stopViewport = win ? watchViewport(win, (inset, height) => { this.inset = inset; this.room = height; }) : null;
        },

        close() {
            if (this.$refs.composer?.open) this.$refs.composer.close();
            else this.closed();
        },
        /** The dialog closed (✕, backdrop, Escape, back, blur): forget the text and stop following the viewport. */
        closed() {
            this.composing = false;
            this.text = '';
            this.duplicate = null;
            this.batch = null;
            this.inset = 0;
            this.room = null;
            stopViewport?.();
            stopViewport = null;
        },
        /** Escape: the first one closes the suggestions (the field handles it), the next one the composer. */
        escape(event) {
            if (event?.target?.getAttribute?.('aria-expanded') === 'true') return;
            this.close();
        },
        /** Focus moved: close when it left the composer and nothing is typed (quick-add.js closesOnBlur). */
        focusLeft() {
            setTimeout(() => {
                if (!this.composing) return;
                const composer = this.$refs.composer;
                const active = composer?.ownerDocument?.activeElement ?? null;
                if (closesOnBlur({ text: this.text, insideComposer: Boolean(active && composer.contains(active)), pending: Boolean(this.duplicate || this.batch) })) {
                    this.close();
                }
            }, 0);
        },

        chooseTarget(id) {
            this.targetId = id;
            this.duplicate = null;
            if (this.batch) this.batch = this.batchFor(id, this.batch.rows.map((row) => row.parsed));
            this.keepFocus();
        },

        keepFocus() {
            const focus = () => refocus(this.field());
            if (this.$nextTick) this.$nextTick(focus);
            else focus();
        },

        /**
         * Adds the typed item to the target; the same product open there asks first (merge or add anyway). Several
         * items at once (an enumeration, number words: item-phrase.js) show a preview first (`batch`).
         */
        async submit() {
            const target = this.target;
            const entries = parseItems(this.text, units(), { known: products() });
            if (!target || !entries.length) return;
            // Clear before awaiting, the next entry may already be typed.
            this.text = '';
            this.keepFocus();
            if (entries.length > 1) {
                this.duplicate = null;
                this.batch = this.batchFor(target.id, entries);
                return;
            }
            const parsed = fieldsOf(entries[0]);
            const existing = itemsOf(target.id).find((item) => !item.done && sameName(item.name, parsed.name));
            if (existing) {
                this.duplicate = { listId: target.id, existing, parsed, merged: mergedAmount(existing, parsed) };
                return;
            }
            this.duplicate = null;
            await this.insert(target, parsed);
        },

        /** Preview rows of several items for a list: open items of the name are merged when the units allow it. */
        batchFor(listId, entries) {
            const open = itemsOf(listId).filter((item) => !item.done);

            return {
                listId,
                rows: entries.map((parsed, index) => {
                    const existing = open.find((item) => sameName(item.name, parsed.name)) ?? null;

                    return { key: `${index}:${parsed.name}`, parsed, existing, merged: existing ? mergedAmount(existing, parsed) : null, selected: true };
                }),
            };
        },
        get batchSelected() {
            return this.batch ? this.batch.rows.filter((row) => row.selected).length : 0;
        },
        toggleBatchRow(key) {
            const row = this.batch?.rows.find((each) => each.key === key);
            if (row) row.selected = !row.selected;
            this.keepFocus();
        },
        cancelBatch() {
            this.batch = null;
            this.keepFocus();
        },
        /** Adds the ticked rows of the preview: merged into the open item of the name, else a new item. */
        async addBatch() {
            const batch = this.batch;
            const target = targets().find((each) => each.id === batch?.listId);
            if (!batch || !target) return;
            this.batch = null;
            const rows = batch.rows.filter((row) => row.selected);
            for (const row of rows) {
                if (row.existing && row.merged !== null) await update(row.existing.id, { amount: row.merged, unit: row.existing.unit ?? row.parsed.unit });
                else await add(target.id, fieldsOf(row.parsed));
            }
            if (rows.length) {
                storage?.setItem(key, target.id);
                const message = kind === 'pantry' ? ':count items added to “:place”' : ':count items added to “:list”';
                this.confirm(this.$t(message, { count: rows.length, list: target.name, place: target.name }));
            }
            this.keepFocus();
        },

        /** The microphone: the voice sheet for the composer's target (after the composer's layer entry is gone). */
        openVoice() {
            const target = this.target;
            if (!target) return;
            const open = () => win?.dispatchEvent(new CustomEvent('voice-open', { detail: { kind: kind === 'pantry' ? 'pantry' : 'lists', listId: target.id } }));
            if (this.$refs.composer?.open) closeDialogThen(this.$refs.composer, open);
            else open();
        },

        async insert(target, parsed) {
            await add(target.id, parsed);
            storage?.setItem(key, target.id);
            const message = kind === 'pantry' ? '“:name” added to “:place”' : '“:name” added to “:list”';
            this.confirm(this.$t(message, { name: parsed.name, list: target.name, place: target.name }));
            this.keepFocus();
        },

        async addDuplicate() {
            const { listId, parsed } = this.duplicate;
            this.duplicate = null;
            const target = targets().find((each) => each.id === listId);
            if (target) await this.insert(target, parsed);
            this.keepFocus();
        },

        async mergeDuplicate(amountText = (value) => String(value)) {
            const { listId, existing, parsed, merged } = this.duplicate;
            this.duplicate = null;
            const unit = existing.unit ?? parsed.unit;
            await update(existing.id, { amount: merged, unit });
            storage?.setItem(key, listId);
            const target = targets().find((each) => each.id === listId);
            this.confirm(this.$t('“:name” now :amount (“:list”)', { name: existing.name, amount: amountText({ amount: merged, unit }), list: target?.name ?? '' }));
            this.keepFocus();
        },

        confirm(message) {
            this.confirmation = message;
            clearTimeout(confirmTimer);
            confirmTimer = setTimeout(() => { this.confirmation = ''; }, CONFIRM_DELAY);
        },
    };
}
