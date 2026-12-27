// Voice input, recognition (AGENTS.md «Voice input»): the microphone turned into sentences. v1 is clip based
// («Satz für Satz»): the `segment` adapter records with MediaRecorder and cuts a clip at every speech pause (Web Audio
// level, `createSegmenter`), the recognizer sends each clip to the server (`transcribe`, POST /voice/transcribe) and
// reports the sentence as pending, then final (or empty/failed). Adapters share one small interface, so a `realtime`
// adapter (WebRTC, interim text) can be added later without touching the sheet:
//
//   adapter.start({ onClip(blob, durationMs), onText(text, { final }), onLevel(level), onSpeech(active), onStop(reason), onError(reason) })
//   adapter.stop()          → flushes the current clip (if it holds speech) and releases the microphone
//   adapter.hold(pressed)   → hold-to-talk: pressed starts a clip, released ends it (no pause detection meanwhile)
//   adapter.setHoldMode(on) → hold-to-talk mode: no pause detection and no clip between the presses (also before start)
//
// `fake` (tests, e2e) emits scripted clips or texts. Pure parts (segmenter, error reasons, recording type) are tested in
// tests/js/voice-recognizer.test.js; the real microphone only in the browser (tests/e2e/voice-sheet.mjs).
//
// Formats: the first type MediaRecorder supports of RECORDING_TYPES (Chrome/Firefox webm/opus, Safari mp4/aac). All of
// them, also Safari's fragmented mp4, were accepted by Voxtral in the real check of 2026-12-24 (AGENTS.md), so no WAV
// encoder is needed.

/** Speech pause that ends a sentence (ms). */
export const SILENCE_CUT_MS = 800;
/** Shortest speech that counts (ms): coughs and clicks are not sent. */
export const MIN_SPEECH_MS = 300;
/** Longest clip (ms): cut even without a pause (the server takes 30 s). */
export const MAX_CLIP_MS = 25000;
/** Silence before the recorder starts a fresh clip (the leading silence is not sent). */
export const IDLE_RESTART_MS = 4000;
/** Recording stops by itself after this much silence (ms) … */
export const AUTO_STOP_SILENCE_MS = 20000;
/** … and after this long in total (ms). */
export const MAX_SESSION_MS = 10 * 60 * 1000;
/** Level sampling interval (ms). */
export const LEVEL_INTERVAL = 50;

export const RECORDING_TYPES = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/mp4;codecs=mp4a.40.2'];

/** Why the microphone cannot be used before asking: insecure | unsupported | null. */
export function micUnavailable({
    secure = globalThis.isSecureContext, mediaDevices = globalThis.navigator?.mediaDevices, Recorder = globalThis.MediaRecorder,
} = {}) {
    if (!secure) return 'insecure';
    if (typeof mediaDevices?.getUserMedia !== 'function' || typeof Recorder !== 'function') return 'unsupported';

    return null;
}

/** Reason of a failed `getUserMedia` (like `cameraErrorReason`): denied | nomic | inuse | error. */
export function micErrorReason(error) {
    switch (error?.name) {
        case 'NotAllowedError':
        case 'PermissionDeniedError':
        case 'SecurityError':
            return 'denied';
        case 'NotFoundError':
        case 'DevicesNotFoundError':
        case 'OverconstrainedError':
            return 'nomic';
        case 'NotReadableError':
        case 'TrackStartError':
        case 'AbortError':
            return 'inuse';
        default:
            return 'error';
    }
}

/** The first recording type the browser supports ('' = the browser's default). */
export function recordingType(Recorder = globalThis.MediaRecorder) {
    if (typeof Recorder?.isTypeSupported !== 'function') return '';

    return RECORDING_TYPES.find((type) => {
        try {
            return Recorder.isTypeSupported(type);
        } catch {
            return false;
        }
    }) ?? '';
}

/** File extension of a recorded type (the server detects the container itself). */
export function extensionOf(type) {
    if (/ogg/.test(type)) return 'ogg';
    if (/mp4|aac|m4a/.test(type)) return 'mp4';
    if (/wav/.test(type)) return 'wav';

    return 'webm';
}

/**
 * Pause detection (pure): fed with the microphone level (RMS 0…1) every few ms, it says when a clip with speech is
 * complete (`cut`), when a clip without speech should be dropped (`reset`), and when to stop (`stop`). The speech
 * threshold follows the noise floor (kitchens are loud): `max(minLevel, floor × factor)`.
 *
 * @returns {{ feed: (time: number, level: number) => ('speech'|'cut'|'reset'|'stop'|null), clipStarted: (time: number) => void, speaking: boolean, hasSpeech: boolean, threshold: number }}
 */
