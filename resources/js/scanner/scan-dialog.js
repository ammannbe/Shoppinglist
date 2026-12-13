// Camera scan dialog (`<x-scan-dialog>`, docs/barcode-scanning-plan.md section 4.2). One instance in the app shell;
// callers open it with `openScanner({ mode, title, continuous, onResult })`:
// - single shot (phase 2, `continuous: false`): the first good hit is shown briefly, the dialog closes and
//   `onResult(result)` gets the code ({ raw, format, kind, code, display, label }, detector.js `scanResult`);
// - continuous (phases 3–5: Einlagern, Einkauf, Inventur): every hit calls `onResult` and the dialog stays open;
//   the same code is ignored for `REPEAT_DELAY`, a different one is taken at once. A caller's `session` (reactive
//   object, phase 3: the Vorrat scan of pantry-scan-area.js) adds a mode switch (`modes`, `mode`, `setMode`), a target
//   select (`targets`: { label, placeholder, value, options, set }) on top and the result rows (`rows`: { id, kind,
//   icon, text, undo, undone, actions: [{ label, run }] }, `undo(row)`, `run(row, action)`, the last one announced by
//   `announcement`) below the preview; `onClose` runs when the dialog closed. `pauseScanner()`/`resumeScanner()` stop
//   and restart the detection for a dialog on top («Neues Produkt», the restock list). Phase 5 (the Inventur,
//   inventory-area.js) adds `title()` (a live title), `camera` ({ on, set(on) }: «Kamera aus», state `off`, the dialog
//   stays for typed and keyboard-wedge scans; `toggleCamera()`), `menu` (a «…» inside the dialog) and `footer`
//   ({ secondary, primary: { label, run, disabled() } }) and `inventory` (the result view, <x-inventory-result>).
// The camera runs only while the dialog is open and the page visible: closing (✕, back, Esc), `visibilitychange`
// hidden and `pagehide` stop every track; a session counter drops late results of a closed session (no leak between
// opens). Detection runs at most every `SCAN_INTERVAL` ms with one detection in flight, on the part of the frame
// inside the aiming frame only. Manual entry (check digit validated) and keyboard-wedge scanners (`data-wedge`) work
// without a camera. The pure helpers below are tested (tests/js/scan-dialog.test.js).

import { closeDialogThen } from '../layers.js';
import { detectPlatform } from '../install.js';
import { normalizeCode } from '../barcodes.js';
import { firstResult, getDetector, LINEAR_FORMATS, scanResult } from './detector.js';

/** Minimum time between two detections: at most 10 per second (low-end phones; measured in the e2e check). */
export const SCAN_INTERVAL = 100;
/** 1D codes: the same value in this many detections in a row before it counts (cuts misreads). */
export const CONFIRM_LINEAR = 2;
/** Continuous mode: the same code again within this time is ignored. */
export const REPEAT_DELAY = 2000;
/** Single shot: how long the hit is shown before the dialog closes. */
export const FOUND_DELAY = 600;
/** Aiming frame, as part of the visible preview (also the region that is decoded). */
export const FRAME = { width: 0.8, height: 0.55 };
/** Decoded crops are scaled down to this width at most (decode time grows with the pixels). */
export const MAX_CROP_WIDTH = 960;

const CAMERA_KEY = 'shoppinglist.scan-camera';

/** Why the camera cannot be used before asking for it: 'insecure', 'unsupported' or null. */
export function cameraUnavailable({ secure = globalThis.isSecureContext, mediaDevices = globalThis.navigator?.mediaDevices } = {}) {
    if (!secure) return 'insecure';
    if (typeof mediaDevices?.getUserMedia !== 'function') return 'unsupported';

    return null;
}

/** Reason of a failed `getUserMedia` for the «Kamera nicht verfügbar» text. */
export function cameraErrorReason(error) {
    switch (error?.name) {
        case 'NotAllowedError':
        case 'PermissionDeniedError':
        case 'SecurityError':
            return 'denied';
        case 'NotFoundError':
        case 'DevicesNotFoundError':
        case 'OverconstrainedError':
            return 'nocamera';
        case 'NotReadableError':
        case 'TrackStartError':
        case 'AbortError':
            return 'inuse';
        default:
            return 'error';
    }
}

