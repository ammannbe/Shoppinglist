// Servings of own recipes (source `recipes`, the recipe app), pure helpers (tests/js/servings.test.js).
// The recipe app scales linearly by its `servings`, but many recipes give wrong ones (1 for a soup
// of 500 g, none, 100) or a batch ("Blech (18 x 27cm)" = 1). The planner shows the recipe's base
// («Rezept gerechnet für n Portionen», editable) and the wanted servings, and warns when the base
// looks wrong. Factor = wanted ÷ confirmed base; the server asks the recipe app for
// wanted × recipe servings ÷ base (App\Recipes\RecipeServings, same math as requestServings()).
// "Stück" counts as portions (scalable); only fixed batch units are batches: whole units, never
// the planner's servings.

/** Batch units (last word part, so "Springform", "Backblech", "Cakeform" match). */
const BATCH = /(blech|bleche|form|formen|gugelhopf|gugelhöpfe|laib|laibe|kuchen|zopf|zöpfe|brot|brote)$/;
/** Words ending like a batch unit that are pieces. */
const NOT_BATCH = /(pfann|eier)kuchen$|stück|stueck/;
/** The type says portions or persons explicitly: one serving may be right. */
const PORTIONS = /^(person|personen|pers|portion|portionen|port)$/;
/** Piece-like types: many of them are normal (24 Stück Guetzli). */
const PIECES = /stück|stueck|^(stk|stck|st)$|^(fläsch|flasch|säck|sack|glä|glas|dose|beutel|kugel|guetzli|muffin|brötchen|weggli)/;

/** Range of `servings` the recipe app accepts (its ShowRecipeRequest). */
const REQUEST_MIN = 0.5;
const REQUEST_MAX = 100;
/** Limits of the inputs (server validation: wanted 0.5–100, base 0.5–1000). */
export const WANTED_MAX = 100;
export const BASE_MAX = 1000;

function words(text) {
    return String(text ?? '').toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);
}

function positive(value) {
    const number = Number(value);

    return value !== null && value !== '' && Number.isFinite(number) && number > 0 ? number : null;
}

function text(value) {
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/** Whether the serving type is a fixed batch unit (Blech, Form, Springform, Gugelhopf, Cakeform, Laib, Kuchen, Zopf, Brot). */
export function isBatchUnit(type) {
    return words(type).some((word) => BATCH.test(word) && !NOT_BATCH.test(word));
}

/** Whether the serving type names portions or persons explicitly. */
export function isPortionUnit(type) {
    return words(type).some((word) => PORTIONS.test(word));
}

/** Whether the serving type is piece-like (Stück, stk, Fläschli, Säckli …). */
export function isPieceUnit(type) {
    return words(type).some((word) => PIECES.test(word));
}

/**
 * Servings data of an own recipe, null for other recipes and for own recipes saved before the
 * recipe app's servings were known (shown as before). `base`: the confirmed base, else the
 * recipe app's servings; `kind`: the recipe app's `servings_kind` if sent, else by the type.
 *
 * @returns {{ recipeServings: ?number, unit: ?string, kind: 'portions'|'batch', perBatch: ?number, base: ?number, checked: boolean }|null}
 */
export function servingsInfo(recipe) {
    if (!recipe || recipe.source !== 'recipes' || !('recipe_servings' in recipe)) return null;
    const recipeServings = positive(recipe.recipe_servings);
    const unit = text(recipe.servings_unit) ?? text(recipe.serving_type);

    return {
        recipeServings,
        unit,
        kind: ['portions', 'batch'].includes(recipe.servings_kind) ? recipe.servings_kind : (isBatchUnit(unit) ? 'batch' : 'portions'),
        perBatch: positive(recipe.portions_per_batch),
        base: positive(recipe.base_servings) ?? recipeServings,
        checked: Boolean(recipe.servings_checked),
    };
}

/**
 * Why the recipe app's servings look wrong: `missing` (none), `one` (<= 1 unless the type says
 * Person/Portion), `many` (>= 20 without a piece-like type), `batch` (a batch unit: hint only);
 * null if they look right.
 *
 * @returns {null|'missing'|'one'|'many'|'batch'}
 */
export function servingsSuspicion(info) {
    if (!info) return null;
    const servings = info.recipeServings;
    if (servings === null) return 'missing';
    if (info.kind === 'batch') return 'batch';
    if (servings <= 1 && !isPortionUnit(info.unit)) return 'one';
    if (servings >= 20 && !isPieceUnit(info.unit)) return 'many';

    return null;
}

/** Wanted servings of a newly found own recipe: a batch its base (factor 1, never the planner's servings), else the planner's. */
export function defaultWanted(info, plannerServings) {
    if (info?.kind === 'batch') return Math.min(WANTED_MAX, Math.max(1, Math.round(info.base ?? 1)));

    return Number(plannerServings) || 4;
}

/** Factor of the ingredient amounts: wanted ÷ base (1 without a base). */
export function servingsFactor(wanted, base) {
    const w = positive(wanted);
    const b = positive(base);

    return w !== null && b !== null ? w / b : 1;
}

/**
 * `servings` the server asks the recipe app for (same as RecipeServings::requestServings):
 * wanted × recipe servings ÷ base, rounded to 2 decimals; without a base the wanted ones (older
 * behaviour); null (loaded unscaled, scaled by the server) without recipe servings or outside 0.5–100.
 */
export function requestServings(wanted, base, recipeServings) {
    const b = positive(base);
    if (b === null) return Number(wanted);
    const r = positive(recipeServings);
    if (r === null) return null;
    const servings = Math.round((Number(wanted) * r / b) * 100) / 100;

    return servings >= REQUEST_MIN && servings <= REQUEST_MAX ? servings : null;
}

/** A typed base: 0.5 steps, 0.5–1000; null if empty or invalid. */
export function normalizeBase(value) {
    const number = positive(value);

    return number === null ? null : Math.min(BASE_MAX, Math.max(0.5, Math.round(number * 2) / 2));
}

/** Typed wanted servings: whole numbers 1–100 (also whole batch units). */
export function normalizeWanted(value) {
    const number = positive(value);

    return number === null ? null : Math.min(WANTED_MAX, Math.max(1, Math.round(number)));
}

/** Number for the UI (at most 2 decimals, no trailing zeros). */
export function formatServings(value) {
    return String(Math.round(Number(value) * 100) / 100);
}
