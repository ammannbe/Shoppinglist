import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    createRecognizer, createSegmenter, extensionOf, fakeAdapter, micErrorReason, micTexts, micUnavailable, recordingType, segmentAdapter,
} from '../../resources/js/voice/recognizer.js';

describe('microphone checks', () => {
    it('needs a secure context, getUserMedia and MediaRecorder', () => {
        const mediaDevices = { getUserMedia() {} };
        expect(micUnavailable({ secure: false, mediaDevices, Recorder: function Recorder() {} })).toBe('insecure');
        expect(micUnavailable({ secure: true, mediaDevices: {}, Recorder: function Recorder() {} })).toBe('unsupported');
        expect(micUnavailable({ secure: true, mediaDevices, Recorder: undefined })).toBe('unsupported');
        expect(micUnavailable({ secure: true, mediaDevices, Recorder: function Recorder() {} })).toBeNull();
    });

    it('maps getUserMedia errors like the camera', () => {
        expect(micErrorReason({ name: 'NotAllowedError' })).toBe('denied');
        expect(micErrorReason({ name: 'NotFoundError' })).toBe('nomic');
        expect(micErrorReason({ name: 'NotReadableError' })).toBe('inuse');
        expect(micErrorReason(new Error('x'))).toBe('error');
        expect(micTexts('denied', 'ios-safari').help).toMatch(/iPhone/);
        expect(micTexts('denied', 'android-chrome').help).toMatch(/Android/);
        expect(micTexts('nomic').retry).toBe(true);
        expect(micTexts('insecure').retry).toBe(false);
        expect(micTexts('whatever').text).toBe('The microphone could not be started.');
    });

    it('records webm/opus where possible, Safari mp4', () => {
        const chrome = { isTypeSupported: (type) => type.startsWith('audio/webm') };
        const safari = { isTypeSupported: (type) => type === 'audio/mp4' };
        expect(recordingType(chrome)).toBe('audio/webm;codecs=opus');
        expect(recordingType(safari)).toBe('audio/mp4');
        expect(recordingType({})).toBe('');
        expect(extensionOf('audio/mp4')).toBe('mp4');
        expect(extensionOf('audio/ogg;codecs=opus')).toBe('ogg');
        expect(extensionOf('audio/webm;codecs=opus')).toBe('webm');
    });
});

describe('createSegmenter', () => {
    // Feeds `level` every 50 ms from `from` to `to` (ms), returns the events with their times.
    function run(segmenter, steps) {
        const events = [];
        for (const [from, to, level] of steps) {
            for (let time = from; time < to; time += 50) {
                const event = segmenter.feed(time, level);
                if (event) events.push([event, time]);
            }
        }

        return events;
    }

    it('cuts a sentence at a speech pause', () => {
        const segmenter = createSegmenter();
        const events = run(segmenter, [[0, 500, 0.002], [500, 1700, 0.08], [1700, 2800, 0.002]]);
        expect(events.map(([event]) => event)).toEqual(['speech', 'cut']);
        // The pause of 800 ms after the last voiced sample.
        expect(events[1][1]).toBeGreaterThanOrEqual(2450);
        expect(events[1][1]).toBeLessThanOrEqual(2550);
    });

    it('ignores short noises and restarts silent clips', () => {
        const segmenter = createSegmenter({ idleMs: 2000 });
        const events = run(segmenter, [[0, 100, 0.002], [100, 200, 0.2], [200, 2100, 0.002]]);
        expect(events.map(([event]) => event)).toEqual(['reset']);
    });

    it('follows the noise floor of a loud kitchen', () => {
        const segmenter = createSegmenter();
        run(segmenter, [[0, 2000, 0.03]]);
        // 0.03 background noise: the threshold rises above it, the hum is no speech.
        expect(segmenter.threshold).toBeGreaterThan(0.06);
        expect(segmenter.hasSpeech).toBe(false);
        const events = run(segmenter, [[2000, 3000, 0.2], [3000, 4000, 0.03]]);
        expect(events.map(([event]) => event)).toEqual(['speech', 'cut']);
    });

    it('cuts long speech and stops after a long silence', () => {
        const segmenter = createSegmenter({ maxClipMs: 3000 });
        expect(run(segmenter, [[0, 500, 0.002], [500, 3700, 0.1]]).map(([event]) => event)).toEqual(['speech', 'cut', 'speech']);
        const quiet = createSegmenter({ autoStopMs: 5000, idleMs: 60000 });
        const events = run(quiet, [[0, 5200, 0.001]]);
        expect(events[0][0]).toBe('stop');
    });
});

