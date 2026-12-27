import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Hold-to-talk («Gedrückt halten») of the voice sheet: the recognizer's hold mode and the microphone's pointer handling.
// Cause of the bug (Benjamin 2026-12-27: «Gedrückt halten hat keinen Einfluss»): in the hold mode the pause detection
// kept running between the presses, recorded and sent clips on its own and stopped the microphone after 20 s of
// silence; the press itself had no pointer capture and no touch-action, so a long press (context menu, callout) or a
// small move (pointercancel/pointerleave) ended it at once.

const stores = {};
vi.mock('alpinejs', () => ({ default: { store: (name) => stores[name] } }));

const { voiceSheet } = await import('../../resources/js/voice/voice-sheet-area.js');
const { segmentAdapter } = await import('../../resources/js/voice/recognizer.js');

describe('segmentAdapter hold mode', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    // MediaRecorder, the analyser (one level per sample, `levels` can change) and the clock as plain mocks.
    function setup(level = () => 0.002) {
        let time = 0;
        const recorders = [];
        class Recorder {
            static isTypeSupported(type) { return type === 'audio/webm;codecs=opus'; }

            constructor(stream, options) {
                this.mimeType = options.mimeType;
                this.state = 'inactive';
                recorders.push(this);
            }

            start() { this.state = 'recording'; }

            stop() {
                this.state = 'inactive';
                this.ondataavailable?.({ data: new Blob(['audio'], { type: this.mimeType }) });
                this.onstop?.();
            }
        }
        const track = { stop: vi.fn() };
        const media = { getUserMedia: vi.fn(async () => ({ getTracks: () => [track] })) };
        class Context {
            resume = vi.fn(async () => {});

            createAnalyser() {
                return { fftSize: 0, getFloatTimeDomainData: (buffer) => buffer.fill(level(time)) };
            }

            createMediaStreamSource() { return { connect() {} }; }

            close() { return Promise.resolve(); }
        }
        const adapter = segmentAdapter({ media: () => media, Recorder, AudioContext: Context, now: () => time });

        return {
            adapter, recorders, track,
            tick: async (ms) => { for (let at = 0; at < ms; at += 50) { time += 50; await vi.advanceTimersByTimeAsync(50); } },
        };
    }

    it('records nothing between the presses, even while somebody speaks, and never stops on silence', async () => {
        // Speech from 1 s to 3 s, then 30 s of silence: in the tap mode a clip and the 20 s auto stop.
        const { adapter, recorders, tick } = setup((time) => (time >= 1000 && time < 3000 ? 0.1 : 0.002));
        const clips = [];
        const stops = [];
        adapter.setHoldMode(true);
        await adapter.start({ onClip: (blob, ms) => clips.push(ms), onLevel() {}, onSpeech() {}, onStop: (reason) => stops.push(reason) });
        // Set before the start: no recorder until the first press.
        expect(recorders).toHaveLength(0);
        await tick(33000);
        expect(clips).toEqual([]);
        expect(stops).toEqual([]);
        expect(recorders).toHaveLength(0);
        // A press records until the release, then the microphone waits again (no new clip).
        adapter.hold(true);
        await tick(1200);
        adapter.hold(false);
        expect(clips).toEqual([1200]);
        expect(recorders.filter((recorder) => recorder.state === 'recording')).toHaveLength(0);
        adapter.stop();
    });

    it('drops a press shorter than a word, and the stop sends a press still held', async () => {
        const { adapter, tick } = setup();
        const clips = [];
        adapter.setHoldMode(true);
        await adapter.start({ onClip: (blob, ms) => clips.push(ms), onLevel() {}, onSpeech() {} });
        adapter.hold(true);
        await tick(200);
        adapter.hold(false);
        expect(clips).toEqual([]);
        adapter.hold(true);
        await tick(800);
        adapter.stop();
        expect(clips).toEqual([800]);
    });

    it('switches between the modes while the microphone is open (fresh pause detection, no immediate stop)', async () => {
        const { adapter, recorders, tick } = setup();
        const stops = [];
        await adapter.start({ onClip() {}, onLevel() {}, onSpeech() {}, onStop: (reason) => stops.push(reason) });
        expect(recorders.at(-1).state).toBe('recording');
        adapter.setHoldMode(true);
        expect(recorders.at(-1).state).toBe('inactive');
        // 25 s in the hold mode, then back to tapping: the 20 s of silence of the hold mode do not count.
        await tick(25000);
        adapter.setHoldMode(false);
        expect(recorders.at(-1).state).toBe('recording');
        await tick(1000);
        expect(stops).toEqual([]);
        adapter.stop();
    });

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
});