export function createSegmenter({
    silenceMs = SILENCE_CUT_MS, minSpeechMs = MIN_SPEECH_MS, maxClipMs = MAX_CLIP_MS, idleMs = IDLE_RESTART_MS,
    autoStopMs = AUTO_STOP_SILENCE_MS, minLevel = 0.012, factor = 2.5, calibrateMs = 400,
} = {}) {
    // Noise floor: the mean of the first `calibrateMs` (no speech counted meanwhile), then it follows the quiet parts
    // (down at once, up slowly), so a humming fridge or a fan does not count as speech.
    let floor = null;
    let calibration = [];
    let begin = null;
    let clipStart = null;
    let speechStart = null;
    let speech = 0;
    let lastVoice = null;
    let lastSpeechAny = null;
    let previous = null;

    const state = {
        speaking: false,
        hasSpeech: false,
        threshold: minLevel,
        clipStarted(time) {
            clipStart = time;
            speech = 0;
            speechStart = null;
            state.hasSpeech = false;
            state.speaking = false;
        },
        feed(time, level) {
            if (begin === null) begin = time;
            if (clipStart === null) state.clipStarted(time);
            if (lastSpeechAny === null) lastSpeechAny = time;
            const step = previous === null ? 0 : Math.max(0, time - previous);
            previous = time;
            const value = Math.max(0, Number(level) || 0);
            if (calibration && time - begin < calibrateMs) {
                calibration.push(value);
                floor = calibration.reduce((sum, each) => sum + each, 0) / calibration.length;
                state.threshold = Math.max(minLevel, floor * factor);

                return null;
            }
            calibration = null;
            state.threshold = Math.max(minLevel, (floor ?? 0) * factor);
            const voiced = value >= state.threshold;
            if (!voiced) floor = value < (floor ?? value) ? value : floor * 0.9 + value * 0.1;
            if (voiced) {
                lastVoice = time;
                if (speechStart === null) speechStart = time;
                speech += step;
                if (!state.hasSpeech && speech >= minSpeechMs) {
                    state.hasSpeech = true;
                    state.speaking = true;
                    lastSpeechAny = time;

                    return 'speech';
                }
                if (state.hasSpeech) lastSpeechAny = time;
            }
            if (state.hasSpeech && (time - clipStart >= maxClipMs || (!voiced && time - lastVoice >= silenceMs))) {
                state.clipStarted(time);

                return 'cut';
            }
            if (!state.hasSpeech) {
                // Short noises without speech do not add up to a sentence.
                if (!voiced && speechStart !== null && time - lastVoice >= silenceMs) {
                    speech = 0;
                    speechStart = null;
                }
                if (time - lastSpeechAny >= autoStopMs) return 'stop';
                if (time - clipStart >= idleMs) {
                    state.clipStarted(time);

                    return 'reset';
                }
            }

            return null;
        },
    };

    return state;
}

/** RMS level (0…1) of an AnalyserNode's current samples. */
function rmsOf(analyser, buffer) {
    analyser.getFloatTimeDomainData(buffer);
    let sum = 0;
    for (const sample of buffer) sum += sample * sample;

    return Math.sqrt(sum / buffer.length);
}

/**
 * The microphone with MediaRecorder and pause detection (see the top of the file).
 *
 * @param {object} [options]
 * @param {() => MediaDevices} [options.media]
 * @param {typeof MediaRecorder} [options.Recorder]
 * @param {typeof AudioContext} [options.AudioContext]
 * @param {() => number} [options.now]
 */
