// GS1 product codes (EAN-13, EAN-8, UPC-A, UPC-E, GTIN-14) and other scanned codes: check digits,
// normalisation (GTINs as 14 digits, left padded with zeros), display form and in-store codes.
// Mirror of app/Support/Gtin.php; both are tested with tests/Fixtures/barcodes.json.

export const KINDS = ['gtin', 'other'];

// Detector formats that carry a GTIN directly (null: typed or a keyboard scanner).
const GTIN_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'itf', 'itf_14'];

export const OTHER_MAX = 255;

const FORMAT_LABELS = {
    ean_13: 'EAN-13', ean_8: 'EAN-8', upc_a: 'UPC-A', upc_e: 'UPC-E', itf: 'ITF', itf_14: 'ITF-14',
    code_128: 'Code 128', code_39: 'Code 39', qr_code: 'QR', data_matrix: 'Data Matrix',
};

/** GS1 mod 10 check digit of the digits without it (weights 3 and 1 from the right). */
export function checkDigit(body) {
    let sum = 0;
    const digits = String(body).split('').reverse();
    digits.forEach((digit, index) => { sum += Number(digit) * (index % 2 === 0 ? 3 : 1); });

    return (10 - (sum % 10)) % 10;
}

/** 8, 12, 13 or 14 digits with a correct check digit. */
export function isValid(digits) {
    const value = String(digits ?? '');

    return /^(\d{8}|\d{12,14})$/.test(value) && checkDigit(value.slice(0, -1)) === Number(value.slice(-1));
}

/** A normalised GTIN as stored: 14 digits with a correct check digit. */
export function isGtin14(code) {
    return String(code ?? '').length === 14 && isValid(code);
}

/** UPC-E (number system 0 or 1, six digits, check digit) expanded to UPC-A, null when invalid. */
export function expandUpcE(upcE) {
    if (!/^[01]\d{7}$/.test(upcE ?? '')) return null;
    const system = upcE[0];
    const d = upcE.slice(1, 7);
    const check = upcE[7];
    const last = Number(d[5]);
    let body;
    if (last <= 2) body = `${d[0]}${d[1]}${d[5]}0000${d[2]}${d[3]}${d[4]}`;
    else if (last === 3) body = `${d[0]}${d[1]}${d[2]}00000${d[3]}${d[4]}`;
    else if (last === 4) body = `${d[0]}${d[1]}${d[2]}${d[3]}00000${d[4]}`;
    else body = `${d.slice(0, 5)}0000${d[5]}`;
    const upcA = `${system}${body}${check}`;

    return isValid(upcA) ? upcA : null;
}

/**
 * Normalised code of a scanned or typed value: { kind: 'gtin'|'other', code, format }, null when it cannot be
 * stored (a GTIN with a wrong check digit, empty, too long). GTINs (8, 12, 13 or 14 digits, also from a GS1
 * Digital Link `/01/<gtin>` or `(01)<gtin>`) become 14 digits; UPC-E is expanded to UPC-A first. Everything
 * else is an opaque «other» code (trimmed text). An 8-digit code valid both as EAN-8 and as UPC-E also gets the
 * other reading in `altCodes` (typed: `ambiguous`, stored as EAN-8; camera UPC-E: stored as UPC-A).
 */
export function normalizeCode(raw, format = null) {
    // eslint-disable-next-line no-control-regex
    const value = String(raw ?? '').replace(/[\x00-\x1F\x7F]+/g, '').trim();
    format = format ? String(format).toLowerCase() : null;
    if (!value) return null;

    const link = value.match(/^https?:\/\/\S+?\/01\/(\d{8,14})(?:[/?#]|$)/i) ?? value.match(/^\(01\)(\d{14})/);
    if (link) {
        if (isValid(link[1])) return { kind: 'gtin', code: link[1].padStart(14, '0'), format };
    } else if (/^\d+$/.test(value) && (format === null || GTIN_FORMATS.includes(format))) {
        const { length } = value;
        if (length === 8 && (format === 'upc_e' || (format === null && !isValid(value) && expandUpcE(value) !== null))) {
            const upcA = expandUpcE(value);
            if (upcA === null) return null;
            // Read as UPC-E by the camera, but also a valid EAN-8: the same pack typed earlier may be stored as EAN-8.
            return isValid(value)
                ? { kind: 'gtin', code: `00${upcA}`, format: 'upc_e', altCodes: [value.padStart(14, '0')] }
                : { kind: 'gtin', code: `00${upcA}`, format: 'upc_e' };
        }
        if (length === 8 && format === null && isValid(value) && expandUpcE(value) !== null) {
            // Typed or keyboard-wedge: valid as EAN-8 and as UPC-E (~10 % of UPC-E codes). Stored as EAN-8 (as before),
            // looked up under both readings, never taken for an in-store code (`isInStoreCode`).
            return { kind: 'gtin', code: value.padStart(14, '0'), format, altCodes: [`00${expandUpcE(value)}`], ambiguous: true };
        }
        if ([8, 12, 13, 14].includes(length)) {
            return isValid(value) ? { kind: 'gtin', code: value.padStart(14, '0'), format } : null;
        }
    }

    if ([...value].length > OTHER_MAX) return null;

    return { kind: 'other', code: value, format };
}

/** Shortest usual form of a stored GTIN: EAN-8, UPC-A (as read), EAN-13 or GTIN-14; other codes as they are. */
export function displayCode(code, format = null) {
    code = String(code ?? '');
    if (!/^\d{14}$/.test(code)) return code;
    if (format === 'ean_8' || (format === null && code.startsWith('000000'))) return code.slice(6);
    if (['upc_a', 'upc_e'].includes(format) && code.startsWith('00')) return code.slice(2);
    if (code.startsWith('0')) return code.slice(1);

    return code;
}

/**
 * Restricted circulation numbers (GS1): assigned by the retailer, only unique within it (weighed goods,
 * in-store labels): GTIN-13 with prefix 02, 04 or 20–29 and GTIN-8 starting with 0 or 2.
 */
export function isInStore(code) {
    if (!isGtin14(code)) return false;
    if (code.startsWith('000000')) return ['0', '2'].includes(code[6]);

    return code[0] === '0' && (code[1] === '2' || code.startsWith('002') || code.startsWith('004'));
}

/**
 * Whether a normalised code (normalizeCode) is an in-store code: an 8-digit code that is also a valid UPC-E
 * (`ambiguous`, typed without the format) is never one, the UPC-E reading names a product of a manufacturer.
 */
export function isInStoreCode(normalized) {
    return normalized?.kind === 'gtin' && !normalized.ambiguous && isInStore(normalized.code);
}

/** Every reading of a normalised code to look up: the code (the camera's format first), then `altCodes`. */
export function codeReadings(normalized) {
    if (!normalized?.code) return [];

    return [normalized.code, ...(normalized.altCodes ?? []).filter((code) => code !== normalized.code)];
}

/** Label of a code's format for the product dialog: «EAN-13», «QR», … (a typed GTIN by its length). */
export function formatLabel(code, format = null) {
    if (format && FORMAT_LABELS[format]) return FORMAT_LABELS[format];
    if (!isGtin14(code)) return null;
    const shown = displayCode(code);

    return { 8: 'EAN-8', 13: 'EAN-13', 14: 'GTIN-14' }[shown.length] ?? null;
}

/** Comparable digits of a search («7610 200», «761-0200»): only the digits, null without at least 4. */
export function searchDigits(query) {
    const digits = String(query ?? '').replace(/[\s-]/g, '');

    return /^\d{4,}$/.test(digits) ? digits : null;
}