describe('voice sheet hold-to-talk', () => {
    let storage;
    let adapter;
    let clock;

    /** A recognizer adapter that records the calls (hold mode, presses). */
    function spyAdapter() {
        const calls = [];
        let started = null;

        return {
            calls,
            release: () => started?.(),
            kind: 'spy',
            type: 'audio/webm',
            start: vi.fn(async () => {
                calls.push('start');
                // The microphone answers when the test says so (permission prompt), or at once.
                if (adapter.slow) await new Promise((resolve) => { started = resolve; });
            }),
            hold: vi.fn((pressed) => calls.push(pressed ? 'hold' : 'release')),
            setHoldMode: vi.fn((on) => calls.push(`mode:${on}`)),
            stop: vi.fn(() => calls.push('stop')),
        };
    }

    function make() {
        const component = voiceSheet({
            itemsOf: () => [], units: () => [], lists: () => [{ id: 'L', name: 'Wocheneinkauf', kind: 'shopping' }],
            insert: vi.fn(), patch: vi.fn(), getItem: vi.fn(), remove: vi.fn(),
            api: { post: vi.fn(async () => ({ text: '' })) }, storage, adapter: () => adapter, nav: {}, doc: null, now: () => clock,
        });
        component.$refs = { dialog: { open: false, showModal() { this.open = true; }, close() { this.open = false; } } };
        component.$t = (key) => key;
        component.$store = { sync: { online: true, user: { voice: { provider: 'Mistral, EU', enabled: true } } }, prefs: { set: vi.fn() } };
        component.init();
        component.openSheet({ kind: 'lists', listId: 'L' });

        return component;
    }

    /** A pointer event as the button gets it (touch by default). */
    function pointer(type = 'touch', button = 0) {
        const target = { setPointerCapture: vi.fn() };

        return { pointerType: type, button, pointerId: 7, currentTarget: target, preventDefault: vi.fn() };
    }

    beforeEach(() => {
        clock = 1000;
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

    it('a press captures the pointer, opens the microphone in the hold mode and records; the release sends', async () => {
        const sheet = make();
        expect(sheet.holdMode).toBe(true);
        const down = pointer();
        await sheet.holdStart(down);
        expect(down.preventDefault).toHaveBeenCalled();
        expect(down.currentTarget.setPointerCapture).toHaveBeenCalledWith(7);
        // The hold mode is set before the microphone starts (nothing records before the press).
        expect(adapter.calls.slice(0, 3)).toEqual(['mode:true', 'start', 'hold']);
        expect(sheet.phase).toBe('listening');
        expect(sheet.holding).toBe(true);
        clock += 1500;
        sheet.release();
        expect(adapter.calls.at(-1)).toBe('release');
        expect(sheet.holding).toBe(false);
        expect(sheet.holdHint).toBe('');
        // The next press uses the open microphone (no second start).
        await sheet.holdStart(pointer('mouse'));
        clock += 900;
        sheet.release();
        expect(adapter.calls.filter((call) => call === 'start')).toHaveLength(1);
        expect(adapter.calls.slice(-2)).toEqual(['hold', 'release']);
    });

    it('a release (pointerup, pointercancel or lost capture) only counts once', async () => {
        const sheet = make();
        await sheet.holdStart(pointer());
        clock += 1000;
        sheet.release();
        sheet.release();
        sheet.release();
        expect(adapter.calls.filter((call) => call === 'release')).toHaveLength(1);
    });

    it('says why a very short press sends nothing', async () => {
        const sheet = make();
        await sheet.holdStart(pointer());
        clock += 120;
        sheet.release();
        expect(sheet.holdHint).toBe('Too short: hold the microphone while you speak.');
        await sheet.holdStart(pointer());
        expect(sheet.holdHint).toBe('');
    });

    it('a press released while the microphone starts (permission prompt) records nothing and says it is ready', async () => {
        adapter.slow = true;
        const sheet = make();
        const pressing = sheet.holdStart(pointer());
        await Promise.resolve();
        sheet.release();
        adapter.release();
        await pressing;
        expect(adapter.calls).not.toContain('hold');
        expect(sheet.phase).toBe('listening');
        expect(sheet.holdHint).toBe('Microphone ready: hold it while you speak.');
    });

    it('ignores the right mouse button, and pointer events in the tap mode (the click toggles there)', async () => {
        const sheet = make();
        await sheet.holdStart(pointer('mouse', 2));
        expect(adapter.calls).toEqual([]);
        sheet.setHoldMode(false);
        expect(storage.getItem('shoppinglist.voice-hold')).toBe('0');
        const down = pointer();
        await sheet.holdStart(down);
        expect(down.preventDefault).not.toHaveBeenCalled();
        expect(adapter.calls).toEqual([]);
    });

    it('switching the mode while recording tells the recognizer at once', async () => {
        storage.setItem('shoppinglist.voice-hold', '0');
        const sheet = make();
        await sheet.startListening();
        expect(adapter.calls.slice(0, 2)).toEqual(['mode:false', 'start']);
        sheet.setHoldMode(true);
        expect(adapter.calls.at(-1)).toBe('mode:true');
        sheet.stopListening('user');
        expect(adapter.calls.at(-1)).toBe('stop');
    });
});
