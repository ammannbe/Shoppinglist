import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    cameraConstraints, cameraErrorReason, cameraUnavailable, createHitFilter, createRateGate, decodeSize, FOUND_DELAY,
    manualCodeState, manualValue, nextCamera, pauseScanner, REPEAT_DELAY, resumeScanner, SCAN_INTERVAL, scanDialog,
    scannerOpen, stopStream, trackFeatures, unavailableTexts, visibleCrop,
} from '../../resources/js/scanner/scan-dialog.js';

const ean = (code = '04006381333931') => ({ kind: 'gtin', code, format: 'ean_13', display: code.slice(1), raw: code.slice(1) });
const qr = (code = 'hello') => ({ kind: 'other', code, format: 'qr_code', display: code, raw: code });

describe('camera availability and errors', () => {
    it('needs a secure context and getUserMedia', () => {
        expect(cameraUnavailable({ secure: false, mediaDevices: { getUserMedia() {} } })).toBe('insecure');
        expect(cameraUnavailable({ secure: true, mediaDevices: undefined })).toBe('unsupported');
        expect(cameraUnavailable({ secure: true, mediaDevices: {} })).toBe('unsupported');
        expect(cameraUnavailable({ secure: true, mediaDevices: { getUserMedia() {} } })).toBeNull();
    });

    it('maps getUserMedia errors to the reasons shown', () => {
        expect(cameraErrorReason({ name: 'NotAllowedError' })).toBe('denied');
        expect(cameraErrorReason({ name: 'SecurityError' })).toBe('denied');
        expect(cameraErrorReason({ name: 'NotFoundError' })).toBe('nocamera');
        expect(cameraErrorReason({ name: 'OverconstrainedError' })).toBe('nocamera');
        expect(cameraErrorReason({ name: 'NotReadableError' })).toBe('inuse');
        expect(cameraErrorReason({ name: 'AbortError' })).toBe('inuse');
        expect(cameraErrorReason(new TypeError('x'))).toBe('error');
        expect(cameraErrorReason(undefined)).toBe('error');
    });

    it('explains a denied camera per platform and offers a retry only where it can help', () => {
        expect(unavailableTexts('denied', 'ios-safari').help).toMatch(/^iPhone: Settings › Safari › Camera/);
        expect(unavailableTexts('denied', 'android-chrome').help).toMatch(/^Android:/);
        expect(unavailableTexts('denied', 'desktop-firefox').help).toMatch(/address/);
        expect(unavailableTexts('denied').retry).toBe(true);
        expect(unavailableTexts('insecure')).toMatchObject({ title: 'Camera not available', retry: false, help: null });
        expect(unavailableTexts('unsupported').retry).toBe(false);
        expect(unavailableTexts('nocamera').text).toBe('No camera was found on this device.');
        expect(unavailableTexts('inuse').text).toMatch(/Another app/);
        expect(unavailableTexts('loadfailed').text).toMatch(/scanner could not be loaded/);
        expect(unavailableTexts('whatever').text).toBe('The camera could not be started.');
    });

    it('asks for the back camera, or the remembered one', () => {
        expect(cameraConstraints()).toEqual({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } });
        expect(cameraConstraints('cam-2').video).toEqual({ deviceId: { exact: 'cam-2' }, width: { ideal: 1280 }, height: { ideal: 720 } });
    });
});

describe('camera features', () => {
    it('offers torch, zoom (1×/2×) and continuous focus only when the track has them', () => {
        expect(trackFeatures({ getCapabilities: () => ({ torch: true, zoom: { min: 1, max: 8 }, focusMode: ['manual', 'continuous'] }) }))
            .toEqual({ torch: true, zoom: [1, 2], focus: true });
        expect(trackFeatures({ getCapabilities: () => ({ zoom: { min: 1, max: 1.2 } }) })).toEqual({ torch: false, zoom: null, focus: false });
        expect(trackFeatures({ getCapabilities: () => ({ torch: [false, true] }) }).torch).toBe(true);
        // Firefox and Safari: no getCapabilities.
        expect(trackFeatures({})).toEqual({ torch: false, zoom: null, focus: false });
        expect(trackFeatures({ getCapabilities() { throw new Error('x'); } })).toEqual({ torch: false, zoom: null, focus: false });
    });

    it('switches to the next camera and wraps', () => {
        const cameras = [{ deviceId: 'a' }, { deviceId: 'b' }, { deviceId: 'c' }];
        expect(nextCamera(cameras, 'a')).toBe('b');
        expect(nextCamera(cameras, 'c')).toBe('a');
        expect(nextCamera(cameras, 'unknown')).toBe('a');
        expect(nextCamera([], 'a')).toBeNull();
    });

    it('stops every track of a stream', () => {
        const tracks = [{ stop: vi.fn() }, { stop: vi.fn() }];
        stopStream({ getTracks: () => tracks });
        expect(tracks.every((track) => track.stop.mock.calls.length === 1)).toBe(true);
        expect(() => stopStream(null)).not.toThrow();
    });
});

