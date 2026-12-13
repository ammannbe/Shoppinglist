import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
    checkDigit, codeReadings, displayCode, expandUpcE, formatLabel, isGtin14, isInStore, isInStoreCode, isValid, normalizeCode, searchDigits,
} from '../../resources/js/barcodes.js';

// Shared with tests/Feature/GtinTest.php (App\Support\Gtin).
const fixtures = JSON.parse(readFileSync(new URL('../Fixtures/barcodes.json', import.meta.url), 'utf8'));
const input = (fixture) => (fixture.repeat ? fixture.input.repeat(fixture.repeat) + (fixture.suffix ?? '') : fixture.input);

describe('GTIN helpers (shared fixtures)', () => {
    it('compute check digits', () => {
        for (const { body, digit } of fixtures.check_digits) {
            expect(checkDigit(body), body).toBe(digit);
            expect(isValid(`${body}${digit}`)).toBe(true);
            expect(isValid(`${body}${(digit + 1) % 10}`)).toBe(false);
        }
    });

    it.each(fixtures.valid.map((fixture, index) => [index, fixture]))('normalise valid code %i', (index, fixture) => {
        const code = normalizeCode(input(fixture), fixture.format);
        expect(code).toEqual({
            kind: fixture.kind, code: fixture.code, format: fixture.stored_format ?? fixture.format,
            ...(fixture.alt_codes ? { altCodes: fixture.alt_codes } : {}), ...(fixture.ambiguous ? { ambiguous: true } : {}),
        });
        expect(fixture.kind === 'gtin' ? displayCode(code.code, code.format) : code.code).toBe(fixture.display);
        expect(isInStoreCode(code)).toBe(fixture.in_store);
        if (!fixture.ambiguous) expect(isInStore(code.code)).toBe(fixture.in_store);
        expect(codeReadings(code)).toEqual([fixture.code, ...(fixture.alt_codes ?? [])]);
        expect(isGtin14(code.code)).toBe(fixture.kind === 'gtin');
    });

    it.each(fixtures.invalid.map((fixture, index) => [index, fixture]))('refuse invalid code %i', (index, fixture) => {
        expect(normalizeCode(input(fixture), fixture.format)).toBe(null);
    });

    it('expand UPC-E', () => {
        expect(expandUpcE('04252614')).toBe('042100005264');
        expect(expandUpcE('24252614')).toBe(null);
        expect(expandUpcE('0425261')).toBe(null);
    });
});

describe('labels and search', () => {
    it('name the format, typed GTINs by their length', () => {
        expect(formatLabel('07610200000002', 'ean_13')).toBe('EAN-13');
        expect(formatLabel('07610200000002')).toBe('EAN-13');
        expect(formatLabel('00000096385074')).toBe('EAN-8');
        expect(formatLabel('10012345678902')).toBe('GTIN-14');
        expect(formatLabel('ABC', 'qr_code')).toBe('QR');
        expect(formatLabel('ABC')).toBe(null);
    });

    it('take at least four digits of a search as a code', () => {
        expect(searchDigits('7610 200-0')).toBe('76102000');
        expect(searchDigits('761')).toBe(null);
        expect(searchDigits('Milch')).toBe(null);
    });
});