export function segmentAdapter({
    media = () => globalThis.navigator?.mediaDevices,
    Recorder = globalThis.MediaRecorder,
    AudioContext: Context = globalThis.AudioContext ?? globalThis.webkitAudioContext,
    now = () => globalThis.performance?.now?.() ?? Date.now(),
    segmenter = createSegmenter,
} = {}) {
    let stream = null;
    let context = null;
    let analyser = null;
    let buffer = null;
    let timer = null;
    let recorder = null;
    let handlers = null;
    let holding = false;
    // Hold-to-talk mode: only a press records. Without it the pause detection kept running between the presses and
    // recorded (and sent) clips on its own, then stopped after 20 s of silence, so holding seemed to do nothing.
    let holdMode = false;
    let segments = null;
    const type = recordingType(Recorder);

    function startClip(at = now()) {
        const current = { chunks: [], started: at, recorder: null };
        const options = type ? { mimeType: type, audioBitsPerSecond: 32000 } : {};
        const instance = new Recorder(stream, options);
        current.recorder = instance;
        instance.ondataavailable = (event) => { if (event.data?.size) current.chunks.push(event.data); };
        instance.start();
        recorder = current;
        segments?.clipStarted(at);
    }

    /** Ends the current clip; `send` false drops it (silence). A new clip starts unless `restart` is false. */
    function endClip({ send = true, restart = true } = {}) {
        const current = recorder;
        recorder = null;
        if (current) {
            const durationMs = Math.round(now() - current.started);
            current.recorder.onstop = () => {
                if (!send) return;
                const blob = new Blob(current.chunks, { type: current.recorder.mimeType || type || 'audio/webm' });
                if (blob.size) handlers?.onClip?.(blob, durationMs);
            };
            try {
                current.recorder.stop();
            } catch {
                // Already stopped.
            }
        }
        if (restart && stream) startClip();
    }

    function sample() {
        if (!analyser || !segments) return;
        const level = rmsOf(analyser, buffer);
        handlers?.onLevel?.(level);
        if (holding || holdMode) return;
        const event = segments.feed(now(), level);
        if (event === 'speech') handlers?.onSpeech?.(true);
        else if (event === 'cut') {
            handlers?.onSpeech?.(false);
            endClip();
        } else if (event === 'reset') endClip({ send: false });
        else if (event === 'stop') handlers?.onStop?.('silence');
    }

    function release() {
        clearInterval(timer);
        timer = null;
        for (const track of stream?.getTracks?.() ?? []) track.stop();
        stream = null;
        context?.close?.().catch(() => {});
        context = null;
        analyser = null;
    }

    return {
        kind: 'segment',
        type,
        async start(next) {
            handlers = next;
            segments = segmenter();
            try {
                stream = await media().getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
            } catch (error) {
                handlers?.onError?.(micErrorReason(error));
                throw error;
            }
            try {
                context = new Context();
                // Created after an await (outside the tap): iOS starts it suspended, the level would stay 0.
                context.resume?.()?.catch?.(() => {});
                analyser = context.createAnalyser();
                analyser.fftSize = 1024;
                buffer = new Float32Array(analyser.fftSize);
                context.createMediaStreamSource(stream).connect(analyser);
            } catch {
                // No level meter: hold-to-talk still works, pauses are not detected.
                analyser = null;
            }
            if (!holding && !holdMode) startClip();
            timer = setInterval(sample, LEVEL_INTERVAL);
        },
        /** Hold-to-talk: a press starts a clip, the release sends it (speech or not, the server says). */
        hold(pressed) {
            if (!stream) return;
            if (pressed) {
                holding = true;
                endClip({ send: false, restart: false });
                startClip();
            } else if (holding) {
                holding = false;
                const long = recorder && now() - recorder.started >= MIN_SPEECH_MS;
                // In the hold mode the microphone waits for the next press (no clip in between).
                endClip({ send: Boolean(long), restart: !holdMode });
            }
        },
        setHoldMode(on) {
            holdMode = Boolean(on);
            holding = false;
            if (!stream) return;
            // Back to the pause detection: a fresh one (the silence while holding must not stop it at once).
            if (!holdMode) segments = segmenter();
            endClip({ send: false, restart: !holdMode });
        },
        stop() {
            const send = holding || Boolean(segments?.hasSpeech);
            holding = false;
            endClip({ send, restart: false });
            release();
        },
    };
}

/**
 * Scripted adapter for tests and the e2e check: `script` = [{ text, delay }] (a recognized sentence after `delay`
 * ms; `clip: true` sends it as a clip through `transcribe` instead, the blob carries the text).
 */
export function fakeAdapter({ script = [], error = null } = {}) {
    let timers = [];
    let handlers = null;

    return {
        kind: 'fake',
        type: 'audio/webm',
        async start(next) {
            handlers = next;
            if (error) {
                handlers.onError?.(error);
                throw Object.assign(new Error(error), { name: error });
            }
            let at = 0;
            for (const step of script) {
                at += step.delay ?? 0;
                timers.push(setTimeout(() => {
                    if (step.stop) handlers?.onStop?.(step.stop);
                    else if (step.clip) handlers?.onClip?.(Object.assign(new Blob([step.text ?? '']), { fakeText: step.text ?? '' }), step.durationMs ?? 2000);
                    else handlers?.onText?.(step.text ?? '', { final: step.final !== false });
                }, at));
            }
        },
        hold() {},
        setHoldMode() {},
        stop() {
            for (const timer of timers) clearTimeout(timer);
            timers = [];
            handlers = null;
        },
    };
}