describe('createRecognizer', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('reports clips as pending, then final in their order, and texts of a realtime-like adapter', async () => {
        const sentences = [];
        const states = [];
        const transcribe = vi.fn(async (blob) => blob.fakeText);
        const recognizer = createRecognizer({
            adapter: fakeAdapter({ script: [{ clip: true, text: 'drei Eier', delay: 100 }, { clip: true, text: '', delay: 100 }, { text: 'Milch', delay: 100 }] }),
            transcribe, onSentence: (sentence) => sentences.push(sentence), onState: (state) => states.push(state),
        });
        await recognizer.start();
        expect(states).toEqual(['listening']);
        await vi.advanceTimersByTimeAsync(400);
        expect(sentences.map(({ status, text }) => [status, text])).toEqual([
            ['pending', ''], ['final', 'drei Eier'], ['pending', ''], ['empty', ''], ['final', 'Milch'],
        ]);
        expect(transcribe).toHaveBeenCalledTimes(2);
        expect(transcribe.mock.calls[0][1]).toEqual({ durationMs: 2000 });
        recognizer.stop();
        expect(states).toEqual(['listening', 'stopped']);
        expect(recognizer.running).toBe(false);
    });

    it('a failed transcription is an error sentence; recording goes on', async () => {
        const sentences = [];
        const recognizer = createRecognizer({
            adapter: fakeAdapter({ script: [{ clip: true, text: 'x', delay: 10 }] }),
            transcribe: async () => { throw new Error('429'); }, onSentence: (sentence) => sentences.push(sentence),
        });
        await recognizer.start();
        await vi.advanceTimersByTimeAsync(20);
        expect(sentences.map(({ status }) => status)).toEqual(['pending', 'error']);
        expect(recognizer.running).toBe(true);
    });

    it('stops by itself: silence and the maximum length', async () => {
        const states = [];
        const recognizer = createRecognizer({ adapter: fakeAdapter({ script: [{ stop: 'silence', delay: 50 }] }), transcribe: vi.fn(), onSentence() {}, onState: (state, reason) => states.push([state, reason]) });
        await recognizer.start();
        await vi.advanceTimersByTimeAsync(60);
        expect(states).toEqual([['listening', undefined], ['stopped', 'silence']]);

        const long = [];
        const second = createRecognizer({ adapter: fakeAdapter(), transcribe: vi.fn(), onSentence() {}, onState: (state, reason) => long.push([state, reason]), maxMs: 1000 });
        await second.start();
        await vi.advanceTimersByTimeAsync(1000);
        expect(long.at(-1)).toEqual(['stopped', 'max']);
    });

    it('reports a refused microphone once', async () => {
        const states = [];
        const recognizer = createRecognizer({ adapter: fakeAdapter({ error: 'denied' }), transcribe: vi.fn(), onSentence() {}, onState: (state, reason) => states.push([state, reason]) });
        await recognizer.start();
        expect(states).toEqual([['error', 'denied']]);
        expect(recognizer.running).toBe(false);
    });
});

describe('segmentAdapter', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    // MediaRecorder, the analyser and the clock as plain mocks.
    function setup(levels) {
        let time = 0;
        const recorders = [];
        class Recorder {
            static isTypeSupported(type) { return type === 'audio/webm;codecs=opus'; }

            constructor(stream, options) {
                this.options = options;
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
        let index = 0;
        class Context {
            createAnalyser() {
                return { fftSize: 0, getFloatTimeDomainData: (buffer) => buffer.fill(levels[Math.min(index++, levels.length - 1)]) };
            }

            createMediaStreamSource() { return { connect() {} }; }

            close() { return Promise.resolve(); }
        }

        return { recorders, track, media, adapter: segmentAdapter({ media: () => media, Recorder, AudioContext: Context, now: () => time }), tick: async (ms) => { for (let at = 0; at < ms; at += 50) { time += 50; await vi.advanceTimersByTimeAsync(50); } } };
    }

    it('sends one clip per sentence and releases the microphone', async () => {
        const { adapter, recorders, track, media, tick } = setup([...Array(10).fill(0.002), ...Array(20).fill(0.1), ...Array(30).fill(0.002)]);
        const clips = [];
        await adapter.start({ onClip: (blob, ms) => clips.push([blob.type, ms]), onLevel() {}, onSpeech() {} });
        expect(media.getUserMedia.mock.calls[0][0].audio).toMatchObject({ echoCancellation: true, noiseSuppression: true });
        expect(recorders[0].options).toEqual({ mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 32000 });
        await tick(3000);
        expect(clips.length).toBe(1);
        expect(clips[0][0]).toBe('audio/webm;codecs=opus');
        // The next clip records already.
        expect(recorders.at(-1).state).toBe('recording');
        adapter.stop();
        expect(track.stop).toHaveBeenCalled();
        expect(clips.length).toBe(1);
    });

    it('hold-to-talk records from press to release', async () => {
        const { adapter, tick } = setup(Array(100).fill(0.002));
        const clips = [];
        await adapter.start({ onClip: (blob, ms) => clips.push(ms), onLevel() {}, onSpeech() {} });
        adapter.setHoldMode(true);
        adapter.hold(true);
        await tick(1500);
        adapter.hold(false);
        expect(clips).toEqual([1500]);
        adapter.stop();
    });

    it('reports a denied microphone', async () => {
        const errors = [];
        const adapter = segmentAdapter({ media: () => ({ getUserMedia: async () => { throw Object.assign(new Error('no'), { name: 'NotAllowedError' }); } }), Recorder: class {}, AudioContext: class {} });
        await expect(adapter.start({ onError: (reason) => errors.push(reason) })).rejects.toThrow();
        expect(errors).toEqual(['denied']);
    });
});
