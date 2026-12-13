<?php

namespace App\Support;

/**
 * GS1 product codes (EAN-13, EAN-8, UPC-A, UPC-E, GTIN-14) and other scanned codes: check digits,
 * normalisation (GTINs as 14 digits, left padded with zeros), display form and in-store codes.
 * Mirrored on the client by resources/js/barcodes.js; both are tested with tests/Fixtures/barcodes.json.
 */
final class Gtin
{
    public const KINDS = ['gtin', 'other'];

    /** Detector formats that carry a GTIN directly (null: typed or a keyboard scanner). */
    private const GTIN_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'itf', 'itf_14'];

    public const OTHER_MAX = 255;

    /**
     * GS1 mod 10 check digit of the digits without it (weights 3 and 1 from the right).
     */
    public static function checkDigit(string $body): int
    {
        $sum = 0;
        $digits = strrev($body);
        for ($i = 0, $length = strlen($digits); $i < $length; $i++) {
            $sum += (int) $digits[$i] * ($i % 2 === 0 ? 3 : 1);
        }

        return (10 - $sum % 10) % 10;
    }

    /**
     * 8, 12, 13 or 14 digits with a correct check digit.
     */
    public static function isValid(string $digits): bool
    {
        return preg_match('/^(\d{8}|\d{12,14})$/', $digits) === 1
            && self::checkDigit(substr($digits, 0, -1)) === (int) substr($digits, -1);
    }

    /**
     * A normalised GTIN as stored: 14 digits with a correct check digit.
     */
    public static function isGtin14(string $code): bool
    {
        return strlen($code) === 14 && self::isValid($code);
    }

    /**
     * UPC-E (8 digits: number system 0 or 1, six digits, check digit) expanded to UPC-A, null when invalid.
     */
    public static function expandUpcE(string $upcE): ?string
    {
        if (preg_match('/^[01]\d{7}$/', $upcE) !== 1) {
            return null;
        }
        [$system, $d, $check] = [$upcE[0], substr($upcE, 1, 6), $upcE[7]];
        $last = (int) $d[5];
        $body = match (true) {
            $last <= 2 => $d[0].$d[1].$d[5].'0000'.$d[2].$d[3].$d[4],
            $last === 3 => $d[0].$d[1].$d[2].'00000'.$d[3].$d[4],
            $last === 4 => $d[0].$d[1].$d[2].$d[3].'00000'.$d[4],
            default => substr($d, 0, 5).'0000'.$d[5],
        };
        $upcA = $system.$body.$check;

        return self::isValid($upcA) ? $upcA : null;
    }

    /**
     * Normalised code of a scanned or typed value: ['kind' => gtin|other, 'code' => …, 'format' => …],
     * null when it cannot be stored (a GTIN with a wrong check digit, empty, too long).
     *
     * GTINs (8, 12, 13 or 14 digits, also from a GS1 Digital Link `/01/<gtin>` or `(01)<gtin>`) become 14
     * digits; UPC-E is expanded to UPC-A first. Everything else is an opaque «other» code (trimmed text). An 8-digit
     * code valid both as EAN-8 and as UPC-E also gets the other reading in `alt_codes` (typed: `ambiguous`, stored
     * as EAN-8; camera UPC-E: stored as UPC-A). Mirror of resources/js/barcodes.js (`altCodes`).
     *
     * @return array{kind: string, code: string, format: string|null, alt_codes?: list<string>, ambiguous?: bool}|null
     */
    public static function normalize(?string $raw, ?string $format = null): ?array
    {
        $value = trim(preg_replace('/[\x00-\x1F\x7F]+/', '', (string) $raw) ?? '');
        $format = $format !== null && $format !== '' ? strtolower($format) : null;
        if ($value === '') {
            return null;
        }

        // GS1 Digital Link (QR codes on packages) and the element string of GS1-128 labels.
        if (preg_match('~^https?://\S+?/01/(\d{8,14})(?:[/?#]|$)~i', $value, $match) === 1
            || preg_match('/^\(01\)(\d{14})/', $value, $match) === 1) {
            if (self::isValid($match[1])) {
                return ['kind' => 'gtin', 'code' => str_pad($match[1], 14, '0', STR_PAD_LEFT), 'format' => $format];
            }
        } elseif (ctype_digit($value) && ($format === null || in_array($format, self::GTIN_FORMATS, true))) {
            $length = strlen($value);
            if ($length === 8 && ($format === 'upc_e' || ($format === null && ! self::isValid($value) && self::expandUpcE($value) !== null))) {
                $upcA = self::expandUpcE($value);
                if ($upcA === null) {
                    return null;
                }

                // Read as UPC-E by the camera, but also a valid EAN-8: the same pack typed earlier may be stored as EAN-8.
                return self::isValid($value)
                    ? ['kind' => 'gtin', 'code' => '00'.$upcA, 'format' => 'upc_e', 'alt_codes' => [str_pad($value, 14, '0', STR_PAD_LEFT)]]
                    : ['kind' => 'gtin', 'code' => '00'.$upcA, 'format' => 'upc_e'];
            }
            if ($length === 8 && $format === null && self::isValid($value) && ($upcA = self::expandUpcE($value)) !== null) {
                // Typed: valid as EAN-8 and as UPC-E. Stored as EAN-8, looked up under both readings, never in-store.
                return ['kind' => 'gtin', 'code' => str_pad($value, 14, '0', STR_PAD_LEFT), 'format' => null, 'alt_codes' => ['00'.$upcA], 'ambiguous' => true];
            }
            if (in_array($length, [8, 12, 13, 14], true)) {
                return self::isValid($value)
                    ? ['kind' => 'gtin', 'code' => str_pad($value, 14, '0', STR_PAD_LEFT), 'format' => $format]
                    : null;
            }
        }

        if (mb_strlen($value) > self::OTHER_MAX) {
            return null;
        }

        return ['kind' => 'other', 'code' => $value, 'format' => $format];
    }

    /**
     * Shortest usual form of a stored GTIN: EAN-8, UPC-A (as read), EAN-13 or GTIN-14.
     */
    public static function display(string $code, ?string $format = null): string
    {
        if (strlen($code) !== 14 || ! ctype_digit($code)) {
            return $code;
        }

        return match (true) {
            $format === 'ean_8' || ($format === null && str_starts_with($code, '000000')) => substr($code, 6),
            in_array($format, ['upc_a', 'upc_e'], true) && str_starts_with($code, '00') => substr($code, 2),
            str_starts_with($code, '0') => substr($code, 1),
            default => $code,
        };
    }

    /**
     * Restricted circulation numbers (GS1): assigned by the retailer, only unique within it (weighed goods,
     * in-store labels): GTIN-13 with prefix 02, 04 or 20–29 and GTIN-8 starting with 0 or 2.
     */
    public static function isInStore(string $code): bool
    {
        if (! self::isGtin14($code)) {
            return false;
        }
        if (str_starts_with($code, '000000')) {
            return in_array($code[6], ['0', '2'], true);
        }

        return $code[0] === '0' && ($code[1] === '2' || str_starts_with($code, '002') || str_starts_with($code, '004'));
    }

    /**
     * Whether a normalised code (normalize()) is an in-store code: an ambiguous 8-digit code (also a valid UPC-E,
     * typed without the format) never is one.
     *
     * @param  array{kind: string, code: string, ambiguous?: bool}|null  $normalized
     */
    public static function isInStoreCode(?array $normalized): bool
    {
        return $normalized !== null && $normalized['kind'] === 'gtin' && empty($normalized['ambiguous']) && self::isInStore($normalized['code']);
    }

    /**
     * Every reading of a normalised code to look up: the code (the camera's format first), then `alt_codes`.
     *
     * @param  array{code: string, alt_codes?: list<string>}  $normalized
     * @return list<string>
     */
    public static function readings(array $normalized): array
    {
        return array_values(array_unique([$normalized['code'], ...($normalized['alt_codes'] ?? [])]));
    }
}