/**
 * Microphone → sentences. `transcribe(blob, { durationMs })` resolves with the text; sentences are reported in order
 * of recording: `onSentence({ id, status: 'pending'|'final'|'empty'|'error', text, error })`.
 *
 * @param {object} options
 * @param {object} options.adapter segmentAdapter() | fakeAdapter() | later a realtime adapter
 * @param {(blob: Blob, meta: { durationMs: number }) => Promise<string>} options.transcribe
 * @param {(sentence: object) => void} options.onSentence
 * @param {(state: string, reason?: string) => void} [options.onState] listening | stopped | error
 * @param {(level: number) => void} [options.onLevel]
 * @param {(active: boolean) => void} [options.onSpeech]
 * @param {number} [options.maxMs] whole session (MAX_SESSION_MS)
 */
export function createRecognizer({ adapter, transcribe, onSentence, onState = () => {}, onLevel = () => {}, onSpeech = () => {}, maxMs = MAX_SESSION_MS, idPrefix = 's' }) {
    let sequence = 0;
    let running = false;
    let errored = false;
    let maxTimer = null;

    function stop(reason = 'user') {
        if (!running) return;
        running = false;
        clearTimeout(maxTimer);
        adapter.stop();
        onState('stopped', reason);
    }

    const sentence = (fields) => onSentence({ id: `${idPrefix}${Date.now().toString(36)}-${++sequence}`, ...fields });

    return {
        get running() {
            return running;
        },
        async start() {
            if (running) return;
            running = true;
            errored = false;
            try {
                await adapter.start({
                    onClip(blob, durationMs) {
                        const id = `${idPrefix}${Date.now().toString(36)}-${++sequence}`;
                        onSentence({ id, status: 'pending', text: '' });
                        Promise.resolve()
                            .then(() => transcribe(blob, { durationMs }))
                            .then((text) => onSentence({ id, status: String(text ?? '').trim() ? 'final' : 'empty', text: String(text ?? '').trim() }))
                            .catch((error) => onSentence({ id, status: 'error', text: '', error }));
                    },
                    onText(text, { final = true } = {}) {
                        if (final && String(text).trim()) sentence({ status: 'final', text: String(text).trim() });
                    },
                    onLevel,
                    onSpeech,
                    onStop: (reason) => stop(reason),
                    onError: (reason) => {
                        running = false;
                        errored = true;
                        onState('error', reason);
                    },
                });
            } catch (error) {
                running = false;
                if (!errored) onState('error', micErrorReason(error));

                return;
            }
            if (!running) return;
            maxTimer = setTimeout(() => stop('max'), maxMs);
            onState('listening');
        },
        stop,
        hold(pressed) {
            if (running) adapter.hold(pressed);
        },
        setHoldMode(on) {
            adapter.setHoldMode?.(on);
        },
    };
}

/** Texts (translation keys) of an unavailable microphone, like the camera's: { title, text, help, retry }. */
export function micTexts(reason, platform = 'desktop-chrome') {
    const ios = platform.startsWith('ios');
    const android = platform.startsWith('android');
    const texts = {
        insecure: { text: 'The microphone needs a secure connection (HTTPS).', retry: false },
        unsupported: { text: 'This browser cannot record audio.', retry: false },
        denied: {
            text: 'Microphone access was not allowed.',
            help: ios
                ? 'iPhone: Settings › Safari › Microphone › Allow. The app on the home screen asks again on its next start.'
                : android
                    ? 'Android: tap the icon left of the address › Permissions › allow Microphone. Installed app: App info › Permissions.'
                    : 'Click the icon left of the address and allow the microphone, then try again.',
            retry: true,
        },
        nomic: { text: 'No microphone was found on this device.', retry: true },
        inuse: { text: 'Another app is using the microphone. Close it and try again.', retry: true },
        error: { text: 'The microphone could not be started.', retry: true },
    };

    return { title: 'Microphone not available', help: null, ...(texts[reason] ?? texts.error) };
}
