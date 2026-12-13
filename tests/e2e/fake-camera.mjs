// Fake camera for the e2e checks of the scanner (barcode-scan.mjs, barcode-pantry.mjs), injected with
// `context.addInitScript(fakeCamera)` (Playwright sends the function's source, so it must not use anything outside).
// Fake camera (page context): a 960×540 canvas stream (15 fps) with the barcode in the middle, mode set per step.
export function fakeCamera() {
    const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
    const G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'];
    const R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100'];
    const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];
    // EAN-13: start 101, six left digits (L/G by the first digit), centre 01010, six right digits (R), end 101.
    const modules = (code) => {
        const d = code.split('').map(Number);
        const left = d.slice(1, 7).map((digit, i) => (PARITY[d[0]][i] === 'L' ? L : G)[digit]).join('');
        const right = d.slice(7).map((digit) => R[digit]).join('');
        return `101${left}01010${right}101`;
    };
    const state = { mode: 'ean', ean: '', svg: '', delay: 0, features: false, started: 0, stopped: 0 };
    window.__fakeCamera = state;
    let image = null;
    let imageFor = '';
    const draw = (context, width, height, frame) => {
        context.fillStyle = '#fff';
        context.fillRect(0, 0, width, height);
        // A changing pixel: the canvas stream only sends new frames when the canvas changes.
        context.fillStyle = frame % 2 ? '#fefefe' : '#fdfdfd';
        context.fillRect(0, 0, 2, 2);
        if (state.mode === 'ean' && state.ean) {
            const bars = modules(state.ean);
            const unit = 4;
            const x0 = Math.round((width - bars.length * unit) / 2);
            context.fillStyle = '#000';
            [...bars].forEach((bit, i) => { if (bit === '1') context.fillRect(x0 + i * unit, height / 2 - 90, unit, 180); });
        } else if (state.mode === 'qr' && state.svg) {
            if (imageFor !== state.svg) {
                image = new Image();
                image.src = `data:image/svg+xml;base64,${btoa(state.svg)}`;
                imageFor = state.svg;
            }
            if (image.complete && image.naturalWidth) context.drawImage(image, (width - 260) / 2, (height - 260) / 2, 260, 260);
        }
    };
    const devices = navigator.mediaDevices;
    if (!devices) return;
    state.getUserMedia = async () => {
        const error = { deny: ['Permission denied', 'NotAllowedError'], none: ['Requested device not found', 'NotFoundError'], busy: ['Could not start video source', 'NotReadableError'] }[state.mode];
        if (error) throw new DOMException(...error);
        if (state.delay) await new Promise((resolve) => setTimeout(resolve, state.delay));
        const canvas = document.createElement('canvas');
        canvas.width = 960;
        canvas.height = 540;
        const context = canvas.getContext('2d');
        let frame = 0;
        draw(context, 960, 540, frame);
        const timer = setInterval(() => draw(context, 960, 540, ++frame), 66);
        const stream = canvas.captureStream(15);
        const [track] = stream.getVideoTracks();
        const stop = track.stop.bind(track);
        track.stop = () => {
            if (track.readyState !== 'ended') state.stopped++;
            clearInterval(timer);
            stop();
        };
        if (state.features) {
            track.getCapabilities = () => ({ torch: true, zoom: { min: 1, max: 5, step: 0.1 }, focusMode: ['continuous'] });
            track.applyConstraints = async () => {};
        }
        state.started++;
        return stream;
    };
    devices.getUserMedia = state.getUserMedia;
    devices.enumerateDevices = async () => (state.features
        ? [{ kind: 'videoinput', deviceId: 'back', label: 'Back' }, { kind: 'videoinput', deviceId: 'wide', label: 'Wide' }]
        : [{ kind: 'videoinput', deviceId: 'fake', label: 'Fake' }]);
}
