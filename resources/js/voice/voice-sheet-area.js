import Alpine from 'alpinejs';
import { createApi, HttpError } from '../api.js';
import { detectPlatform } from '../install.js';
import { closeDialogThen } from '../layers.js';
import { offlineTips } from '../offline-tip.js';
import { pantryLists, shoppingLists } from '../pantry.js';
import { applyInventory } from '../scanner/inventory.js';
import { contextNames, mergeEntries, previewRows, previewSummary, previewWrites } from './preview.js';
import { createRecognizer, extensionOf, micTexts, micUnavailable, segmentAdapter } from './recognizer.js';
import {
    addSentence, newVoiceSession, parseVoiceSession, removeSentence, sessionHasContent, setRowChoice, setRowEdit, VOICE_HOLD_KEY, VOICE_KEY,
} from './session.js';

// Voice input sheet (<x-voice-sheet>, once in app.blade.php, the pattern of <x-scan-dialog>): opened by the microphone
// of the quick add composer (window event `voice-open` { kind, listId }). Speech → sentences (recognizer.js: clips at
// speech pauses → POST /voice/transcribe) → the live transcript (pending grey, final black) → the preview (preview.js:
// neu / mehr / wieder da / entfällt / unverändert, each row can be unticked and edited) → «Übernehmen» writes all of it
// at once (applyInventory: all or nothing) with ONE undo toast (8 s). Nothing is written before. «Fertig» only stops the
// recording; ✕/back close and keep the session (session.js, device only, account bound). «Tippen statt sprechen» uses
// the same parsing (works offline). Before the first recording the opt-in with the privacy text (`/me` `voice`).
// The microphone is greyed out offline (<x-offline-tip>); a ready preview can still be applied offline (RxDB only).
// While recording: the screen wake lock (where supported), no navigation (iOS home screen apps forget the microphone
// permission on a URL change), auto stop after 20 s silence / 10 min.

export const UNDO_DELAY = 8000;
const OWNER_KEY = 'shoppinglist.owner';

const defaultApi = createApi();

/**
 * @param {object} options callbacks of the app (like pantryArea's)
 * @param {(listId: string) => object[]} options.itemsOf
 * @param {() => string[]} options.units
 * @param {() => object[]} options.lists all lists and places (not hidden ones)
 * @param {() => string[]} [options.products] product names
 * @param {(listId: string, fields: object) => Promise<string>} options.insert
 * @param {(id: string, patch: object) => Promise<void>} options.patch
 * @param {(id: string) => Promise<object|null>} options.getItem
 * @param {(ids: string[]) => Promise<void>} options.remove
 */
