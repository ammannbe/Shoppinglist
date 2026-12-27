import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const stores = {};
vi.mock('alpinejs', () => ({ default: { store: (name) => stores[name] } }));

const { voiceSheet, UNDO_DELAY } = await import('../../resources/js/voice/voice-sheet-area.js');
const { fakeAdapter } = await import('../../resources/js/voice/recognizer.js');
const { VOICE_KEY } = await import('../../resources/js/voice/session.js');

const UNITS = ['Stk.', 'g', 'kg', 'ml', 'dl', 'l', 'Pck.', 'Bund', 'Fl.'];

describe('voice sheet', () => {
    let items;
    let storage;
    let api;
    let script;
    let texts;
    let interpret;

    function make({ voice = { provider: 'Mistral, EU', enabled: true } } = {}) {
        const lists = globalThis.testLists ?? [
            { id: 'p1', name: 'Kühlschrank', kind: 'pantry' },
            { id: 'p2', name: 'Keller', kind: 'pantry' },
            { id: 'L', name: 'Wocheneinkauf', kind: 'shopping' },
        ];
        const component = voiceSheet({
            itemsOf: (id) => items.filter((item) => item.shopping_list_id === id),
            units: () => UNITS,
            lists: () => lists,
            insert: vi.fn(async (listId, fields) => {
                const id = `new-${items.length}`;
                items.push({ id, shopping_list_id: listId, done: false, amount: null, unit: null, ...fields });

                return id;
            }),
            patch: vi.fn(async (id, patch) => Object.assign(items.find((item) => item.id === id), patch)),
            getItem: async (id) => ({ ...items.find((item) => item.id === id) }),
            remove: vi.fn(async (ids) => { items = items.filter((item) => !ids.includes(item.id)); }),
            api, storage, adapter: () => fakeAdapter({ script }), nav: { wakeLock: { request: vi.fn(async () => ({ release: vi.fn(async () => {}) })) } }, doc: null,
        });
        const dialog = { open: false, showModal() { this.open = true; }, close() { this.open = false; component.closed(); } };
        component.$refs = { dialog };
        component.$t = (key, replace = {}) => Object.entries(replace).reduce((text, [name, value]) => text.replaceAll(`:${name}`, value), key);
        component.$store = { sync: { online: true, user: { voice } }, prefs: { set: vi.fn() } };
        component.init();

        return { component, dialog };
    }

    beforeEach(() => {
        vi.useFakeTimers();
        const data = new Map([['shoppinglist.owner', 'anna@example.com']]);
        storage = { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, String(value)), removeItem: (key) => data.delete(key), data };
        items = [
            { id: 'i1', shopping_list_id: 'p1', name: 'Eier', amount: 2, unit: null, done: false },
            { id: 'i2', shopping_list_id: 'p1', name: 'Butter', amount: 1, unit: null, done: false },
        ];
        // FormData turns the fake blob into a File (its text is lost): the answers come from `texts`.
        texts = [];
        // /voice/interpret: the AI is not reachable unless a test answers (the local reading is used then).
        interpret = vi.fn(async () => { throw new Error('offline'); });
        api = { post: vi.fn(async (path, body) => (path === '/voice/interpret' ? interpret(body) : { text: texts.shift() ?? '' })) };
        script = [];
        stores.undo = { schedule: vi.fn() };
        globalThis.document = { addEventListener() {}, removeEventListener() {}, querySelectorAll: () => [] };
        globalThis.history = { state: null };
        globalThis.window = { addEventListener() {}, removeEventListener() {} };
        globalThis.isSecureContext = true;
        globalThis.navigator.mediaDevices = { getUserMedia() {} };
        globalThis.MediaRecorder = function MediaRecorder() {};
    });
    afterEach(() => {
        vi.useRealTimers();
        delete globalThis.MediaRecorder;
        delete globalThis.document;
        delete globalThis.history;
        delete globalThis.window;
    });

    it('asks for the opt-in first and names the provider', async () => {
        const { component, dialog } = make({ voice: { provider: 'Mistral, EU', enabled: false } });
        component.openSheet({ kind: 'pantry', listId: 'p1' });
        expect(dialog.open).toBe(true);
        expect(component.phase).toBe('intro');
        expect(component.privacyText).toContain('currently Mistral, EU');
        await component.enable();
        expect(component.$store.prefs.set).toHaveBeenCalledWith('voice_input', true);
        expect(component.phase).toBe('ready');
    });

    it('names both providers when the transcription and the interpretation differ', () => {
        const voice = { provider: 'OpenAI, USA', enabled: false, providers: [{ name: 'OpenAI', region: 'USA', uses: ['transcribe'] }, { name: 'Mistral', region: 'EU', uses: ['text'] }] };
        const { component } = make({ voice });
        component.openSheet({ kind: 'pantry', listId: 'p1' });
        expect(component.privacyText).toBe('Your recording goes to OpenAI (USA) for recognition and is not stored. The recognised sentences and the names of the entries in the chosen area go to Mistral (EU) for the interpretation.');
    });

    it('records sentences, sends the names of the place as context and shows the preview', async () => {
        script = [{ clip: true, delay: 100 }, { clip: true, delay: 100 }];
        texts = ['Drei Eier und ein halbes Kilo Mehl.', 'Keine Butter mehr.'];
        const { component } = make();
        component.openSheet({ kind: 'pantry', listId: 'p1' });
        await component.startListening();
        expect(component.phase).toBe('listening');
        await vi.advanceTimersByTimeAsync(100);
        const form = api.post.mock.calls[0][1];
        expect(api.post.mock.calls[0][0]).toBe('/voice/transcribe');
        // The place's items and places first, then pantry words of voice-vocabulary.json (at most 100).
        expect(form.getAll('keywords[]').slice(0, 6)).toEqual(['Eier', 'Butter', 'Kühlschrank', 'Keller', 'Anke', 'Karotten']);
        expect(form.getAll('keywords[]')).toContain('Senf');
        expect(form.getAll('keywords[]').length).toBeLessThanOrEqual(100);
        expect(form.get('duration_ms')).toBe('2000');
        expect(component.announcement).toBe('Eier: more, Mehl: new');
        await vi.advanceTimersByTimeAsync(100);
        expect(component.rows.map(({ name, change }) => [name, change])).toEqual([['Eier', 'more'], ['Mehl', 'new'], ['Butter', 'gone']]);
        expect(component.applyLabel).toBe('Apply (1 new · 1 changed · 1 removed)');
        expect(component.applyCounts).toBe('1 new · 1 changed · 1 removed');
        // «Fertig» stops only; the session is kept on the device.
        component.stopListening('user');
        expect(component.phase).toBe('ready');
        expect(items.find((item) => item.id === 'i1').amount).toBe(2);
        expect(JSON.parse(storage.getItem(VOICE_KEY)).sentences).toHaveLength(2);
    });

    it('applies everything at once with one undo that brings the session back', async () => {
        const { component, dialog } = make();
        component.openSheet({ kind: 'pantry', listId: 'p1' });
        component.typed = 'drei Eier, ein halbes Kilo Mehl, keine Butter';
        component.submitTyped();
        component.toggleRow('n:mehl');
        component.toggleRow('n:mehl');
        await component.apply();
        expect(dialog.open).toBe(false);
        expect(items.map(({ name, amount, unit, done }) => [name, amount, unit, done])).toEqual([
            ['Eier', 5, null, false], ['Butter', 1, null, true], ['Mehl', 0.5, 'kg', false],
        ]);
        expect(storage.getItem(VOICE_KEY)).toBeNull();
        const [ids, message, , restore, options] = stores.undo.schedule.mock.calls[0];
        expect(ids).toEqual([]);
        expect(message).toBe('3 changes in “Kühlschrank”');
        expect(options).toEqual({ delay: UNDO_DELAY });
        await restore();
        expect(items.map(({ name, amount, done }) => [name, amount, done])).toEqual([['Eier', 2, false], ['Butter', 1, false]]);
        expect(JSON.parse(storage.getItem(VOICE_KEY)).sentences[0].text).toBe('drei Eier, ein halbes Kilo Mehl, keine Butter');
    });

    it('keeps the session of a target when closed and reopened, starts anew for another target', () => {
        const { component } = make();
        component.openSheet({ kind: 'lists', listId: 'L' });
        component.typed = 'Milch';
        component.submitTyped();
        component.close();
        component.openSheet({ kind: 'lists', listId: 'L' });
        expect(component.session.sentences).toHaveLength(1);
        component.chooseTarget('L');
        component.openSheet({ kind: 'pantry', listId: 'p2' });
        expect(component.session.sentences).toHaveLength(0);
        expect(component.session.target).toBe('p2');
    });

    it('greys out offline, shows refused microphones like the camera and stops on limits', async () => {
        const { component } = make();
        component.openSheet({ kind: 'pantry', listId: 'p1' });
        component.$store.sync.online = false;
        await component.startListening();
        expect(component.offlineTip).toBe('voice-mic');
        expect(component.phase).toBe('ready');

        component.$store.sync.online = true;
        delete globalThis.MediaRecorder;
        await component.startListening();
        expect(component.phase).toBe('unavailable');
        expect(component.unavailable.text).toBe('This browser cannot record audio.');

        globalThis.MediaRecorder = function MediaRecorder() {};
        const { component: refused } = make();
        refused.openSheet({ kind: 'pantry', listId: 'p1' });
        const original = fakeAdapter;
        expect(original).toBeTypeOf('function');
        script = [{ clip: true, text: 'x', delay: 10 }];
        api.post = vi.fn(async () => { throw Object.assign(new (await import('../../resources/js/api.js')).HttpError({ status: 429 }, { message: 'Du hast die Spracheingabe heute schon viel gebraucht.' }), {}); });
        await refused.startListening();
        await vi.advanceTimersByTimeAsync(20);
        expect(refused.error).toBe('Du hast die Spracheingabe heute schon viel gebraucht.');
        expect(refused.phase).toBe('ready');
    });

    it('discarding goes with an undo; edits change the row', () => {
        const { component } = make();
        component.openSheet({ kind: 'lists', listId: 'L' });
        component.typed = 'zwei Packungen Pasta';
        component.submitTyped();
        component.editRow('n:pasta');
        component.editing.name = 'Spaghetti';
        component.editing.amount = '3';
        component.saveEdit();
        expect(component.rows[0]).toMatchObject({ name: 'Spaghetti', amount: 3, unit: 'Pck.', change: 'new' });
        component.discard();
        expect(storage.getItem(VOICE_KEY)).toBeNull();
        expect(stores.undo.schedule.mock.calls[0][1]).toBe('Voice input discarded');
    });

    it('the Vorrat asks the AI with short refs only and batches sentences said meanwhile', async () => {
        let release;
        const calls = [];
        interpret = vi.fn((body) => {
            calls.push(body);
            if (calls.length === 1) return new Promise((resolve) => { release = () => resolve({ operations: [{ op: 'set', ref: 'i1', name: 'Eier', amount: 3, unit: null, note: null, used_up: false }] }); });

            return Promise.resolve({ operations: [
                { op: 'consume', ref: 'i2', name: 'Butter', amount: null, unit: null, note: null, used_up: true },
                { op: 'set', ref: null, name: 'Karotten', amount: 1, unit: 'kg', note: null, used_up: false },
            ] });
        });
        const { component } = make();
        component.openSheet({ kind: 'pantry', listId: 'p1', mode: 'inventory' });
        expect(component.session).toMatchObject({ scope: 'p1', target: 'p1', mode: 'inventory' });
        component.typed = 'drei Eier';
        component.submitTyped();
        await Promise.resolve();
        expect(component.thinking).toBe(true);
        component.typed = 'd Anke isch fertig';
        component.submitTyped();
        component.typed = 'es Kilo Rüebli';
        component.submitTyped();
        expect(calls).toHaveLength(1);
        release();
        await vi.runAllTimersAsync();
        expect(calls).toHaveLength(2);
        expect(calls[0]).toMatchObject({ mode: 'inventory', sentences: ['drei Eier'], places: ['Kühlschrank'], preview: [] });
        expect(calls[0].items).toEqual([{ ref: 'i1', name: 'Eier', amount: 2, unit: null }, { ref: 'i2', name: 'Butter', amount: 1, unit: null }]);
        expect(JSON.stringify(calls[0])).not.toContain('"id"');
        // The second call takes both sentences said meanwhile and the preview so far.
        expect(calls[1].sentences).toEqual(['d Anke isch fertig', 'es Kilo Rüebli']);
        expect(calls[1].preview).toEqual([{ ref: 'i1', name: 'Eier', op: 'set', amount: 3, unit: null }]);
        expect(component.rows.map(({ name, change }) => [name, change])).toEqual([['Eier', 'set'], ['Butter', 'gone'], ['Karotten', 'new']]);
        expect(component.thinking).toBe(false);
    });

    it('repairs odd words on a list: the chip, «bitte prüfen», accept and revert («Meintest du …?»)', () => {
        items.push({ id: 's1', shopping_list_id: 'L', name: 'Senf', amount: 1, unit: 'Tube', done: false });
        const { component } = make();
        component.openSheet({ kind: 'lists', listId: 'L' });
        component.typed = 'Eier, Tube, Sanft.';
        component.submitTyped();
        component.typed = 'Eispock Spätzle.';
        component.submitTyped();
        const [first, second] = component.transcript;
        expect(first.segments.filter((segment) => segment.mark).map((segment) => [segment.text, segment.mark.meant])).toEqual([['Sanft', 'Senf']]);
        expect(second.segments.filter((segment) => segment.mark).map((segment) => segment.text)).toEqual(['Eispock Spätzle']);
        expect(component.rows.map(({ name, change, review, selected }) => [name, change, review, selected])).toEqual([
            ['Eier', 'new', false, true], ['Senf', 'more', false, true], ['Eierspätzle', 'new', true, false],
        ]);
        expect(component.correctionLabel(component.rows[2])).toBe('“Eispock Spätzle” → “Eierspätzle”?');
        component.acceptCorrection(component.rows[2]);
        expect(component.rows[2]).toMatchObject({ name: 'Eierspätzle', review: false, selected: true });
        component.revertCorrection(component.rows[1]);
        expect(component.rows[1]).toMatchObject({ name: 'Sanft', change: 'new', correction: { decision: 'revert' } });
        component.undoCorrection(component.rows[1]);
        expect(component.rows[1]).toMatchObject({ name: 'Senf', change: 'more' });
        expect(component.summary).toMatchObject({ added: 2, changed: 1 });
    });

    it('the Vorrat sends the local guesses and related names along and shows the AI’s corrections', async () => {
        items.push({ id: 'i3', shopping_list_id: 'p1', name: 'Senf', amount: 1, unit: 'Tube', done: false });
        interpret = vi.fn(async () => ({
            operations: [{ op: 'add', ref: 'i3', name: 'Senf', amount: 1, unit: 'Tube', note: null, used_up: false, uncertain: false, correction: { heard: 'Sanft', meant: 'Senf', confidence: 0.9 } }],
            corrections: [{ heard: 'Sanft', meant: 'Senf', reason: 'mustard', confidence: 0.9 }],
            unclear: [],
        }));
        const { component } = make();
        component.openSheet({ kind: 'pantry', listId: 'p1', mode: 'add' });
        component.typed = 'e Tube Sanft';
        component.submitTyped();
        await vi.runAllTimersAsync();
        const body = interpret.mock.calls[0][0];
        expect(body.hints).toEqual([{ heard: 'Sanft', candidates: ['Senf'] }]);
        expect(body.vocabulary[0]).toBe('Senf');
        expect(body.vocabulary.length).toBeLessThanOrEqual(150);
        expect(component.rows[0]).toMatchObject({ name: 'Senf', change: 'more', correction: { heard: 'Sanft', meant: 'Senf', source: 'ai' }, selected: true });
        expect(component.transcript[0].segments.find((segment) => segment.mark)?.text).toBe('Sanft');
        component.revertCorrection(component.rows[0]);
        expect(component.rows[0]).toMatchObject({ name: 'Sanft', change: 'new' });
    });

    it('falls back to the local reading when the AI fails and keeps the mode', async () => {
        const { component } = make();
        component.openSheet({ kind: 'pantry', listId: 'p1', mode: 'use' });
        component.typed = 'zwei Eier und keine Butter mehr';
        component.submitTyped();
        await vi.runAllTimersAsync();
        expect(component.notice).toBe('The AI could not read this, the simple reading was used. Please check the preview.');
        expect(component.rows.map(({ name, change, result }) => [name, change, result?.amount ?? null])).toEqual([['Eier', 'gone', null], ['Butter', 'gone', null]]);
        // Another mode reads the same sentences again.
        component.setMode('add');
        await vi.runAllTimersAsync();
        expect(component.rows.map(({ name, change, result }) => [name, change, result?.amount ?? null])).toEqual([['Eier', 'more', 4], ['Butter', 'gone', null]]);
    });

    it('the Inventur proposes not mentioned items only with removal on and its own confirmation', async () => {
        const { component } = make();
        component.openSheet({ kind: 'pantry', listId: 'p1', mode: 'inventory' });
        component.typed = 'drei Eier';
        component.submitTyped();
        await vi.runAllTimersAsync();
        expect(component.missing).toEqual([]);
        component.setRemoval(true);
        expect(component.missing.map(({ name }) => name)).toEqual(['Butter']);
        expect(component.applyLabel).toBe('Apply (0 new · 1 changed · 1 removed)');
        expect(component.applyCounts).toBe('0 new · 1 changed · 1 removed');
        expect(component.applyBlocked).toBe(true);
        component.removalConfirmed = true;
        expect(component.applyBlocked).toBe(false);
        await component.apply();
        expect(items.map(({ name, amount, done }) => [name, amount, done])).toEqual([['Eier', 3, false], ['Butter', 1, true]]);
        expect(stores.undo.schedule.mock.calls[0][1]).toBe('2 changes in “Kühlschrank”');
    });

    it('«Inventur per Sprache» in «Alle Orte» puts new items into the last used place', async () => {
        storage.setItem('shoppinglist.pantry-place', 'p2');
        const { component } = make();
        component.openSheet({ kind: 'pantry', listId: null, mode: 'inventory' });
        expect(component.session).toMatchObject({ scope: 'all', target: 'p2' });
        component.typed = 'zwei Packungen Pasta';
        component.submitTyped();
        await vi.runAllTimersAsync();
        expect(component.rows[0]).toMatchObject({ name: 'Teigwaren', change: 'new', placeId: 'p2' });
        await component.apply();
        expect(items.at(-1)).toMatchObject({ shopping_list_id: 'p2', name: 'Teigwaren', amount: 2, unit: 'Pck.' });
        expect(stores.undo.schedule.mock.calls[0][1]).toBe('1 changes in the pantry');
    });
});
