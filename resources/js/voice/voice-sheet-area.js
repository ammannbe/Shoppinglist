import Alpine from 'alpinejs';
import { createApi, HttpError } from '../api.js';
import { detectPlatform } from '../install.js';
import { closeDialogThen } from '../layers.js';
import { offlineTips } from '../offline-tip.js';
import { pantryLists, shoppingLists } from '../pantry.js';
import { applyInventory } from '../scanner/inventory.js';
import { parseItems } from '../item-phrase.js';
import { mergedAmount } from '../helpers.js';
import { ALL_PLACES } from '../scanner/inventory.js';
import { voicePrivacyText } from './privacy.js';
import { itemRefs, similarName } from './match.js';
import {
    CREATE_UNIT, entryKey, localOperations, pantryRows, pantrySummary, pantryWrites, previewContext, resolveOperations, scopeItems, unitChoiceKey, unitsToCreate,
} from './pantry-diff.js';
import { contextNames, previewRows, previewSummary, previewWrites, voiceEntries } from './preview.js';
import {
    ACCEPT, aiCorrection, buildVocabulary, correctionOf, hintWords, relatedNames, repairText, REVERT, transcriptSegments, vocabularyNames,
} from './repair.js';
import { createRecognizer, extensionOf, MIN_SPEECH_MS, micTexts, micUnavailable, segmentAdapter } from './recognizer.js';
import {
    addOperations, addSentence, newVoiceSession, parseVoiceSession, removeSentence, sessionHasContent, setRepair, setRowChoice, setRowEdit, setUnitChoice, uninterpreted,
    VOICE_HOLD_KEY, VOICE_KEY,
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
/** Last place used for new items in the Vorrat (shared with the photos and the scan). */
const PLACE_KEY = 'shoppinglist.pantry-place';
/** Mode of the Vorrat's voice input last used (device only). */
export const VOICE_MODE_KEY = 'shoppinglist.voice-mode';
/** Max. characters of new sentences per interpretation (the server's limit). */
export const MAX_INTERPRET_CHARS = 1000;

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
 * @param {(name: string) => string|null} [options.categoryOf] category of a product name (Vorrat scope)
 * @param {(key: string) => string} [options.categoryLabel]
 */
/** The places of a scope. */
function scopePlaces(places, scope) {
    return scope && scope !== ALL_PLACES ? places.filter((place) => place.id === scope) : places;
}

export function voiceSheet({
    itemsOf, units, lists, products = () => [], insert, patch, getItem, remove, categoryOf = () => null, categoryLabel = (key) => key, addUnit = async () => {},
    api = defaultApi, adapter = () => segmentAdapter(), storage = globalThis.localStorage, nav = globalThis.navigator, doc = globalThis.document,
    now = () => Date.now(),
}) {
    // Not reactive: the recognizer holds the MediaStream, the wake lock is a sentinel.
    let recognizer = null;
    let lock = null;
    // The interpretation running now (one at a time; new sentences wait for the next one).
    let interpreting = null;
    // The repair's vocabulary, rebuilt when its names change (buildVocabulary folds every name once).
    let vocabularyCache = { key: null, value: null };
    // Hold-to-talk: when the current press started recording (null: no recording press).
    let pressedAt = null;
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
        // Hold-to-talk: a short hint below the microphone («Zu kurz …», «Mikrofon bereit …»), '' without.
        holdHint: '',
        typed: '',
        error: '',
        busy: false,
        // aria-live: one short summary per sentence.
        announcement: '',
        editing: null,
        // Vorrat: an interpretation runs; the AI was not reachable (local reading used).
        thinking: false,
        notice: '',
        removalConfirmed: false,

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
        get places() {
            return pantryLists(lists());
        },
        get modes() {
            return [
                { value: 'add', label: this.$t('Store') },
                { value: 'use', label: this.$t('Use up') },
                { value: 'inventory', label: this.$t('Inventory') },
            ];
        },
        /** Items of the Vorrat's scope (one place or «Alle Orte»). */
        get scopeItems() {
            return this.session ? scopeItems({ items: this.places.flatMap((place) => itemsOf(place.id)), places: this.places, scope: this.session.scope }) : [];
        },
        /** Categories of the open items in the scope (for «nicht Genanntes» of one category). */
        get categories() {
            const keys = [...new Set(this.scopeItems.filter((item) => !item.done).map((item) => categoryOf(item.name)).filter(Boolean))];

            return keys.map((key) => ({ value: key, label: categoryLabel(key) }));
        },
        get pantryView() {
            if (!this.pantry || !this.session) return { rows: [], missing: [], placeId: null };

            return pantryRows({
                entries: this.session.entries, items: this.places.flatMap((place) => itemsOf(place.id)), places: this.places,
                scope: this.session.scope, target: this.session.target, mode: this.session.mode, removal: this.session.removal,
                category: this.session.category, categoryOf, choices: this.session.choices, edits: this.session.edits, known: products(),
                repairs: this.session.repairs ?? {}, units: units(), unitChoices: this.session.units ?? {},
            });
        },
        get missing() {
            return this.pantryView.missing;
        },
        get pantry() {
            return this.session?.kind === 'pantry';
        },
        get targets() {
            return this.pantry ? pantryLists(lists()) : shoppingLists(lists());
        },
        get privacyText() {
            return voicePrivacyText(this.voice, (key, replace) => this.$t(key, replace));
        },
        get unavailable() {
            return this.reason ? micTexts(this.reason, detectPlatform()) : null;
        },
        /** The transcript repair's vocabulary: the target's or scope's items, the products, the lists/places. */
        get vocabulary() {
            const items = (this.pantry ? this.scopeItems : (this.target ? itemsOf(this.target.id) : [])).map((item) => item.name);
            const names = products();
            const places = (this.pantry ? this.places : this.targets).map((list) => list.name);
            const key = `${items.join('|')}#${names.length}:${names[0] ?? ''}:${names[names.length - 1] ?? ''}#${places.join('|')}`;
            if (vocabularyCache.key !== key) vocabularyCache = { key, value: buildVocabulary({ items, products: names, places }) };

            return vocabularyCache.value;
        },
        /** Shopping lists: the entries of the repaired sentences and their uncertain words. */
        get repaired() {
            if (this.pantry || !this.session) return { entries: [], marks: {} };

            return voiceEntries({ sentences: this.session.sentences, units: units(), known: products(), vocabulary: this.vocabulary, decisions: this.session.repairs ?? {} });
        },
        get rows() {
            if (this.pantry) return this.pantryView.rows;
            if (!this.session || !this.target) return [];

            return previewRows({
                entries: this.repaired.entries, items: itemsOf(this.target.id), listId: this.target.id, pantry: this.pantry, choices: this.session.choices, edits: this.session.edits,
            });
        },
        get summary() {
            return this.pantry ? pantrySummary(this.rows, this.missing) : previewSummary(this.rows);
        },
        /** «Übernehmen» waits for the confirmation of the not mentioned ones and for a place of new items. */
        get applyBlocked() {
            if (!this.summary.total || this.busy) return true;
            if (this.pantry && this.summary.missing && !this.removalConfirmed) return true;

            return Boolean(this.pantry && this.summary.needsPlace);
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
        /** «Erkannt»: final sentences (with their uncertain words underlined), then the pending ones. */
        get transcript() {
            const said = (this.session?.sentences ?? []).map((sentence) => ({ ...sentence, status: 'final', segments: transcriptSegments(sentence.text, this.marksOf(sentence)) }));

            return [...said, ...this.pending];
        },
        /** The uncertain words of a sentence: the local repair's, and in the Vorrat the words the AI corrected. */
        marksOf(sentence) {
            if (!this.pantry) return this.repaired.marks[sentence.id] ?? [];
            const marks = repairText(sentence.text, this.vocabulary, { id: sentence.id, units: units() }).marks;
            for (const entry of this.session?.entries ?? []) {
                const heard = entry.correction?.heard;
                if (!heard || !entry.from?.includes(sentence.id)) continue;
                const start = sentence.text.toLowerCase().indexOf(heard.toLowerCase());
                if (start >= 0 && !marks.some((mark) => mark.start < start + heard.length && start < mark.end)) marks.push({ start, end: start + heard.length, heard, meant: entry.correction.meant });
            }

            return marks;
        },

        // ---- opening, closing, the session

        /**
         * Window event `voice-open` { kind, listId, mode }: the session of that list (place, or «Alle Orte» for the
         * Vorrat without `listId`) if there is one, else a new one. The Vorrat: scope = the place (or all), new items
         * go there (in «Alle Orte» the last used place), the mode is the given one or the last used.
         */
        openSheet({ kind = 'lists', listId = null, mode = null } = {}) {
            if (!this.voice) return;
            const stored = parseVoiceSession(storage?.getItem(VOICE_KEY) ?? null, owner());
            if (kind === 'pantry') {
                const scope = listId ?? ALL_PLACES;
                const remembered = storage?.getItem(PLACE_KEY);
                const target = listId ?? (this.places.some((place) => place.id === remembered) ? remembered : this.places[0]?.id ?? null);
                const wanted = mode ?? stored?.mode ?? storage?.getItem(VOICE_MODE_KEY) ?? 'add';
                this.session = stored && stored.kind === 'pantry' && stored.scope === scope && (!mode || stored.mode === mode)
                    ? stored
                    : newVoiceSession({ owner: owner(), kind, target, scope, mode: wanted });
            } else {
                const target = listId ?? stored?.target ?? null;
                this.session = stored && stored.kind === kind && stored.target === target
                    ? stored
                    : newVoiceSession({ owner: owner(), kind, target: target ?? this.targetsFor(kind)[0]?.id ?? null });
            }
            this.removalConfirmed = false;
            this.notice = '';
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
            this.save({ ...this.session, target: id, choices: this.pantry ? this.session.choices : {}, edits: this.pantry ? this.session.edits : {} });
            if (this.pantry) storage?.setItem(PLACE_KEY, id);
        },
        /** Vorrat: Einräumen | Aufbrauchen | Inventur; the said sentences are read again in the new mode. */
        setMode(mode) {
            if (!this.session || this.session.mode === mode) return;
            storage?.setItem(VOICE_MODE_KEY, mode);
            this.save({ ...this.session, mode, removal: mode === 'inventory' ? this.session.removal : false, entries: [], interpreted: [], choices: {}, edits: {} });
            this.removalConfirmed = false;
            this.interpretPending();
        },
        /** Vorrat: the scope (a place or «Alle Orte»); the sentences are read again against its items. */
        setScope(scope) {
            if (!this.session) return;
            const target = scope !== ALL_PLACES ? scope : this.session.target;
            this.save({ ...this.session, scope, target, category: null, entries: [], interpreted: [], choices: {}, edits: {} });
            this.removalConfirmed = false;
            this.interpretPending();
        },
        setCategory(category) {
            this.save({ ...this.session, category: category || null });
            this.removalConfirmed = false;
        },
        /** «Nicht Genanntes als aufgebraucht vorschlagen» (Inventur only, default off, its own confirmation). */
        setRemoval(on) {
            this.save({ ...this.session, removal: Boolean(on) });
            this.removalConfirmed = false;
        },
        chooseItem(key, itemId) {
            this.save({ ...this.session, choices: { ...this.session.choices, [key]: { ...this.session.choices[key], item: itemId, selected: true } } });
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
            // Before the start: in the hold mode nothing records until the microphone is pressed.
            recognizer.setHoldMode(this.holdMode);
            await recognizer.start();
            this.busy = false;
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
            pressedAt = null;
            if (this.phase === 'listening') this.phase = 'ready';
            this.releaseLock();
        },
        retry() {
            this.reason = null;
            this.phase = 'ready';
            this.startListening();
        },
        /** «Antippen» | «Gedrückt halten» (device only); an open microphone switches at once. */
        setHoldMode(on) {
            this.holdMode = Boolean(on);
            this.holding = false;
            this.holdHint = '';
            pressedAt = null;
            storage?.setItem(VOICE_HOLD_KEY, this.holdMode ? '1' : '0');
            recognizer?.setHoldMode(this.holdMode);
        },
        /**
         * Pointer down on the microphone in the hold mode (mouse: main button only): the pointer is captured, so a finger
         * sliding off the button or a scroll attempt does not end the recording (pointerleave), then `press()`.
         */
        holdStart(event) {
            if (!this.holdMode || (event?.pointerType === 'mouse' && event.button !== 0)) return Promise.resolve();
            event?.preventDefault?.();
            try {
                event?.currentTarget?.setPointerCapture?.(event.pointerId);
            } catch {
                // An unknown pointer (synthetic events): the button still gets pointerup.
            }

            return this.press();
        },
        /** Hold-to-talk: pressing records (the first press also opens the microphone), releasing sends the clip. */
        async press() {
            if (!this.holdMode || this.holding) return;
            this.holding = true;
            this.holdHint = '';
            if (this.phase !== 'listening') await this.startListening();
            if (!recognizer?.running || this.phase !== 'listening') {
                this.holding = false;
                return;
            }
            // Released while the microphone was starting (first use: the permission prompt took the press).
            if (!this.holding) {
                this.holdHint = this.$t('Microphone ready: hold it while you speak.');
                return;
            }
            pressedAt = now();
            recognizer.hold(true);
        },
        release() {
            if (!this.holdMode || !this.holding) return;
            this.holding = false;
            const held = pressedAt === null ? null : now() - pressedAt;
            pressedAt = null;
            if (held === null) return;
            recognizer?.hold(false);
            // The recognizer drops clips shorter than this (no speech): say why nothing happens.
            this.holdHint = held < MIN_SPEECH_MS ? this.$t('Too short: hold the microphone while you speak.') : '';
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
        /** Hints for the transcription: the target's or scope's items first, the lists/places, then pantry words. */
        keywords() {
            if (this.pantry) return contextNames({ items: this.scopeItems, lists: this.places, units: [], extra: hintWords() });
            const target = this.target;

            return contextNames({ items: target ? itemsOf(target.id) : [], lists: this.targets, units: [], extra: hintWords() });
        },
        sentence({ id, status, text, error }) {
            if (status === 'final') {
                this.pending = this.pending.filter((entry) => entry.id !== id);
                this.save(addSentence(this.session, { id, text }));
                if (this.pantry) this.interpretPending();
                else this.announce(id);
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
            return this.$t({ new: 'new', more: 'more', reopen: 'back again', gone: 'removed', same: 'unchanged', less: 'less', set: 'set', choose: 'which one?' }[row.change] ?? row.change);
        },

        // ---- Vorrat: interpreting the sentences (AI, else the local parser)

        /**
         * Batching: one request at a time; sentences said meanwhile wait and go together with the next one (at most
         * MAX_INTERPRET_CHARS). The AI gets the scope's items as short refs, the places, the units and the current
         * preview (so a correction or a name said twice is merged); offline, without opt-in or when it fails the
         * local parser reads them (notice once).
         */
        interpretPending() {
            if (!this.pantry || !this.session) return interpreting;
            if (interpreting) {
                interpreting.again = true;

                return interpreting.promise;
            }
            const run = { again: false, promise: null };
            interpreting = run;
            run.promise = (async () => {
                try {
                    do {
                        run.again = false;
                        const batch = this.nextBatch();
                        if (batch.length) await this.interpretBatch(batch);
                    } while (run.again || this.nextBatch().length);
                } finally {
                    interpreting = null;
                    this.thinking = false;
                }
            })();

            return run.promise;
        },
        nextBatch() {
            const batch = [];
            let length = 0;
            for (const sentence of uninterpreted(this.session)) {
                if (batch.length && length + sentence.text.length + 1 > MAX_INTERPRET_CHARS) break;
                batch.push(sentence);
                length += sentence.text.length + 1;
            }

            return batch;
        },
        async interpretBatch(batch) {
            const session = this.session;
            const items = this.scopeItems;
            const { refs, refMap } = itemRefs(items);
            const refOf = (id) => refs[items.findIndex((item) => item.id === id)]?.ref ?? null;
            const ids = batch.map((sentence) => sentence.id);
            let operations = null;
            // The local repair first: its guesses go to the AI as hints, and offline it is the reading.
            const vocabulary = this.vocabulary;
            const local = batch.map((sentence) => ({ id: sentence.id, ...repairText(sentence.text, vocabulary, { id: sentence.id, units: units() }) }));
            const guesses = local.flatMap((each) => each.corrections);
            if (this.$store?.sync?.online && this.voice?.enabled) {
                this.thinking = true;
                try {
                    const answer = await api.post('/voice/interpret', {
                        mode: session.mode,
                        sentences: batch.map((sentence) => sentence.text.slice(0, MAX_INTERPRET_CHARS)),
                        items: refs.slice(0, 300),
                        preview: previewContext(session.entries, refOf),
                        places: scopePlaces(this.places, session.scope).map((place) => place.name.slice(0, 120)),
                        units: units().slice(0, 60).map((unit) => String(unit).slice(0, 30)),
                        hints: guesses.slice(0, 30).map((guess) => ({ heard: guess.heard.slice(0, 60), candidates: [guess.meant, ...guess.alternatives].slice(0, 3) })),
                        vocabulary: vocabularyNames({
                            guesses: guesses.flatMap((guess) => [guess.meant, ...guess.alternatives]),
                            products: relatedNames(batch.map((sentence) => sentence.text), products()),
                            limit: 150,
                        }),
                    });
                    operations = (answer?.operations ?? []).map((op) => ({
                        ...op,
                        itemId: op.ref && refMap.has(op.ref) ? refMap.get(op.ref).id : null,
                        correction: op.correction ? aiCorrection(op.correction, ids[0], guesses) : null,
                    }));
                    this.notice = '';
                } catch (error) {
                    const status = error instanceof HttpError ? error.status : null;
                    this.notice = status === 429
                        ? (error.body?.message ?? this.$t('Too many requests. Please try again later.'))
                        : this.$t('The AI could not read this, the simple reading was used. Please check the preview.');
                }
            }
            const known = [...items.map((item) => item.name), ...products()];
            operations ??= local.flatMap((each) => localOperations(parseItems(each.text, units(), { known: products(), capitalize: true }), session.mode, { known }).map((op) => {
                const correction = correctionOf({ name: op.name, from: [each.id] }, each.corrections.map((guess) => ({ ...guess, sentence: each.id })));

                return correction ? { ...op, correction } : op;
            }));
            // The item and why: the model's ref (reason from the sentences), else the item the name means.
            operations = resolveOperations(operations, { items, text: batch.map((sentence) => sentence.text).join(' ') });
            // The session may have changed meanwhile (mode, scope, discard): then these operations are stale.
            if (this.session !== session && (this.session?.mode !== session.mode || this.session?.scope !== session.scope)) return;
            this.save(addOperations(this.session, operations, ids, {
                same: (a, b) => similarName(a, b),
                merge: (entry, next) => mergedAmount(entry, next),
                keyOf: (name, itemId) => entryKey(name, itemId),
            }));
            this.announcePantry(ids);
        },
        announcePantry(ids) {
            const rows = this.rows.filter((row) => row.from?.some((id) => ids.includes(id)));
            this.announcement = rows.map((row) => `${row.name}: ${this.changeLabel(row)}`).join(', ');
        },

        // ---- typed fallback, rows

        /** «Tippen statt sprechen»: the same parsing as a spoken sentence (offline too). */
        submitTyped() {
            const said = this.typed.trim();
            if (!said || !this.session) return;
            const id = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
            this.save(addSentence(this.session, { id, text: said, source: 'typed' }));
            this.typed = '';
            if (this.pantry) this.interpretPending();
            else this.announce(id);
        },
        removeSentence(id) {
            this.save(removeSentence(this.session, id));
        },
        /** «Sanft → Senf?» ✓: the correction is kept and the row ticked. */
        acceptCorrection(row) {
            if (!row?.correction?.id) return;
            this.save(setRowChoice(setRepair(this.session, row.correction.id, ACCEPT), row.key, true));
        },
        /** ✕: the heard word stays (the row is read again with it). */
        revertCorrection(row) {
            if (!row?.correction?.id) return;
            this.save(setRepair(this.session, row.correction.id, REVERT));
        },
        /** «Meintest du Senf oder Sauce?»: the name picked; the decision goes again with ↺. */
        pickCorrection(row, name) {
            if (!row?.correction?.id) return;
            const session = setRepair(this.session, row.correction.id, name === row.correction.meant ? ACCEPT : name);
            this.save(name === row.correction.meant ? setRowChoice(session, row.key, true) : session);
        },
        undoCorrection(row) {
            if (!row?.correction?.id) return;
            this.save(setRepair(this.session, row.correction.id, null));
        },
        /** A row the AI could not map («bitte prüfen» without a suggestion) is ticked by the user like any other. */
        correctionLabel(row) {
            const correction = row?.correction;
            if (!correction?.heard) return '';

            return this.$t('“:heard” → “:meant”?', { heard: correction.heard, meant: correction.meant });
        },
        toggleRow(key) {
            const row = [...this.rows, ...this.missing].find((each) => each.key === key);
            if (row && !['same', 'choose'].includes(row.change)) this.save(setRowChoice(this.session, key, !row.selected));
        },
        /** «Nicht zusammenzählen»: the row keeps only the amount said last (an edit, undone by editing again). */
        splitRow(key) {
            const row = this.rows.find((each) => each.key === key);
            const last = row?.parts?.at(-1);
            if (!last) return;
            this.save(setRowEdit(this.session, key, { name: row.name, amount: last.amount, unit: last.unit, note: row.note ?? '' }));
        },
        /** A unit the app does not know: «Als neue Einheit anlegen» or the nearest known unit (never created silently). */
        chooseUnit(row, decision) {
            if (!row?.unitStatus) return;
            this.save(setRowChoice(setUnitChoice(this.session, unitChoiceKey(row.unitStatus.unit), decision), row.key, true));
        },
        createUnit(row) {
            this.chooseUnit(row, CREATE_UNIT);
        },
        /** Label of the match of a row: «Bestehend · Synonym», «Pasta» → bestehend · Synonym». */
        matchLabel(row) {
            if (!row?.match || !row.item) return '';
            const said = row.said && row.said.toLowerCase() !== row.item.name.toLowerCase() ? row.said : null;
            const labels = { exact: 'same name', synonym: 'synonym', related: 'general name', model: 'AI', chosen: 'chosen' };
            const reason = this.$t(labels[row.match] ?? 'AI');

            return said ? this.$t('“:said” → existing · :reason', { said, reason }) : this.$t('Existing · :reason', { reason });
        },
        editRow(key) {
            const row = this.rows.find((each) => each.key === key);
            if (row) this.editing = { key, name: row.name, amount: row.amount ?? '', unit: row.unit ?? '', note: row.note ?? '' };
        },
        saveEdit() {
            const edit = this.editing;
            if (!edit) return;
            this.editing = null;
            if (!String(edit.name).trim()) return;
            this.save(setRowEdit(this.session, edit.key, {
                name: String(edit.name), amount: edit.amount === '' ? null : Number(String(edit.amount).replace(',', '.')), unit: edit.unit, note: edit.note ?? '',
            }));
        },

        // ---- apply, discard

        /** «Übernehmen»: every ticked row at once (all or nothing), then ONE undo toast that also brings the session back. */
        async apply() {
            const session = this.session;
            const target = this.pantry ? (this.target ?? this.places[0] ?? null) : this.target;
            if (!session || !target || this.busy) return;
            this.stopListening('apply');
            // Sentences still being read belong to the preview the user confirms.
            await interpreting?.promise;
            if (this.applyBlocked) return;
            const writes = this.pantry ? pantryWrites(this.rows, this.missing, { confirmed: this.removalConfirmed }) : previewWrites(this.rows, target.id);
            if (!writes.updates.length && !writes.adds.length) return;
            this.busy = true;
            this.error = '';
            let applied;
            try {
                // New units the user confirmed («Als neue Einheit anlegen») are stored first (own units, kept on undo).
                if (this.pantry) for (const unit of unitsToCreate(this.rows)) await addUnit(unit);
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
            const message = session.kind === 'pantry' && session.scope === ALL_PLACES
                ? this.$t(':count changes in the pantry', { count })
                : this.$t(':count changes in “:list”', { count, list: target.name });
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