/** Texts (translation keys) of an unavailable camera: { title, text, help, retry }. */
export function unavailableTexts(reason, platform = 'desktop-chrome') {
    const ios = platform.startsWith('ios');
    const android = platform.startsWith('android');
    const texts = {
        insecure: { text: 'The camera needs a secure connection (HTTPS).', retry: false },
        unsupported: { text: 'This browser cannot use the camera.', retry: false },
        denied: {
            text: 'Camera access was not allowed.',
            help: ios
                ? 'iPhone: Settings › Safari › Camera › Allow. The app on the home screen asks again on its next start.'
                : android
                    ? 'Android: tap the icon left of the address › Permissions › allow Camera. Installed app: App info › Permissions.'
                    : 'Click the icon left of the address and allow the camera, then try again.',
            retry: true,
        },
        nocamera: { text: 'No camera was found on this device.', retry: true },
        inuse: { text: 'Another app is using the camera. Close it and try again.', retry: true },
        loadfailed: { text: 'The scanner could not be loaded.', retry: true },
        error: { text: 'The camera could not be started.', retry: true },
    };

    return { title: 'Camera not available', help: null, ...(texts[reason] ?? texts.error) };
}

/** `getUserMedia` constraints: the back camera (or the remembered one), 720p is plenty for barcodes. */
export function cameraConstraints(deviceId = null) {
    const size = { width: { ideal: 1280 }, height: { ideal: 720 } };

    return {
        audio: false,
        video: deviceId ? { deviceId: { exact: deviceId }, ...size } : { facingMode: { ideal: 'environment' }, ...size },
    };
}

/** Stops every track of a stream (the camera light goes off). */
export function stopStream(stream) {
    stream?.getTracks?.().forEach((track) => track.stop());
}

/** Torch and zoom of a video track, from its capabilities (missing in Firefox and Safari). */
export function trackFeatures(track) {
    let capabilities = {};
    try {
        capabilities = track?.getCapabilities?.() ?? {};
    } catch {
        capabilities = {};
    }
    const zoom = capabilities.zoom && Number(capabilities.zoom.max) >= 1.5 ? capabilities.zoom : null;

    return {
        torch: capabilities.torch === true || (Array.isArray(capabilities.torch) && capabilities.torch.includes(true)),
        zoom: zoom ? [Math.max(1, Number(zoom.min) || 1), Math.min(2, Number(zoom.max))] : null,
        focus: (capabilities.focusMode ?? []).includes('continuous'),
    };
}

/** The next camera of the list (wraps), the first one when the current one is unknown. */
export function nextCamera(cameras, currentId) {
    if (!cameras?.length) return null;
    const index = cameras.findIndex((camera) => camera.deviceId === currentId);

    return cameras[(index + 1) % cameras.length].deviceId;
}

/**
 * The part of the video inside the aiming frame, in video pixels. The preview is `object-fit: cover` in a box of
 * `boxWidth` × `boxHeight` CSS pixels, so the visible part of the video is a centred cut; the frame is `frame` of it.
 */
export function visibleCrop({ videoWidth, videoHeight, boxWidth, boxHeight, frame = FRAME }) {
    if (!videoWidth || !videoHeight) return null;
    let width = videoWidth;
    let height = videoHeight;
    if (boxWidth > 0 && boxHeight > 0) {
        const scale = Math.max(boxWidth / videoWidth, boxHeight / videoHeight);
        width = Math.min(videoWidth, boxWidth / scale);
        height = Math.min(videoHeight, boxHeight / scale);
    }
    const crop = { width: Math.round(width * frame.width), height: Math.round(height * frame.height) };

    return { x: Math.round((videoWidth - crop.width) / 2), y: Math.round((videoHeight - crop.height) / 2), ...crop };
}

/** Size the crop is decoded at: at most `max` wide, the aspect kept. */
export function decodeSize(crop, max = MAX_CROP_WIDTH) {
    const scale = Math.min(1, max / crop.width);

    return { width: Math.max(1, Math.round(crop.width * scale)), height: Math.max(1, Math.round(crop.height * scale)) };
}

/**
 * Rate limit of the detection loop: `ready(now)` when no detection is in flight and `interval` ms have passed since
 * the last one started. Keeps the measured numbers (detections, average decode time, detections per second).
 */