describe('decoded region', () => {
    it('is the aiming frame of the visible (object-fit: cover) part of the video', () => {
        // 1280×720 video in a 4:3 box: the sides are cut, 960×720 visible; the frame is 80 % × 55 % of that.
        expect(visibleCrop({ videoWidth: 1280, videoHeight: 720, boxWidth: 400, boxHeight: 300 })).toEqual({ x: 256, y: 162, width: 768, height: 396 });
        // Without a laid out box the whole video counts.
        expect(visibleCrop({ videoWidth: 1000, videoHeight: 1000, boxWidth: 0, boxHeight: 0, frame: { width: 0.5, height: 0.5 } })).toEqual({ x: 250, y: 250, width: 500, height: 500 });
        expect(visibleCrop({ videoWidth: 0, videoHeight: 0, boxWidth: 1, boxHeight: 1 })).toBeNull();
    });

    it('is decoded at 960 px width at most', () => {
        expect(decodeSize({ width: 1920, height: 600 })).toEqual({ width: 960, height: 300 });
        expect(decodeSize({ width: 500, height: 200 })).toEqual({ width: 500, height: 200 });
    });
});

describe('rate limit and hits', () => {
    it('allows one detection in flight and at most one per interval, and measures them', () => {
        const gate = createRateGate(100);
        expect(SCAN_INTERVAL).toBe(100);
        expect(gate.ready(0)).toBe(true);
        gate.start(0);
        expect(gate.ready(150)).toBe(false); // still busy
        gate.finish(40);
        expect(gate.ready(80)).toBe(false); // too early
        expect(gate.ready(100)).toBe(true);
        gate.start(100);
        gate.finish(160);
        expect(gate.stats(1000)).toEqual({ detections: 2, averageMs: 50, maxMs: 60, perSecond: 2 });
        gate.finish(2000); // not busy: ignored
        expect(gate.stats(1000).detections).toBe(2);
    });

    it('confirms 1D codes by two equal reads in a row, QR codes at once', () => {
        const filter = createHitFilter();
        expect(filter.push(ean(), 0)).toBeNull();
        expect(filter.push(ean(), 100)).toMatchObject({ code: '04006381333931' });
        expect(filter.push(qr(), 200)).toMatchObject({ code: 'hello' });
        // A different 1D code in between restarts the streak.
        filter.reset();
        filter.push(ean(), 0);
        filter.push(ean('00000096385074'), 100);
        expect(filter.push(ean(), 200)).toBeNull();
        expect(filter.push(ean(), 300)).not.toBeNull();
        // An empty frame breaks the streak too.
        filter.reset();
        filter.push(ean(), 0);
        filter.push(null, 50);
        expect(filter.push(ean(), 100)).toBeNull();
    });

    it('ignores the same code for the repeat delay (continuous mode), a new code at once', () => {
        const filter = createHitFilter({ confirm: 1 });
        expect(filter.push(qr('a'), 0)).not.toBeNull();
        expect(filter.push(qr('a'), 500)).toBeNull();
        expect(filter.push(qr('b'), 600)).not.toBeNull();
        expect(filter.push(qr('a'), 700)).not.toBeNull();
        // Held in front of the camera, the delay keeps running from the last read.
        expect(filter.push(qr('a'), 700 + REPEAT_DELAY - 1)).toBeNull();
        expect(filter.push(qr('a'), 700 + (REPEAT_DELAY - 1) * 2 + 1)).not.toBeNull();
    });

    it('holds the last hit after a dialog on top: the same code stays ignored for the repeat delay from then on', () => {
        const filter = createHitFilter({ confirm: 1 });
        expect(filter.push(qr('a'), 0)).not.toBeNull();
        filter.hold(10000);
        expect(filter.push(qr('a'), 10000 + REPEAT_DELAY - 1)).toBeNull();
        expect(filter.push(qr('b'), 10001)).not.toBeNull();
        const fresh = createHitFilter({ confirm: 1 });
        fresh.hold(5);
        expect(fresh.push(qr('a'), 6)).not.toBeNull();
    });
});

