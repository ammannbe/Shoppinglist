// Barcode detector for the camera scanner (docs/barcode-scanning-plan.md, section 2.3): the browser's own
// `BarcodeDetector` (Shape Detection API: Chrome on Android, macOS and ChromeOS) when it reads the retail formats,
// otherwise the `barcode-detector` ponyfill (ZXing-C++ as WebAssembly, same API). The ponyfill is a lazy chunk and its
// wasm comes from our own build (`?url`, precached by the service worker): never the package's jsDelivr default
// (offline, privacy, no CDN). Results go through the GTIN helpers (barcodes.js): check digit, 14 digit form,
// GS1 Digital Link QR codes → GTIN, anything else an «other» code.

import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';
import { displayCode, formatLabel, normalizeCode } from '../barcodes.js';

/** Formats asked from the detector (fewer formats = faster and fewer false reads; plan 1.4). */
export const SCAN_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'qr_code', 'data_matrix'];

/** A native detector is only used when it reads these (Android without Play services reports none). */
export const NATIVE_REQUIRED = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'qr_code'];

/** 1D formats: a hit needs the same value twice in a row (scan-dialog.js), 2D codes carry their own checks. */
export const LINEAR_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'];

export { wasmUrl as ZXING_WASM_URL };

/** The formats of `wanted` a detector supports, in the order of `wanted`. */
export function usableFormats(supported, wanted = SCAN_FORMATS) {
    const set = new Set(supported ?? []);

    return wanted.filter((format) => set.has(format));
}

/** Whether the native detector can be used: it exists and reads all `NATIVE_REQUIRED` formats. */
export async function nativeFormats(Native) {
    if (typeof Native !== 'function' || typeof Native.getSupportedFormats !== 'function') return null;
    try {
        const supported = await Native.getSupportedFormats();

        return NATIVE_REQUIRED.every((format) => supported.includes(format)) ? usableFormats(supported) : null;
    } catch {
        return null;
    }
}

/**
 * Loads the ponyfill (lazy chunk) and its wasm from our build. `prepareZXingModule` must run with our
 * `locateFile` before the first `new BarcodeDetector()`: the constructor starts loading the module, by default from
 * jsDelivr. Resolves when the wasm is compiled (the dialog shows «Scanner wird geladen …» meanwhile).
 */
export async function loadPonyfill({ importer = () => import('barcode-detector/ponyfill'), url = wasmUrl } = {}) {
    const ponyfill = await importer();
    await ponyfill.prepareZXingModule({
        overrides: { locateFile: (path, prefix) => (path.endsWith('.wasm') ? url : prefix + path) },
        fireImmediately: true,
    });

    return ponyfill.BarcodeDetector;
}

/**
 * The detector to use: { kind: 'native'|'ponyfill', formats, detector }. `Native` is the global
 * `BarcodeDetector` (absent in most browsers), `load` the ponyfill loader (injected in tests).
 */
export async function chooseDetector({ Native = globalThis.BarcodeDetector, load = loadPonyfill, formats = SCAN_FORMATS } = {}) {
    const native = await nativeFormats(Native);
    if (native) {
        const usable = usableFormats(native, formats);

        return { kind: 'native', formats: usable, detector: new Native({ formats: usable }) };
    }
    const Ponyfill = await load();

    return { kind: 'ponyfill', formats: [...formats], detector: new Ponyfill({ formats: [...formats] }) };
}

let shared = null;

/** One detector per page (the compiled wasm stays for the session); a failed load is retried on the next open. */
export function getDetector(options) {
    shared ??= chooseDetector(options).catch((error) => {
        shared = null;
        throw error;
    });

    return shared;
}

/** Tests: forget the shared detector. */
export function resetDetector() {
    shared = null;
}

/**
 * A detected barcode as the app uses it: { raw, format, kind, code, display, label }, null when it cannot be a
 * code (a GTIN format with a wrong check digit, an empty or too long text). GTIN formats and GS1 Digital Link QR
 * codes become 14 digit GTINs (shown in their short form), everything else an «other» code (the text as read,
 * never opened as a link).
 */
export function scanResult(barcode) {
    const raw = String(barcode?.rawValue ?? '');
    const format = barcode?.format ? String(barcode.format) : null;
    const normalized = normalizeCode(raw, format);
    if (!normalized) return null;
    const gtin = normalized.kind === 'gtin';
    const display = gtin ? displayCode(normalized.code, normalized.format) : normalized.code;
    // A Digital Link in a QR code: «QR · GS1 Digital Link» tells why a link became a product code.
    const link = gtin && ['qr_code', 'data_matrix'].includes(format);
    const label = gtin && !link ? formatLabel(normalized.code, normalized.format) : formatLabel(null, format);

    return { raw, format: normalized.format ?? format, kind: normalized.kind, code: normalized.code, display, label, link };
}

/** The first usable result of a detection (detectors may return several codes in one frame). */
export function firstResult(barcodes) {
    for (const barcode of barcodes ?? []) {
        const result = scanResult(barcode);
        if (result) return result;
    }

    return null;
}