export function createRateGate(interval = SCAN_INTERVAL) {
    let busy = false;
    let lastStart = -Infinity;
    let first = null;
    let count = 0;
    let total = 0;
    let max = 0;

    return {
        ready(now) {
            return !busy && now - lastStart >= interval;
        },
        start(now) {
            busy = true;
            lastStart = now;
            first ??= now;
        },
        finish(now) {
            if (!busy) return;
            busy = false;
            const took = now - lastStart;
            count++;
            total += took;
            max = Math.max(max, took);
        },
        stats(now) {
            const seconds = first === null ? 0 : (now - first) / 1000;

            return {
                detections: count,
                averageMs: count ? Math.round(total / count) : 0,
                maxMs: Math.round(max),
                perSecond: seconds > 0 ? Math.round((count / seconds) * 10) / 10 : 0,
            };
        },
    };
}

/**
 * Filters detections into hits: 1D codes count after `confirm` equal reads in a row, 2D codes at once; in continuous
 * mode the same code is ignored for `repeatDelay` ms after a hit. `push(result, now)` returns the hit or null.
 */
export function createHitFilter({ confirm = CONFIRM_LINEAR, repeatDelay = REPEAT_DELAY } = {}) {
    let candidate = null;
    let streak = 0;
    let last = null;

    return {
        push(result, now) {
            if (!result) {
                candidate = null;
                streak = 0;
                return null;
            }
            const key = `${result.kind}:${result.code}`;
            streak = candidate === key ? streak + 1 : 1;
            candidate = key;
            const needed = LINEAR_FORMATS.includes(result.format) ? confirm : 1;
            if (streak < needed) return null;
            if (last?.key === key && now - last.at < repeatDelay) {
                last.at = now;
                return null;
            }
            last = { key, at: now };
            candidate = null;
            streak = 0;

            return result;
        },
        reset() {
            candidate = null;
            streak = 0;
            last = null;
        },
        /** The last hit counts as seen `now` again (ignored for another `repeatDelay`); the streak starts over. */
        hold(now) {
            candidate = null;
            streak = 0;
            if (last) last.at = now;
        },
    };
}

/** A typed code: digits typed in groups («7610 2000-1») without the separators, any other text trimmed. */
export function manualValue(text) {
    const value = String(text ?? '').trim();

    return /^[\d\s-]+$/.test(value) ? value.replace(/[\s-]/g, '') : value;
}

/**
 * Manual entry: 'ok' when the text is a code that can be stored, 'check' for a GTIN length with a wrong check digit,
 * 'incomplete' while digits are still being typed (fewer than 14, not 8/12/13), 'invalid' otherwise, 'empty' for nothing.
 */
export function manualCodeState(text) {
    const value = manualValue(text);
    if (!value) return 'empty';
    if (/^\d+$/.test(value)) {
        if ([8, 12, 13, 14].includes(value.length)) return normalizeCode(value) ? 'ok' : 'check';

        return value.length < 14 ? 'incomplete' : 'invalid';
    }

    return normalizeCode(value) ? 'ok' : 'invalid';
}

/** Short beep (Web Audio oscillator, no audio file): a high one for a hit. */
export function beep(context, { frequency = 1760, duration = 0.08 } = {}) {
    if (!context) return;
    try {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = 'square';
        oscillator.frequency.value = frequency;
        gain.gain.setValueAtTime(0.08, context.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + duration);
        oscillator.connect(gain).connect(context.destination);
        oscillator.start();
        oscillator.stop(context.currentTime + duration);
    } catch {
        // No sound is fine: the result is also shown as text.
    }
}

function rememberedCamera() {
    try {
        return localStorage.getItem(CAMERA_KEY);
    } catch {
        return null;
    }
}

function rememberCamera(id) {
    try {
        if (id) localStorage.setItem(CAMERA_KEY, id);
        else localStorage.removeItem(CAMERA_KEY);
    } catch {
        // Private mode: not remembered.
    }
}

let instance = null;

/** Opens the scan dialog (see the top of this file). */
export function openScanner(options = {}) {
    instance?.open(options);
}

/** Pauses the detection while another dialog is on top (no-op when the scan dialog is closed). */
export function pauseScanner() {
    instance?.pause();
}

/** Detection again after `pauseScanner()` (no-op unless paused by it). */
export function resumeScanner() {
    if (instance?.pausedBy === 'caller') instance.resume();
}

