<?php

namespace App\Offers;

/**
 * Small parsers for the texts of the shops (prices, discounts, names).
 */
class OfferText
{
    /**
     * A Swiss price: "2.25", "46.–", "–.85", "CHF 12.89", "13.–"; null if there is none.
     */
    public static function price(mixed $value): ?float
    {
        if (is_int($value) || is_float($value)) {
            return $value > 0 ? round((float) $value, 2) : null;
        }
        if (! is_string($value) || ! preg_match('/(\d+|[–-])\.(\d{2}|[–-])/u', $value, $match)) {
            return null;
        }
        $francs = is_numeric($match[1]) ? (int) $match[1] : 0;
        $cents = is_numeric($match[2]) ? (int) $match[2] : 0;
        $price = $francs + $cents / 100;

        return $price > 0 ? round($price, 2) : null;
    }

    /**
     * A discount as the pool writes it: "29%" → "−29 %", other texts as written (max. 100 chars).
     */
    public static function discount(?string $value): ?string
    {
        $value = trim(html_entity_decode(strip_tags((string) $value)));
        if ($value === '') {
            return null;
        }
        $value = preg_replace('/^[-−–]?\s*(\d+)\s*%/u', '−$1 %', $value);

        return mb_substr($value, 0, 100);
    }

    /**
     * The discount of a reduced price, "−30 %", null without a real reduction.
     */
    public static function percentOff(?float $price, ?float $regular): ?string
    {
        if ($price === null || $regular === null || $regular <= $price) {
            return null;
        }

        return '−'.(int) round((1 - $price / $regular) * 100).' %';
    }

    /**
     * Brands in capitals ("QUALITÉ SUISSE") as names ("Qualité Suisse"), others unchanged.
     */
    public static function brand(?string $value): ?string
    {
        $value = trim((string) $value);
        if ($value === '') {
            return null;
        }

        return mb_strtoupper($value) === $value && preg_match('/\p{L}{3}/u', $value) ? mb_convert_case(mb_strtolower($value), MB_CASE_TITLE) : $value;
    }

    /**
     * Plain text: entities decoded, tags and repeated spaces removed.
     */
    public static function clean(?string $value): string
    {
        return trim(preg_replace('/\s+/u', ' ', html_entity_decode(strip_tags((string) $value), ENT_QUOTES | ENT_HTML5)));
    }
}