describe('manual entry', () => {
    it('validates the check digit once a GTIN length is reached', () => {
        expect(manualCodeState('')).toBe('empty');
        expect(manualCodeState('400638')).toBe('incomplete');
        expect(manualCodeState('4006381333931')).toBe('ok');
        expect(manualCodeState('4006 3813 3393-1')).toBe('ok');
        expect(manualCodeState('4006381333932')).toBe('check');
        expect(manualCodeState('961234567890123')).toBe('invalid');
        expect(manualCodeState('Hofladen 7')).toBe('ok');
        expect(manualCodeState('x'.repeat(256))).toBe('invalid');
        expect(manualValue(' 4006 3813-33931 ')).toBe('4006381333931');
        expect(manualValue(' Hof-laden ')).toBe('Hof-laden');
    });
});

describe('scan dialog component', () => {
    let listeners;
    let tracks;
    let media;
    let detector;

    // Minimal browser: the dialog element, the video, document/window listeners, timers.
    function setup({ getUserMedia, secure = true, loader } = {}) {
        listeners = { document: {}, window: {} };
        const on = (target) => (type, fn) => { (listeners[target][type] ??= []).push(fn); };
        const off = (target) => (type, fn) => { listeners[target][type] = (listeners[target][type] ?? []).filter((f) => f !== fn); };
        vi.stubGlobal('document', {
            visibilityState: 'visible',
            addEventListener: on('document'), removeEventListener: off('document'),
            querySelectorAll: () => [],
            createElement: () => ({ getContext: () => ({ drawImage() {} }), width: 0, height: 0 }),
        });
        vi.stubGlobal('window', { isSecureContext: secure, addEventListener: on('window'), removeEventListener: off('window') });
        vi.stubGlobal('history', { state: null });
        vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/131', vibrate: vi.fn(() => true), maxTouchPoints: 5 });
        vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} });
        vi.stubGlobal('performance', { now: () => Date.now() });
        vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
        vi.stubGlobal('cancelAnimationFrame', vi.fn());
        tracks = [];
        const newStream = () => {
            const track = {
                readyState: 'live', stop: vi.fn(function stop() { this.readyState = 'ended'; }),
                getCapabilities: () => ({}), getSettings: () => ({ deviceId: 'cam-1' }), applyConstraints: vi.fn(async () => {}),
            };
            tracks.push(track);

            return { getTracks: () => [track], getVideoTracks: () => [track] };
        };
        media = {
            getUserMedia: vi.fn(getUserMedia ?? (async () => newStream())),
            enumerateDevices: vi.fn(async () => [{ kind: 'videoinput', deviceId: 'cam-1' }]),
            newStream,
        };
        detector = { detect: vi.fn(async () => []) };
        const dialog = scanDialog({ detectorLoader: loader ?? (async () => ({ kind: 'ponyfill', formats: [], detector })), media: () => media });
        const root = { open: false, showModal: vi.fn(() => { root.open = true; }), close: vi.fn(() => { root.open = false; dialog.closed(); }) };
        const video = {
            srcObject: null, readyState: 4, videoWidth: 1280, videoHeight: 720,
            play: vi.fn(async () => {}), pause: vi.fn(), getBoundingClientRect: () => ({ width: 400, height: 300 }),
        };
        Object.assign(dialog, { $root: root, $refs: { video }, $store: { prefs: { scan_sound: false } } });
        dialog.init();

        return dialog;
    }

    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it('starts scanning and stops every track when it closes', async () => {
        const dialog = setup();
        dialog.open({ title: 'Code', onResult: vi.fn() });
        expect(dialog.$root.showModal).toHaveBeenCalled();
        expect(dialog.state).toBe('loading');
        await settle();
        expect(dialog.state).toBe('scanning');
        expect(dialog.$refs.video.srcObject).not.toBeNull();
        expect(dialog.canSwitch).toBe(false);
        expect(dialog.torch).toBe(false);
        dialog.close();
        expect(dialog.state).toBe('closed');
        expect(tracks[0].stop).toHaveBeenCalled();
        expect(dialog.$refs.video.srcObject).toBeNull();
    });

    it('shows why the camera is not available', async () => {
        const denied = setup({ getUserMedia: async () => { throw Object.assign(new Error('no'), { name: 'NotAllowedError' }); } });
        denied.open();
        await settle();
        expect(denied.state).toBe('unavailable');
        expect(denied.reason).toBe('denied');
        expect(denied.unavailable.help).toMatch(/^Android/);

        const insecure = setup({ secure: false });
        insecure.open();
        expect(insecure.state).toBe('unavailable');
        expect(insecure.reason).toBe('insecure');
        expect(media.getUserMedia).not.toHaveBeenCalled();

        const broken = setup({ loader: async () => { throw new Error('wasm'); } });
        broken.open();
        await settle();
        expect(broken.reason).toBe('loadfailed');
        expect(tracks[0].stop).toHaveBeenCalled();
    });

    it('stops a camera that answers after the dialog was closed (no leak between opens)', async () => {
        let answer;
        const dialog = setup({ getUserMedia: () => new Promise((resolve) => { answer = resolve; }) });
        dialog.open();
        dialog.close();
        answer(media.newStream());
        await settle();
        expect(tracks[0].stop).toHaveBeenCalled();
        expect(dialog.state).toBe('closed');
        expect(dialog.$refs.video.srcObject).toBeNull();
    });

    it('releases the camera when the page is hidden and starts it again when it is back', async () => {
        const dialog = setup();
        dialog.open();
        await settle();
        document.visibilityState = 'hidden';
        listeners.document.visibilitychange.forEach((fn) => fn());
        expect(dialog.state).toBe('paused');
        expect(tracks[0].stop).toHaveBeenCalled();
        document.visibilityState = 'visible';
        listeners.document.visibilitychange.forEach((fn) => fn());
        await settle();
        expect(dialog.state).toBe('scanning');
        expect(tracks).toHaveLength(2);
        listeners.window.pagehide.forEach((fn) => fn());
        expect(tracks[1].stop).toHaveBeenCalled();
        dialog.destroy();
        expect(listeners.document.visibilitychange).toHaveLength(0);
    });

    it('single shot: a confirmed hit is shown, then the dialog closes and hands the code over', async () => {
        const dialog = setup();
        const onResult = vi.fn();
        dialog.open({ onResult });
        await settle();
        detector.detect.mockResolvedValue([{ rawValue: '4006381333931', format: 'ean_13' }]);
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        // The loop runs on requestAnimationFrame here (no requestVideoFrameCallback): drive it by hand.
        const [tick] = requestAnimationFrame.mock.calls.at(-1);
        await tick();
        vi.advanceTimersByTime(SCAN_INTERVAL);
        const [tick2] = requestAnimationFrame.mock.calls.at(-1);
        await tick2();
        expect(dialog.state).toBe('found');
        expect(dialog.result).toMatchObject({ display: '4006381333931', label: 'EAN-13' });
        // The frame stays (paused video) until the dialog closes.
        expect(dialog.$refs.video.pause).toHaveBeenCalled();
        expect(tracks[0].stop).not.toHaveBeenCalled();
        expect(navigator.vibrate).toHaveBeenCalledWith(50);
        expect(onResult).not.toHaveBeenCalled();
        vi.advanceTimersByTime(FOUND_DELAY);
        expect(dialog.$root.close).toHaveBeenCalled();
        expect(tracks[0].stop).toHaveBeenCalled();
        expect(onResult).toHaveBeenCalledWith(expect.objectContaining({ code: '04006381333931', kind: 'gtin' }));
        expect(dialog.stats.detections).toBe(2);
    });

    it('continuous: every new code is handed over and the dialog stays open', async () => {
        const dialog = setup();
        const onResult = vi.fn();
        dialog.open({ continuous: true, onResult });
        await settle();
        detector.detect.mockResolvedValue([{ rawValue: 'Kühlschrank', format: 'qr_code' }]);
        const [tick] = requestAnimationFrame.mock.calls.at(-1);
        await tick();
        expect(onResult).toHaveBeenCalledTimes(1);
        expect(dialog.state).toBe('scanning');
        expect(dialog.results).toHaveLength(1);
        dialog.close();
    });

    it('manual entry: refuses a wrong check digit, takes a valid code', async () => {
        const dialog = setup();
        const onResult = vi.fn();
        dialog.open({ onResult });
        await settle();
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        dialog.submitManual('4006381333932');
        expect(dialog.manualError).toBe('check');
        dialog.submitManual('4006 3813 33931');
        expect(dialog.state).toBe('found');
        vi.advanceTimersByTime(FOUND_DELAY);
        expect(onResult).toHaveBeenCalledWith(expect.objectContaining({ code: '04006381333931', format: null, label: 'EAN-13' }));
    });

    it('a new open after a hit starts clean', async () => {
        const dialog = setup();
        dialog.open({ onResult: vi.fn() });
        await settle();
        dialog.submitManual('96385074');
        dialog.open({ onResult: vi.fn() });
        expect(dialog.result).toBeNull();
        expect(dialog.manual).toBe('');
        await settle();
        expect(dialog.state).toBe('scanning');
        expect(tracks.filter((track) => track.readyState === 'live')).toHaveLength(1);
    });

    it('session: kept while open, dropped on close (onClose runs); a dialog on top pauses and resumes the detection', async () => {
        const dialog = setup();
        const onClose = vi.fn();
        const session = { mode: 'stock', rows: [] };
        expect(scannerOpen()).toBe(false);
        dialog.open({ continuous: true, onResult: vi.fn(), session, onClose });
        await settle();
        expect(dialog.session).toBe(session);
        expect(scannerOpen()).toBe(true);
        pauseScanner();
        expect(dialog.state).toBe('paused');
        expect(dialog.pausedBy).toBe('caller');
        expect(tracks[0].readyState).toBe('live');
        resumeScanner();
        expect(dialog.state).toBe('scanning');
        // The page hidden is not undone by resumeScanner (only the visibility brings it back).
        dialog.pause({ release: true });
        resumeScanner();
        expect(dialog.state).toBe('paused');
        dialog.close();
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(dialog.session).toBeNull();
        expect(scannerOpen()).toBe(false);
        pauseScanner();
        expect(dialog.state).toBe('closed');
    });

    it('a page hidden while a dialog on top paused the scanner stops every track; resuming starts the camera again', async () => {
        const dialog = setup();
        dialog.open({ continuous: true, onResult: vi.fn(), session: { rows: [] } });
        await settle();
        pauseScanner();
        expect(dialog.pausedBy).toBe('caller');
        document.visibilityState = 'hidden';
        listeners.document.visibilitychange.forEach((fn) => fn());
        listeners.window.pagehide.forEach((fn) => fn());
        expect(tracks.every((track) => track.stop.mock.calls.length > 0)).toBe(true);
        expect(dialog.$refs.video.srcObject).toBeNull();
        // Still paused by the dialog on top: visible again does not start it, its close does.
        expect(dialog.pausedBy).toBe('caller');
        document.visibilityState = 'visible';
        listeners.document.visibilitychange.forEach((fn) => fn());
        await settle();
        expect(dialog.state).toBe('paused');
        expect(tracks).toHaveLength(1);
        resumeScanner();
        await settle();
        expect(dialog.state).toBe('scanning');
        expect(tracks).toHaveLength(2);
        expect(dialog.$refs.video.srcObject).not.toBeNull();
        dialog.close();
    });

    it('a dialog on top while the scanner is still loading: resuming starts a camera shown in the preview (no black preview)', async () => {
        let loaded;
        const ready = new Promise((resolve) => { loaded = resolve; });
        const dialog = setup({ loader: () => ready });
        dialog.open({ continuous: true, onResult: vi.fn(), session: { rows: [] } });
        await settle();
        // The camera answered, the detector (wasm) is still loading.
        expect(dialog.state).toBe('loading');
        expect(tracks).toHaveLength(1);
        pauseScanner();
        loaded({ kind: 'ponyfill', formats: [], detector });
        await settle();
        expect(dialog.$refs.video.srcObject).toBeNull();
        resumeScanner();
        await settle();
        expect(dialog.state).toBe('scanning');
        expect(tracks[0].stop).toHaveBeenCalled();
        expect(tracks).toHaveLength(2);
        expect(dialog.$refs.video.srcObject).not.toBeNull();
        expect(dialog.$refs.video.srcObject.getTracks()[0]).toBe(tracks[1]);
        dialog.close();
    });

    it('«Kamera aus» (Inventur): opens without the camera, typed/wedge codes still count, the toggle starts and stops it', async () => {
        const dialog = setup();
        const onResult = vi.fn();
        const camera = { on: false, set: vi.fn(function set(on) { this.on = on; }) };
        dialog.open({ continuous: true, onResult, session: { rows: [], camera } });
        await settle();
        expect(dialog.state).toBe('off');
        expect(media.getUserMedia).not.toHaveBeenCalled();
        expect(scannerOpen()).toBe(true);
        dialog.submitManual('4006381333931');
        expect(onResult).toHaveBeenCalledWith(expect.objectContaining({ code: '04006381333931' }));
        // A dialog on top does not start the camera.
        pauseScanner();
        resumeScanner();
        expect(dialog.state).toBe('off');
        dialog.toggleCamera();
        expect(camera.set).toHaveBeenLastCalledWith(true);
        await settle();
        expect(dialog.state).toBe('scanning');
        dialog.toggleCamera();
        expect(camera.set).toHaveBeenLastCalledWith(false);
        expect(dialog.state).toBe('off');
        expect(tracks[0].stop).toHaveBeenCalled();
        dialog.close();
        expect(dialog.state).toBe('closed');
    });
});