/** Whether the scan dialog is open (a Vorrat scan then shows its result as a row there, not as a toast). */
export function scannerOpen() {
    return Boolean(instance && instance.state !== 'closed');
}

/** Alpine component of `<x-scan-dialog>` (registered as `scanDialog`). */
export function scanDialog({ detectorLoader = getDetector, media = () => navigator.mediaDevices } = {}) {
    // Not reactive (Alpine proxies break MediaStream and the detector's private fields).
    let stream = null;
    let track = null;
    let detection = null;
    let frameHandle = null;
    let foundTimer = null;
    let session = 0;
    let gate = createRateGate();
    let filter = createHitFilter();
    let audio = null;
    let canvas = null;
    let cameraId = null;
    let cameras = [];
    let callback = null;
    let closeCallback = null;

    return {
        // closed | loading | starting | scanning | paused | found | unavailable | off (camera switched off by the session)
        state: 'closed',
        // What is loading: 'scanner' (first time: the wasm) or 'camera'.
        loadingWhat: 'camera',
        reason: null,
        options: { mode: 'single', title: '', continuous: false },
        // The caller's mode switch, target and result rows (continuous flows), null otherwise.
        session: null,
        pausedBy: null,
        result: null,
        results: [],
        torch: false,
        torchOn: false,
        zoomLevels: null,
        zoom: 1,
        canSwitch: false,
        manual: '',
        manualError: '',
        detectorKind: null,
        stats: null,

        init() {
            instance = this;
            this.onVisibility = () => {
                if (this.state === 'closed') return;
                if (document.visibilityState === 'hidden') this.pause({ release: true });
                else if (this.state === 'paused' && this.pausedBy === 'hidden') this.resume();
            };
            this.onPageHide = () => this.pause({ release: true });
            document.addEventListener('visibilitychange', this.onVisibility);
            window.addEventListener('pagehide', this.onPageHide);
        },
        destroy() {
            this.teardown();
            document.removeEventListener('visibilitychange', this.onVisibility);
            window.removeEventListener('pagehide', this.onPageHide);
            if (instance === this) instance = null;
        },

        get unavailable() {
            return this.reason ? unavailableTexts(this.reason, detectPlatform()) : null;
        },
        get manualState() {
            return manualCodeState(this.manual);
        },

        /** Opens the dialog and starts the camera (called from a click: the audio context may start here). */
        open({ mode = 'single', title = '', continuous = false, onResult = null, session = null, onClose = null } = {}) {
            this.teardown();
            callback = typeof onResult === 'function' ? onResult : null;
            closeCallback = typeof onClose === 'function' ? onClose : null;
            this.options = { mode, title, continuous: Boolean(continuous) };
            this.session = session;
            this.pausedBy = null;
            Object.assign(this, { result: null, results: [], manual: '', manualError: '', reason: null, stats: null });
            if (this.$store.prefs.scan_sound !== false && !audio) {
                const Context = window.AudioContext ?? window.webkitAudioContext;
                try {
                    audio = Context ? new Context() : null;
                } catch {
                    audio = null;
                }
            }
            audio?.resume?.().catch(() => {});
            if (!this.$root.open) this.$root.showModal();
            // A session may start without the camera (phase 5, Inventur with a keyboard-wedge scanner: «Kamera aus»).
            if (session?.camera && !session.camera.on) {
                this.state = 'off';
                return;
            }
            this.start();
        },
        /** «Kamera aus» / «Kamera an» of a session (`session.camera`: { on, set(on) }): the dialog stays for typed or wedge scans. */
        toggleCamera() {
            if (!this.session?.camera) return;
            const on = this.state === 'off';
            this.session.camera.set(on);
            if (on) {
                this.pausedBy = null;
                this.start();
                return;
            }
            this.teardown();
            this.pausedBy = null;
            this.state = 'off';
        },
        close() {
            this.$root.close();
        },
        /** `close` event of the dialog (✕, back, Esc, after a single-shot hit): everything stops. */
        closed() {
            this.teardown();
            this.state = 'closed';
            this.session = null;
            this.pausedBy = null;
            const done = closeCallback;
            closeCallback = null;
            done?.();
        },

        /** Stops the camera and the loop; late results of this session are dropped. */
        teardown() {
            session++;
            clearTimeout(foundTimer);
            this.stopCamera();
            gate = createRateGate();
            filter = createHitFilter();
        },
        stopCamera() {
            this.stopLoop();
            stopStream(stream);
            stream = null;
            track = null;
            if (this.$refs.video) this.$refs.video.srcObject = null;
            this.torchOn = false;
        },

        async start() {
            const token = ++session;
            this.reason = cameraUnavailable({ secure: window.isSecureContext, mediaDevices: media() });
            if (this.reason) {
                this.state = 'unavailable';
                return;
            }
            this.state = 'loading';
            this.loadingWhat = detection ? 'camera' : 'scanner';
            const detectorPromise = detectorLoader().then((value) => {
                if (token === session) this.loadingWhat = 'camera';
                return value;
            });
            const remembered = cameraId ?? rememberedCamera();
            let camera;
            try {
                camera = await this.openCamera(remembered);
            } catch (error) {
                if (token !== session) return;
                this.reason = cameraErrorReason(error);
                this.state = 'unavailable';
                detectorPromise.catch(() => {});
                return;
            }
            if (token !== session) {
                stopStream(camera);
                return;
            }
            stream = camera;
            [track] = stream.getVideoTracks();
            try {
                detection = await detectorPromise;
            } catch {
                if (token !== session) return;
                this.stopCamera();
                this.reason = 'loadfailed';
                this.state = 'unavailable';
                return;
            }
            if (token !== session) return;
            this.detectorKind = detection.kind;
            const video = this.$refs.video;
            video.srcObject = stream;
            try {
                await video.play();
            } catch {
                // Autoplay of a muted inline video is allowed; play() may still reject when the dialog closed meanwhile.
            }
            if (token !== session) return;
            await this.readFeatures(token);
            if (token !== session) return;
            this.state = 'scanning';
            this.schedule(token);
        },
        /** getUserMedia; a remembered camera that is gone falls back to the back camera. */
        async openCamera(deviceId) {
            try {
                return await media().getUserMedia(cameraConstraints(deviceId));
            } catch (error) {
                if (!deviceId || !['OverconstrainedError', 'NotFoundError'].includes(error?.name)) throw error;
                rememberCamera(null);
                cameraId = null;

                return media().getUserMedia(cameraConstraints(null));
            }
        },
        /** Torch, zoom and the camera switch, only when the camera/browser offers them. */
        async readFeatures(token) {
            const features = trackFeatures(track);
            this.torch = features.torch;
            this.zoomLevels = features.zoom;
            this.zoom = features.zoom ? features.zoom[0] : 1;
            if (features.focus) track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
            try {
                const devices = await media().enumerateDevices();
                if (token !== session) return;
                cameras = devices.filter((device) => device.kind === 'videoinput' && device.deviceId);
            } catch {
                cameras = [];
            }
            cameraId = track?.getSettings?.().deviceId ?? cameraId;
            this.canSwitch = cameras.length > 1;
        },

        schedule(token) {
            const video = this.$refs.video;
            this.frameByVideo = typeof video.requestVideoFrameCallback === 'function';
            const tick = () => this.tick(token);
            frameHandle = this.frameByVideo ? video.requestVideoFrameCallback(tick) : requestAnimationFrame(tick);
        },
        async tick(token) {
            if (token !== session || this.state !== 'scanning') return;
            const video = this.$refs.video;
            const now = performance.now();
            if (gate.ready(now) && video.readyState >= 2 && video.videoWidth) {
                gate.start(now);
                let barcodes = [];
                try {
                    barcodes = await detection.detector.detect(this.frameCanvas(video));
                } catch {
                    barcodes = [];
                }
                gate.finish(performance.now());
                if (token !== session) return;
                this.stats = gate.stats(performance.now());
                const hit = filter.push(firstResult(barcodes), Date.now());
                if (hit && this.state === 'scanning') {
                    this.hit(hit);
                    if (!this.options.continuous) return;
                }
            }
            if (token === session && this.state === 'scanning') this.schedule(token);
        },
        /** The aiming frame's part of the current video frame on a canvas. */
        frameCanvas(video) {
            const box = video.getBoundingClientRect();
            const crop = visibleCrop({ videoWidth: video.videoWidth, videoHeight: video.videoHeight, boxWidth: box.width, boxHeight: box.height });
            const size = decodeSize(crop);
            canvas ??= document.createElement('canvas');
            if (canvas.width !== size.width) canvas.width = size.width;
            if (canvas.height !== size.height) canvas.height = size.height;
            const context = canvas.getContext('2d', { willReadFrequently: true });
            context.drawImage(video, crop.x, crop.y, crop.width, crop.height, 0, 0, size.width, size.height);

            return canvas;
        },

        /** A good read (camera or manual): feedback, then single shot closes and hands it over. */
        hit(result) {
            this.result = result;
            this.feedback();
            if (this.options.continuous) {
                this.results = [result, ...this.results].slice(0, 20);
                callback?.(result);
                return;
            }
            this.state = 'found';
            const token = session;
            foundTimer = setTimeout(() => {
                if (token !== session) return;
                const done = callback;
                closeDialogThen(this.$root, () => done?.(result));
            }, FOUND_DELAY);
            // No more detections; the paused video keeps the frame with the code until the dialog closes (and stops
            // every track, `closed()`).
            this.stopLoop();
            this.$refs.video?.pause?.();
        },
        feedback() {
            if (this.$store.prefs.scan_sound !== false) beep(audio);
            if (typeof navigator.vibrate === 'function') {
                try {
                    navigator.vibrate(50);
                } catch {
                    // Not allowed (no user activation): the text and the green frame stay.
                }
            }
        },

        /** Manual entry and keyboard-wedge scans in the dialog. */
        submitManual(raw = this.manual) {
            const state = manualCodeState(raw);
            if (state === 'empty') return;
            if (state === 'check') {
                this.manualError = 'check';
                return;
            }
            // Other lengths are «other» codes (like the product dialog's field), only an impossible text is refused.
            const result = scanResult({ rawValue: manualValue(raw), format: null });
            if (!result) {
                this.manualError = 'invalid';
                return;
            }
            this.manual = '';
            this.manualError = '';
            this.hit(result);
        },

        /** Pauses detection (another dialog on top, phases 3–5) or releases the camera (page hidden). */
        pause({ release = false } = {}) {
            // Page hidden while a dialog on top paused the detection: the camera goes too (camera only while the page
            // is visible), the caller's pause stays (`resume()` starts the camera again, no track runs any more).
            if (release && this.state === 'paused') {
                if (stream) {
                    session++;
                    this.stopCamera();
                }
                return;
            }
            if (!['scanning', 'loading'].includes(this.state)) return;
            this.pausedBy = release ? 'hidden' : 'caller';
            session++;
            if (release) this.stopCamera();
            else this.stopLoop();
            this.state = 'paused';
        },
        stopLoop() {
            if (frameHandle === null) return;
            const video = this.$refs.video;
            if (this.frameByVideo && video?.cancelVideoFrameCallback) video.cancelVideoFrameCallback(frameHandle);
            else cancelAnimationFrame(frameHandle);
            frameHandle = null;
        },
        resume() {
            if (this.state !== 'paused') return;
            // After a dialog on top the package that caused it is usually still in view: its code stays ignored
            // (`REPEAT_DELAY` from now on, renewed while it is seen), so a code just assigned is not counted again.
            if (this.pausedBy === 'caller') filter.hold(Date.now());
            else filter.reset();
            this.pausedBy = null;
            // A live camera that is shown in the preview continues; a pause while it was still loading (stream there,
            // detector not yet, so never attached to the video) or a released one starts again (the old stream stops).
            if (stream && track?.readyState === 'live' && detection && this.$refs.video?.srcObject === stream) {
                const token = ++session;
                this.state = 'scanning';
                this.schedule(token);
                return;
            }
            if (stream) this.stopCamera();
            this.start();
        },
        retry() {
            this.teardown();
            this.start();
        },

        async toggleTorch() {
            if (!track || !this.torch) return;
            const on = !this.torchOn;
            try {
                await track.applyConstraints({ advanced: [{ torch: on }] });
                this.torchOn = on;
            } catch {
                this.torch = false;
            }
        },
        async setZoom(level) {
            if (!track || !this.zoomLevels) return;
            try {
                await track.applyConstraints({ advanced: [{ zoom: level }] });
                this.zoom = level;
            } catch {
                this.zoomLevels = null;
            }
        },
        async switchCamera() {
            const id = nextCamera(cameras, cameraId);
            if (!id || id === cameraId) return;
            cameraId = id;
            rememberCamera(id);
            this.teardown();
            await this.start();
        },
    };
}