export function voiceSheet({
    itemsOf, units, lists, products = () => [], insert, patch, getItem, remove,
    api = defaultApi, adapter = () => segmentAdapter(), storage = globalThis.localStorage, nav = globalThis.navigator, doc = globalThis.document,
}) {
    // Not reactive: the recognizer holds the MediaStream, the wake lock is a sentinel.
    let recognizer = null;
    let lock = null;
    const owner = () => storage?.getItem(OWNER_KEY) || null;

    return {
        ...offlineTips(),
        open: false,
        // intro (opt-in + privacy) | ready | listening | unavailable
        phase: 'ready',
        reason: null,
        session: null,
        // Sentences being recognized (not stored): { id, status: pending|empty|error, error }.
        pending: [],
        level: 0,
        speaking: false,
        holdMode: false,
        holding: false,
        typed: '',
        error: '',
        busy: false,
        // aria-live: one short summary per sentence.
        announcement: '',
        editing: null,

        init() {
            this.watchOfflineTip?.();
            this.holdMode = storage?.getItem(VOICE_HOLD_KEY) === '1';
            doc?.addEventListener?.('visibilitychange', () => {
                if (doc.visibilityState === 'hidden' && this.phase === 'listening') this.stopListening('hidden');
                else if (doc.visibilityState === 'visible' && this.phase === 'listening') this.keepAwake();
            });
        },

        get voice() {
            return this.$store?.sync?.user?.voice ?? null;
        },
        get target() {
            return lists().find((list) => list.id === this.session?.target) ?? null;
        },
        get pantry() {
            return this.session?.kind === 'pantry';
        },
        get targets() {
            return this.pantry ? pantryLists(lists()) : shoppingLists(lists());
        },
        get privacyText() {
            return this.$t('Your recording goes to the AI provider for recognition (currently :provider) and is not stored. Recognised sentences and the names of the entries in the chosen area are sent along for the interpretation.', { provider: this.voice?.provider ?? '' });
        },
        get unavailable() {
            return this.reason ? micTexts(this.reason, detectPlatform()) : null;
        },
        get rows() {
            if (!this.session || !this.target) return [];
            const entries = mergeEntries(this.session.sentences, units(), products());

            return previewRows({
                entries, items: itemsOf(this.target.id), listId: this.target.id, pantry: this.pantry, choices: this.session.choices, edits: this.session.edits,
            });
        },
        get summary() {
            return previewSummary(this.rows);
        },
        /** The second line of «Übernehmen»: «2 neu · 1 geändert · 0 entfallen». */
        get applyCounts() {
            const { added, changed, removed } = this.summary;

            return this.$t(':added new · :changed changed · :removed removed', { added, changed, removed });
        },
        get applyLabel() {
            const { added, changed, removed } = this.summary;

            return this.$t('Apply (:added new · :changed changed · :removed removed)', { added, changed, removed });
        },
        get transcript() {
            const said = (this.session?.sentences ?? []).map((sentence) => ({ ...sentence, status: 'final' }));

            return [...said, ...this.pending];
        },

        // ---- opening, closing, the session

        /** Window event `voice-open` { kind, listId }: the session of that list/place, else a new one. */
        openSheet({ kind = 'lists', listId = null } = {}) {
            if (!this.voice) return;
            const stored = parseVoiceSession(storage?.getItem(VOICE_KEY) ?? null, owner());
            const target = listId ?? stored?.target ?? null;
            this.session = stored && stored.kind === kind && stored.target === target
                ? stored
                : newVoiceSession({ owner: owner(), kind, target: target ?? this.targetsFor(kind)[0]?.id ?? null });
            this.save();
            this.error = '';
            this.reason = null;
            this.pending = [];
            this.editing = null;
            this.phase = this.voice.enabled ? 'ready' : 'intro';
            if (!this.open) this.$refs.dialog?.showModal?.();
            this.open = true;
        },
        targetsFor(kind) {
            return kind === 'pantry' ? pantryLists(lists()) : shoppingLists(lists());
        },
        save(session = this.session) {
            this.session = session;
            try {
                if (session) storage?.setItem(VOICE_KEY, JSON.stringify(session));
                else storage?.removeItem(VOICE_KEY);
            } catch {
                // Private mode: kept for this page only.
            }
        },
        chooseTarget(id) {
            this.save({ ...this.session, target: id, choices: {}, edits: {} });
        },
        /** ✕, back, Esc: stops recording, the session stays for the next time. */
        close() {
            this.stopListening('closed');
            this.$refs.dialog?.close?.();
        },
        closed() {
            this.stopListening('closed');
            this.open = false;
            this.editing = null;
        },

        // ---- opt-in and permission

        /** «Spracheingabe einschalten»: the opt-in of the privacy text (stored on the server, checked there too). */
        async enable() {
            this.$store?.prefs?.set?.('voice_input', true);
            const user = this.$store?.sync?.user;
            if (user?.voice) user.voice = { ...user.voice, enabled: true };
            this.phase = 'ready';
        },

        // ---- recording

        toggleListening() {
            if (this.phase === 'listening') this.stopListening('user');
            else this.startListening();
        },
        async startListening() {
            if (this.phase === 'listening' || this.busy) return;
            if (!this.$store?.sync?.online) {
                this.showOfflineTip?.('voice-mic');
                return;
            }
            const blocked = micUnavailable();
            if (blocked) {
                this.reason = blocked;
                this.phase = 'unavailable';
                return;
            }
            this.error = '';
            this.reason = null;
            this.busy = true;
            recognizer = createRecognizer({
                adapter: adapter(),
                transcribe: (blob, meta) => this.transcribe(blob, meta),
                onSentence: (sentence) => this.sentence(sentence),
                onLevel: (level) => { this.level = level; },
                onSpeech: (active) => { this.speaking = active; },
                onState: (state, reason) => this.recognizerState(state, reason),
            });
            await recognizer.start();
            this.busy = false;
            if (recognizer?.running && this.holdMode) recognizer.setHoldMode(true);
        },
        recognizerState(state, reason) {
            if (state === 'listening') {
                this.phase = 'listening';
                this.keepAwake();
            } else if (state === 'error') {
                this.busy = false;
                this.reason = reason;
                this.phase = 'unavailable';
                this.releaseLock();
            } else if (state === 'stopped') {
                this.phase = 'ready';
                this.speaking = false;
                this.level = 0;
                this.releaseLock();
                if (reason === 'silence') this.announcement = this.$t('Recording stopped after a long pause.');
                if (reason === 'max') this.announcement = this.$t('Recording stopped after 10 minutes.');
            }
        },
        /** «Fertig»: stops the recording only (never applies). */
        stopListening(reason = 'user') {
            recognizer?.stop(reason);
            recognizer = null;
            this.holding = false;
            if (this.phase === 'listening') this.phase = 'ready';
            this.releaseLock();
        },
        retry() {
            this.reason = null;
            this.phase = 'ready';
            this.startListening();
        },
        setHoldMode(on) {
            this.holdMode = Boolean(on);
            storage?.setItem(VOICE_HOLD_KEY, this.holdMode ? '1' : '0');
            recognizer?.setHoldMode(this.holdMode);
        },
        /** Hold-to-talk: pressing the microphone records, releasing sends the clip. */
        async press() {
            if (!this.holdMode) return;
            this.holding = true;
            if (this.phase !== 'listening') await this.startListening();
            if (this.holding) recognizer?.hold(true);
        },
        release() {
            if (!this.holdMode || !this.holding) return;
            this.holding = false;
            recognizer?.hold(false);
        },
        async keepAwake() {
            if (lock || !nav?.wakeLock?.request) return;
            try {
                lock = await nav.wakeLock.request('screen');
                lock?.addEventListener?.('release', () => { lock = null; });
            } catch {
                // Not allowed (battery saver, iframe): recording works anyway.
                lock = null;
            }
        },
        releaseLock() {
            lock?.release?.().catch?.(() => {});
            lock = null;
        },

        /** One clip to text (POST /voice/transcribe) with the names of the target as context. */
        async transcribe(blob, { durationMs }) {
            const form = new FormData();
            const type = blob.type || 'audio/webm';
            form.append('audio', blob, `voice.${extensionOf(type)}`);
            form.append('duration_ms', String(Math.max(1, Math.min(30000, Math.round(durationMs || 1)))));
            for (const name of this.keywords()) form.append('keywords[]', name);
            try {
                const { text } = await api.post('/voice/transcribe', form);

                return text ?? '';
            } catch (error) {
                const status = error instanceof HttpError ? error.status : null;
                // Limits, opt-in, budget: no use going on.
                if ([403, 429].includes(status)) this.stopListening('refused');
                this.error = status === 429 || status === 403 || status === 503
                    ? (error.body?.message ?? this.$t('The AI request failed.'))
                    : this.$t('A sentence could not be recognised. Please say it again.');
                throw error;
            }
        },
        keywords() {
            const target = this.target;

            return contextNames({ items: target ? itemsOf(target.id) : [], lists: this.targets, units: [] });
        },
        sentence({ id, status, text, error }) {
            if (status === 'final') {
                this.pending = this.pending.filter((entry) => entry.id !== id);
                this.save(addSentence(this.session, { id, text }));
                this.announce(id);
            } else if (status === 'pending') {
                this.pending = [...this.pending, { id, status, text: '' }];
            } else {
                // Nothing recognized or failed: the grey line goes after a moment.
                this.pending = this.pending.map((entry) => (entry.id === id ? { ...entry, status, error } : entry));
                setTimeout(() => { this.pending = this.pending.filter((entry) => entry.id !== id); }, status === 'error' ? 4000 : 1500);
            }
        },
        /** aria-live: «Drei Eier: neu, Mehl: mehr» for the products of one sentence. */
        announce(id) {
            const rows = this.rows.filter((row) => row.from?.includes(id));
            this.announcement = rows.map((row) => `${row.name}: ${this.changeLabel(row)}`).join(', ');
        },
        changeLabel(row) {
            return this.$t({ new: 'new', more: 'more', reopen: 'back again', gone: 'removed', same: 'unchanged', less: 'less', set: 'set' }[row.change] ?? row.change);
        },

        // ---- typed fallback, rows

        /** «Tippen statt sprechen»: the same parsing as a spoken sentence (offline too). */
        submitTyped() {
            const said = this.typed.trim();
            if (!said || !this.session) return;
            const id = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
            this.save(addSentence(this.session, { id, text: said, source: 'typed' }));
            this.typed = '';
            this.announce(id);
        },
        removeSentence(id) {
            this.save(removeSentence(this.session, id));
        },
        toggleRow(key) {
            const row = this.rows.find((each) => each.key === key);
            if (row && row.change !== 'same') this.save(setRowChoice(this.session, key, !row.selected));
        },
        editRow(key) {
            const row = this.rows.find((each) => each.key === key);
            if (row) this.editing = { key, name: row.name, amount: row.amount ?? '', unit: row.unit ?? '' };
        },
        saveEdit() {
            const edit = this.editing;
            if (!edit) return;
            this.editing = null;
            if (!String(edit.name).trim()) return;
            this.save(setRowEdit(this.session, edit.key, { name: String(edit.name), amount: edit.amount === '' ? null : Number(String(edit.amount).replace(',', '.')), unit: edit.unit }));
        },

        // ---- apply, discard

        /** «Übernehmen»: every ticked row at once (all or nothing), then ONE undo toast that also brings the session back. */
        async apply() {
            const session = this.session;
            const target = this.target;
            if (!session || !target || this.busy) return;
            this.stopListening('apply');
            const writes = previewWrites(this.rows, target.id);
            if (!writes.updates.length && !writes.adds.length) return;
            this.busy = true;
            this.error = '';
            let applied;
            try {
                applied = await applyInventory(writes, null, {
                    getItem, updateItem: patch, addItem: (listId, fields) => insert(listId, { ...fields }), removeItems: remove,
                    createList: async () => null, restockCopy: async () => ({ listId: null, list: '', copyId: null }), removeList: async () => {},
                });
            } catch (error) {
                console.error(error);
                this.busy = false;
                this.error = this.$t('The changes could not be applied. Nothing was changed, please try again.');
                return;
            }
            this.busy = false;
            const count = writes.updates.length + writes.adds.length;
            this.save(null);
            const message = this.$t(':count changes in “:list”', { count, list: target.name });
            closeDialogThen(this.$refs.dialog, () => {
                Alpine.store('undo').schedule([], message, async () => {}, async () => {
                    await applied.undo();
                    this.save(session);
                }, { delay: UNDO_DELAY });
            });
        },
        /** «Verwerfen»: the session goes (undo brings it back). */
        discard() {
            const session = this.session;
            this.stopListening('discard');
            this.save(null);
            closeDialogThen(this.$refs.dialog, () => {
                if (sessionHasContent(session)) {
                    Alpine.store('undo').schedule([], this.$t('Voice input discarded'), async () => {}, async () => this.save(session), { delay: UNDO_DELAY });
                }
            });
        },
    };
}
