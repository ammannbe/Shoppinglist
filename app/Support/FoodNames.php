<?php

namespace App\Support;

/**
 * Matching of product names (offers, pantry) with recipe ingredients without the AI, like the
 * season matching (Seasons::among): a word of the product equals the ingredient's main word
 * (its last word), or one ends with the other or is the other with a short ending ("Rindshackfleisch" →
 * "Hackfleisch", "Cherrytomaten" → "Tomaten", "Zwiebeln" → "Zwiebel", "Rüebli 1 kg" → "Rüebli"; not
 * "Butternusskürbis" → "Butter").
 */
class FoodNames
{
    /** Shorter words only match exactly ("Ei" is not in "Brei"). */
    private const MIN_PART = 4;

    /** Longest ending of a word starting with another one (plural, inflection: -n, -en, -e, -s, -er). */
    private const MAX_ENDING = 2;

    /**
     * The products used by the ingredients, in the order of the products.
     *
     * @param  list<string>  $ingredients
     * @param  list<string>  $products
     * @return list<string>
     */
    public static function used(array $ingredients, array $products): array
    {
        $heads = array_values(array_filter(array_map(self::head(...), $ingredients)));
        $used = [];
        foreach ($products as $product) {
            foreach ($heads as $head) {
                if (self::matches($product, $head)) {
                    $used[$product] = true;
                    break;
                }
            }
        }

        return array_keys($used);
    }

    /**
     * Index of the first product the ingredient uses (same matching as used()), null if none
     * (plan sheet: the best offer of an ingredient, whether it is in the Vorrat).
     *
     * @param  list<string>  $products
     */
    public static function firstMatch(string $ingredient, array $products): ?int
    {
        $head = self::head($ingredient);
        if ($head === null) {
            return null;
        }
        foreach (array_values($products) as $index => $product) {
            if (self::matches($product, $head)) {
                return $index;
            }
        }

        return null;
    }

    public static function matches(string $product, string $head): bool
    {
        foreach (self::words($product) as $word) {
            if ($word === $head) {
                return true;
            }
            if (mb_strlen($head) >= self::MIN_PART && (str_ends_with($word, $head) || self::inflected($word, $head))) {
                return true;
            }
            if (mb_strlen($word) >= self::MIN_PART && (str_ends_with($head, $word) || self::inflected($head, $word))) {
                return true;
            }
        }

        return false;
    }

    /**
     * `$word` is `$stem` with an ending ("Zwiebeln" → "Zwiebel", "Tomaten" → "Tomate"), not another
     * word starting with it ("Butternusskürbis" is no "Butter").
     */
    private static function inflected(string $word, string $stem): bool
    {
        return str_starts_with($word, $stem) && mb_strlen($word) - mb_strlen($stem) <= self::MAX_ENDING;
    }

    /** Main word of an ingredient: the last word ("Rote Linsen" → "linsen"), without notes in brackets. */
    private static function head(string $ingredient): ?string
    {
        $words = self::words(preg_replace('/\(.*?\)|,.*$/u', '', $ingredient));

        return $words === [] ? null : end($words);
    }

    /**
     * @return list<string>
     */
    private static function words(string $name): array
    {
        return array_values(array_filter(
            preg_split('/[^\p{L}]+/u', mb_strtolower($name)) ?: [],
            fn (string $word) => mb_strlen($word) >= 2,
        ));
    }
}
