import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The microphone of the voice sheet only has the tap behaviour (Benjamin 2026-12-27: «Es soll immer das Verhalten von
// "Antippen" sein»): a tap starts, a tap stops, speech pauses split the sentences. The former hold-to-talk mode and its
// device setting (`shoppinglist.voice-hold`) are gone; an old stored value is ignored.

const stores = {};
vi.mock('alpinejs', () => ({ default: { store: (name) => stores[name] } }));

const { voiceSheet } = await import('../../resources/js/voice/voice-sheet-area.js');
const { segmentAdapter } = await import('../../resources/js/voice/recognizer.js');

describe('segmentAdapter', () => {
    it('resumes the level meter of iOS (created after the await, outside the tap)', async () => {
        let context = null;
        class Context {
            constructor() { context = this; }

            resume = vi.fn(async () => {});

            createAnalyser() { return { fftSize: 0, getFloatTimeDomainData() {} }; }

            createMediaStreamSource() { return { connect() {} }; }

            close() { return Promise.resolve(); }
        }
        const adapter = segmentAdapter({ media: () => ({ getUserMedia: async () => ({ getTracks: () => [] }) }), Recorder: class { start() {} stop() {} }, AudioContext: Context });
        await adapter.start({ onLevel() {} });
        expect(context.resume).toHaveBeenCalled();
        adapter.stop();
    });

    it('has no hold-to-talk interface any more', () => {
        const adapter = segmentAdapter({ media: () => ({}), Recorder: class {}, AudioContext: class {} });
        expect(adapter.hold).toBeUndefined();
        expect(adapter.setHoldMode).toBeUndefined();
    });
});

describe('voice sheet microphone (tap)', () => {
    let storage;
    let adapter;

    /** A recognizer adapter that records the calls. */
    function spyAdapter() {
        const calls = [];

        return {
            calls,
            kind: 'spy',
            type: 'audio/webm',
            start: vi.fn(async () => { calls.push('start'); }),
            stop: vi.fn(() => calls.push('stop')),
        };
    }

    function make() {
        const component = voiceSheet({
            itemsOf: () => [], units: () => [], lists: () => [{ id: 'L', name: 'Wocheneinkauf', kind: 'shopping' }],
            insert: vi.fn(), patch: vi.fn(), getItem: vi.fn(), remove: vi.fn(),
            api: { post: vi.fn(async () => ({ text: '' })) }, storage, adapter: () => adapter, nav: {}, doc: null,
        });
        component.$refs = { dialog: { open: false, showModal() { this.open = true; }, close() { this.open = false; } } };
        component.$t = (key) => key;
        component.$store = { sync: { online: true, user: { voice: { provider: 'Mistral, EU', enabled: true } } }, prefs: { set: vi.fn() } };
        component.init();
        component.openSheet({ kind: 'lists', listId: 'L' });

        return component;
    }

    beforeEach(() => {
        // An old device setting of the removed hold-to-talk mode: ignored.
        const data = new Map([['shoppinglist.owner', 'anna@example.com'], ['shoppinglist.voice-hold', '1']]);
        storage = { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, String(value)), removeItem: (key) => data.delete(key) };
        adapter = spyAdapter();
        stores.undo = { schedule: vi.fn() };
        globalThis.isSecureContext = true;
        globalThis.navigator.mediaDevices = { getUserMedia() {} };
        globalThis.MediaRecorder = function MediaRecorder() {};
        globalThis.document = { addEventListener() {}, removeEventListener() {}, querySelectorAll: () => [] };
        globalThis.history = { state: null };
        globalThis.window = { addEventListener() {}, removeEventListener() {} };
    });
    afterEach(() => {
        delete globalThis.MediaRecorder;
        delete globalThis.document;
        delete globalThis.history;
        delete globalThis.window;
    });

    it('a tap starts and a tap stops, also with an old hold-to-talk setting stored', async () => {
        const sheet = make();
        expect('holdMode' in sheet).toBe(false);
        expect(sheet.setHoldMode).toBeUndefined();
        expect(sheet.press).toBeUndefined();
        await sheet.toggleListening();
        expect(adapter.calls).toEqual(['start']);
        expect(sheet.phase).toBe('listening');
        sheet.toggleListening();
        expect(adapter.calls).toEqual(['start', 'stop']);
        expect(sheet.phase).toBe('ready');
        // The old value stays untouched (nothing writes it any more) and changes nothing.
        expect(storage.getItem('shoppinglist.voice-hold')).toBe('1');
    });
});
