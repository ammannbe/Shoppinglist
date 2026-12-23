<?php

namespace App\Recipes;

use App\Models\User;

/**
 * Servings of own recipes (recipe app). The recipe app scales linearly by its `servings`
 * (`GET /api/recipes/{id}?servings=N`: factor N ÷ recipe servings), but many recipes give wrong
 * ones (1 for a soup of 500 g, none, 100). The user confirms the real base in the planner
 * (`base_servings`: what the recipe makes, portions or batch units like "1 Blech"), the wanted
 * amount is `servings`. Factor = wanted ÷ base, so the recipe app is asked for
 * wanted × recipe servings ÷ base (no change of its API). Values it refuses (outside 0.5–100) and
 * recipes without servings are loaded unscaled and scaled here. Without a base (older clients)
 * the recipe app scales by `servings` as before.
 */
class RecipeServings
{
    /** Range of `servings` the recipe app accepts (ShowRecipeRequest). */
    private const MIN = 0.5;

    private const MAX = 100;

    /** Fields of a recipe app recipe (search summary or details) the planner keeps with a suggestion. */
    public const FIELDS = ['recipe_servings', 'serving_type', 'servings_unit', 'servings_kind', 'portions_per_batch'];

    /**
     * `servings_kind` values: `portions` (scaled by persons), `batch` (whole units: Blech, Form …) and `yield`
     * (what one batch makes: 46 Stück, 4 Gläser, 1 Liter; never scaled by persons, only as a multiple of the
     * recipe). The client (servings.js) plans batches and yields as units.
     */
    public const KINDS = ['portions', 'batch', 'yield'];

    /**
     * Servings data of a recipe app recipe for the client (only the ones the recipe app sent, so
     * older recipe apps add nothing): `recipe_servings` = what it scales by.
     *
     * @param  array<string, mixed>  $recipe  search summary or details
     * @return array<string, mixed>
     */
    public static function info(array $recipe): array
    {
        $info = [];
        if (array_key_exists('original_servings', $recipe) || array_key_exists('servings', $recipe)) {
            $servings = array_key_exists('original_servings', $recipe) ? $recipe['original_servings'] : $recipe['servings'];
            $info['recipe_servings'] = is_numeric($servings) && $servings > 0 ? $servings + 0 : null;
        }
        foreach (['serving_type', 'servings_unit'] as $field) {
            if (array_key_exists($field, $recipe)) {
                $info[$field] = is_string($recipe[$field]) && trim($recipe[$field]) !== '' ? mb_substr(trim($recipe[$field]), 0, 100) : null;
            }
        }
        $kind = $recipe['servings_kind'] ?? null;
        if (in_array($kind, self::KINDS, true)) {
            $info['servings_kind'] = $kind;
        } elseif (is_string($kind) && trim($kind) !== '') {
            // A kind of a newer recipe app: never scaled by persons (its contract: treat unknown kinds like batch).
            $info['servings_kind'] = 'batch';
        }
        if (array_key_exists('portions_per_batch', $recipe)) {
            $info['portions_per_batch'] = is_numeric($recipe['portions_per_batch']) && $recipe['portions_per_batch'] > 0 ? $recipe['portions_per_batch'] + 0 : null;
        }

        return $info;
    }

    /**
     * `servings` to ask the recipe app for (null: unscaled), wanted × recipe servings ÷ base,
     * rounded to 2 decimals; null if unknown or outside what the recipe app accepts.
     */
    public static function requestServings(float $wanted, ?float $base, ?float $recipeServings): ?float
    {
        if ($base === null || $base <= 0) {
            return $wanted;
        }
        if ($recipeServings === null || $recipeServings <= 0) {
            return null;
        }
        $servings = round($wanted * $recipeServings / $base, 2);

        return $servings >= self::MIN && $servings <= self::MAX ? $servings : null;
    }

    /**
     * Details of an own recipe with the ingredients for `wanted` (null: as saved in the recipe app;
     * `base` confirmed by the user, null: the recipe app's servings as before). The answer's `original_servings` decides how much the
     * recipe app scaled; the rest is scaled here (amounts, maximum amounts and conversions).
     *
     * @return array<string, mixed>
     *
     * @throws RecipesException
     */
    public static function load(RecipesClient $client, User $user, int $recipeId, ?float $wanted, ?float $base, ?float $recipeServings): array
    {
        if ($wanted === null || $wanted <= 0) {
            return $client->get($user, '/api/recipes/'.$recipeId)['data'] ?? [];
        }
        $request = self::requestServings($wanted, $base, $recipeServings);
        $query = $request !== null ? ['servings' => self::number($request)] : [];
        $details = $client->get($user, '/api/recipes/'.$recipeId, $query)['data'] ?? [];

        if ($base === null || $base <= 0) {
            return $details;
        }

        // What the recipe app scales by: its answer, else what the client knew.
        $actual = array_key_exists('original_servings', $details) ? $details['original_servings'] : $recipeServings;
        $actual = is_numeric($actual) && $actual > 0 ? (float) $actual : null;
        $scaled = $request !== null && $actual !== null ? $request / $actual : 1.0;
        $correction = ($wanted / $base) / $scaled;

        if (abs($correction - 1) > 0.0001) {
            $details['ingredients'] = array_map(fn ($ingredient) => is_array($ingredient) ? self::scale($ingredient, $correction) : $ingredient, $details['ingredients'] ?? []);
        }

        return $details;
    }

    /**
     * @param  array<string, mixed>  $ingredient
     * @return array<string, mixed>
     */
    private static function scale(array $ingredient, float $factor): array
    {
        foreach (['amount', 'amount_max'] as $field) {
            if (is_numeric($ingredient[$field] ?? null)) {
                $ingredient[$field] = self::number(round($ingredient[$field] * $factor, 2));
            }
        }
        if (is_array($ingredient['converted'] ?? null)) {
            $ingredient['converted'] = self::scale($ingredient['converted'], $factor);
        }

        return $ingredient;
    }

    private static function number(float $value): int|float
    {
        return floor($value) === $value ? (int) $value : $value;
    }
}
