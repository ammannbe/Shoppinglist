import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    chooseDetector, firstResult, getDetector, LINEAR_FORMATS, loadPonyfill, NATIVE_REQUIRED, nativeFormats, resetDetector,
    SCAN_FORMATS, scanResult, usableFormats, ZXING_WASM_URL,
} from '../../resources/js/scanner/detector.js';

// A BarcodeDetector stand-in (native or ponyfill): remembers its options, reports `supported`.
function fakeDetector(supported, { fail = false } = {}) {
    return class {
        static getSupportedFormats = vi.fn(async () => {
            if (fail) throw new Error('no detector');
            return supported;
        });

        constructor(options) {
            this.options = options;
        }
    };
}

describe('detector selection', () => {
    afterEach(() => resetDetector());

    it('asks for the retail formats, Code 128, QR and Data Matrix only', () => {
        expect(SCAN_FORMATS).toEqual(['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'qr_code', 'data_matrix']);
        expect(NATIVE_REQUIRED.every((format) => SCAN_FORMATS.includes(format))).toBe(true);
        expect(LINEAR_FORMATS).not.toContain('qr_code');
    });

    it('keeps the wanted formats a detector supports, in the wanted order', () => {
        expect(usableFormats(['qr_code', 'aztec', 'ean_13', 'code_128'])).toEqual(['ean_13', 'code_128', 'qr_code']);
        expect(usableFormats(undefined)).toEqual([]);
    });

    it('uses the native detector when it reads all retail formats', async () => {
        const Native = fakeDetector(['aztec', 'code_128', 'ean_13', 'ean_8', 'qr_code', 'upc_a', 'upc_e']);
        const load = vi.fn();
        const chosen = await chooseDetector({ Native, load });

        expect(chosen.kind).toBe('native');
        expect(load).not.toHaveBeenCalled();
        // Data Matrix is not offered by this native detector: it is left out rather than failing.
        expect(chosen.formats).toEqual(['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'qr_code']);
        expect(chosen.detector.options).toEqual({ formats: chosen.formats });
    });

    it('falls back to the ponyfill without a native detector, with too few formats or when it fails', async () => {
        const Ponyfill = fakeDetector(SCAN_FORMATS);
        const load = vi.fn(async () => Ponyfill);

        for (const Native of [undefined, fakeDetector([]), fakeDetector(['qr_code', 'ean_13']), fakeDetector(SCAN_FORMATS, { fail: true }), {}]) {
            const chosen = await chooseDetector({ Native, load });
            expect(chosen.kind).toBe('ponyfill');
            expect(chosen.formats).toEqual(SCAN_FORMATS);
            expect(chosen.detector).toBeInstanceOf(Ponyfill);
            expect(chosen.detector.options).toEqual({ formats: SCAN_FORMATS });
        }
        expect(load).toHaveBeenCalledTimes(5);
        expect(await nativeFormats(undefined)).toBeNull();
    });

    it('serves the ponyfill wasm from our build, set up before the first detector', async () => {
        const order = [];
        const prepareZXingModule = vi.fn(async (options) => order.push(['prepare', options]));
        const BarcodeDetector = class {
            constructor() {
                order.push(['construct']);
            }
        };
        const Loaded = await loadPonyfill({ importer: async () => ({ BarcodeDetector, prepareZXingModule }), url: '/build/assets/zxing_reader-abc.wasm' });
        new Loaded();

        expect(order.map(([step]) => step)).toEqual(['prepare', 'construct']);
        const [{ overrides, fireImmediately }] = prepareZXingModule.mock.calls[0];
        expect(fireImmediately).toBe(true);
        expect(overrides.locateFile('zxing_reader.wasm', 'https://fastly.jsdelivr.net/npm/zxing-wasm/')).toBe('/build/assets/zxing_reader-abc.wasm');
        expect(overrides.locateFile('other.data', '/x/')).toBe('/x/other.data');
    });

    it('imports the wasm of the installed zxing-wasm (never a CDN)', () => {
        expect(ZXING_WASM_URL).toMatch(/zxing_reader.*\.wasm$/);
        expect(ZXING_WASM_URL).not.toMatch(/jsdelivr|^https?:/);
    });

    it('shares one detector per page and retries a failed load', async () => {
        const load = vi.fn()
            .mockRejectedValueOnce(new Error('offline'))
            .mockResolvedValue(fakeDetector(SCAN_FORMATS));

        await expect(getDetector({ Native: undefined, load })).rejects.toThrow('offline');
        const first = await getDetector({ Native: undefined, load });
        const second = await getDetector({ Native: undefined, load });
        expect(second).toBe(first);
        expect(load).toHaveBeenCalledTimes(2);
    });
});

describe('scan results', () => {
    it('normalises GTIN formats to 14 digits and shows the short form with the format', () => {
        expect(scanResult({ rawValue: '4006381333931', format: 'ean_13' })).toEqual({
            raw: '4006381333931', format: 'ean_13', kind: 'gtin', code: '04006381333931', display: '4006381333931', label: 'EAN-13', link: false,
        });
        expect(scanResult({ rawValue: '96385074', format: 'ean_8' })).toMatchObject({ code: '00000096385074', display: '96385074', label: 'EAN-8' });
        expect(scanResult({ rawValue: '036000291452', format: 'upc_a' })).toMatchObject({ code: '00036000291452', display: '036000291452', label: 'UPC-A' });
        // UPC-E is expanded to UPC-A.
        expect(scanResult({ rawValue: '01234565', format: 'upc_e' })).toMatchObject({ kind: 'gtin', code: '00012345000065', format: 'upc_e', label: 'UPC-E' });
    });

    it('drops GTIN reads with a wrong check digit (a misread frame)', () => {
        expect(scanResult({ rawValue: '4006381333932', format: 'ean_13' })).toBeNull();
        expect(firstResult([{ rawValue: '4006381333932', format: 'ean_13' }, { rawValue: '96385074', format: 'ean_8' }])).toMatchObject({ display: '96385074' });
        expect(firstResult([])).toBeNull();
        expect(firstResult(undefined)).toBeNull();
    });

    it('reads the GTIN of a GS1 Digital Link QR code, other QR texts stay opaque', () => {
        expect(scanResult({ rawValue: 'https://id.gs1.ch/01/04006381333931/10/ABC', format: 'qr_code' })).toMatchObject({
            kind: 'gtin', code: '04006381333931', display: '4006381333931', label: 'QR', link: true,
        });
        expect(scanResult({ rawValue: 'https://example.com/kuehlschrank', format: 'qr_code' })).toMatchObject({
            kind: 'other', code: 'https://example.com/kuehlschrank', display: 'https://example.com/kuehlschrank', label: 'QR', link: false,
        });
        // Digits in a QR code or Code 128 are no GTIN (no GS1 check).
        expect(scanResult({ rawValue: '4006381333931', format: 'code_128' })).toMatchObject({ kind: 'other', label: 'Code 128' });
        expect(scanResult({ rawValue: '   ', format: 'qr_code' })).toBeNull();
        expect(scanResult({ rawValue: 'x'.repeat(256), format: 'qr_code' })).toBeNull();
    });

    it('labels typed codes by their length', () => {
        expect(scanResult({ rawValue: '7610200000002', format: null })).toMatchObject({ kind: 'gtin', label: 'EAN-13', format: null });
        expect(scanResult({ rawValue: 'Bäckerei 42', format: null })).toMatchObject({ kind: 'other', label: null });
    });
});
