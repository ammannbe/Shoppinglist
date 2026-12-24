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

    function make({ voice = { provider: 'Mistral, EU', enabled: true } } = {}) {
        const lists = [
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
        api = { post: vi.fn(async () => ({ text: texts.shift() ?? '' })) };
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
        expect(form.getAll('keywords[]')).toEqual(['Eier', 'Butter', 'Kühlschrank', 'Keller']);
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
});
