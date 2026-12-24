// Recipe week plan («Rezepte-Wochenplan», Menüplan tab and the planner's planned recipes): pure helpers
// without Alpine or RxDB (tests/js/meal-plan.test.js). Entries (RxDB `mealentries`): state `saved`
// (vorgemerkt), `scheduled` (date + meal) or `done`; kind `recipe` (with a snapshot) or `text`.
// The history («Verlauf») is derived: done, or scheduled with a date before the Monday of the current
// week (entries of earlier days of this week stay in the week). «Diese Woche» is the calendar week
// Monday–Sunday.

import { servingsInfo, wantedServings } from './servings.js';

export const MEALS = ['breakfast', 'lunch', 'dinner'];

/** Translation keys of the meals (zMorge, zMittag, zNacht in de_CH). */
export const MEAL_LABELS = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner' };

/** Days of the window («Diese Woche»: the calendar week, Monday to Sunday). */
export const WINDOW_DAYS = 7;

/** Fields of the recipe snapshot (MealEntry::RECIPE_FIELDS on the server). */
export const RECIPE_FIELDS = [
    'source', 'recipe_id', 'url', 'key', 'suggestion_key', 'servings', 'recipe_servings', 'serving_type', 'servings_unit',
    'servings_kind', 'portions_per_batch', 'base_servings', 'servings_checked', 'ingredients', 'instructions',
    'uses_offers', 'uses_pantry', 'uses_season', 'reason', 'category', 'complexity',
];

/** Max. size of a snapshot as JSON in UTF-8 bytes, like the server (MealEntry::RECIPE_MAX_BYTES); larger ones lose the preparation first. */
export const RECIPE_MAX_BYTES = 32_000;

const encoder = new TextEncoder();

/** Size of a snapshot as JSON in UTF-8 bytes (MealEntry::bytes on the server: umlauts count twice). */
export function snapshotBytes(snapshot) {
    return encoder.encode(JSON.stringify(snapshot)).length;
}

const pad = (number) => String(number).padStart(2, '0');

/** Local date of the device as Y-m-d (no time zone: every member sees the same dates). */
export function localDate(date = new Date()) {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Y-m-d plus `days` (also negative), calendar days without time zone or DST jumps. */
export function addDays(ymd, days) {
    const [year, month, day] = ymd.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day + days));

    return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

/** Monday of the week of a Y-m-d (weeks run Monday to Sunday). */
export function weekStart(ymd) {
    return addDays(ymd, -((weekday(ymd) + 6) % 7));
}

/** Whole calendar days from `from` to `to` (Y-m-d, negative when `to` is earlier). */
export function daysBetween(from, to) {
    const utc = (ymd) => {
        const [year, month, day] = ymd.split('-').map(Number);

        return Date.UTC(year, month - 1, day);
    };

    return Math.round((utc(to) - utc(from)) / 86_400_000);
}

/**
 * Calendar week (ISO 8601, «KW») of a Y-m-d: weeks start on Monday, week 1 holds the year's first Thursday, so the
 * last days of December can be week 1 of the next year and the first days of January week 52/53 of the previous one.
 *
 * @returns {{ week: number, year: number }}
 */
export function isoWeek(ymd) {
    const thursday = addDays(weekStart(ymd), 3);
    const year = Number(thursday.slice(0, 4));
    // 4 January is always in week 1.
    const firstThursday = addDays(weekStart(`${year}-01-04`), 3);

    return { week: daysBetween(firstThursday, thursday) / 7 + 1, year };
}

/** Weeks from the current week (of `today`) to the week of `start`: 0 this week, 1 next week, −1 last week. */
export function weekOffset(start, today) {
    return Math.round(daysBetween(weekStart(today), weekStart(start)) / 7);
}

/**
 * Title of a week relative to the current one (translation key and count): «Diese Woche», «Nächste Woche»,
 * «Letzte Woche», «In 3 Wochen», «Vor 2 Wochen».
 *
 * @returns {{ key: string, count?: number }}
 */
export function relativeWeek(offset) {
    if (offset === 0) return { key: 'This week' };
    if (offset === 1) return { key: 'Next week' };
    if (offset === -1) return { key: 'Last week' };

    return offset > 1 ? { key: 'In :count weeks', count: offset } : { key: ':count weeks ago', count: -offset };
}

/**
 * The window after `today` changed (tab shown again, app back in front, timer after midnight): the
 * current week moves along to the new week (on a Monday), a week the user browsed to stays.
 *
 * @param {{ today: string, start: string }} current
 * @param {string} today new local date
 */
export function movedWindow({ today: previous, start }, today) {
    return { today, start: start === weekStart(previous) ? weekStart(today) : start };
}

/** The days of the window starting at `start`. */
export function windowDays(start, count = WINDOW_DAYS) {
    return Array.from({ length: count }, (_, index) => addDays(start, index));
}

/** Weekday (0 = Sunday) of a Y-m-d. */
export function weekday(ymd) {
    const [year, month, day] = ymd.split('-').map(Number);

    return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

/**
 * In the history («Verlauf»): done, or scheduled for a day before the Monday of the current week (the
 * earlier days of this week are still shown in the week). Derived, nothing is written.
 */
export function inHistory(entry, today) {
    return entry.state === 'done' || (entry.state === 'scheduled' && Boolean(entry.date) && entry.date < weekStart(today));
}

const byPosition = (a, b) => (a.position ?? Infinity) - (b.position ?? Infinity) || String(a.id).localeCompare(String(b.id));

/**
 * Entries of a plan in the groups of the Menüplan tab: `saved` («Vorgemerkt»), `days` of the window (the
 * week from `start`, default the current week Monday–Sunday) with an entry list per meal (scheduled and
 * done ones with that day and meal), `history` («Verlauf», newest first; entries without a day by their
 * last change).
 *
 * @param {object[]} entries entries of the plan
 * @param {{ today: string, start?: string, count?: number }} options
 */
export function groupEntries(entries, { today, start = weekStart(today), count = WINDOW_DAYS }) {
    const days = windowDays(start, count).map((date) => ({ date, today: date === today, meals: Object.fromEntries(MEALS.map((meal) => [meal, []])) }));
    const byDate = new Map(days.map((day) => [day.date, day]));
    const saved = [];
    const history = [];
    for (const entry of entries) {
        if (entry.state === 'saved') saved.push(entry);
        if (inHistory(entry, today)) history.push(entry);
        const day = entry.state !== 'saved' && entry.date ? byDate.get(entry.date) : null;
        if (day) day.meals[MEALS.includes(entry.meal) ? entry.meal : 'dinner'].push(entry);
    }
    days.forEach((day) => MEALS.forEach((meal) => day.meals[meal].sort(byPosition)));
    history.sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')) || String(b.updated_at ?? '').localeCompare(String(a.updated_at ?? '')));

    return { saved: saved.sort(byPosition), days, history };
}

/**
 * Days of the week window split for the Menüplan: in the current week (today within the window) the days
 * before today are folded away («Vergangene Tage (n)», n = their entries) and the view starts at today; a
 * browsed week shows all its days.
 *
 * @param {{ date: string, meals: Record<string, object[]> }[]} days `groupEntries(...).days`
 * @param {string} today Y-m-d
 * @returns {{ past: object[], shown: object[], pastEntries: number }}
 */
export function foldPastDays(days, today) {
    if (!days.some((day) => day.date === today)) return { past: [], shown: days, pastEntries: 0 };
    const past = days.filter((day) => day.date < today);
    const pastEntries = past.reduce((sum, day) => sum + Object.values(day.meals).reduce((count, meal) => count + meal.length, 0), 0);

    return { past, shown: days.filter((day) => day.date >= today), pastEntries };
}

/**
 * Persons default of a new entry: the largest household the plan is shared with (plan document
 * `household_size`, pending mirrored members do not count; else the sizes of /me `households` it is
 * shared with), otherwise the last used value, otherwise 1.
 *
 * @param {{ plan?: object|null, households?: { id: string, members?: number }[], lastUsed?: number|null }} context
 */
export function personsDefault({ plan = null, households = [], lastUsed = null } = {}) {
    const size = householdSize({ plan, households });
    if (size) return size;
    const last = Number(lastUsed);

    return Number.isInteger(last) && last >= 1 && last <= 100 ? last : 1;
}

/**
 * Size of the largest household the plan is shared with (plan document `household_size`, else the sizes
 * of /me `households` it is shared with), null when it is not shared with a household.
 */
export function householdSize({ plan = null, households = [] } = {}) {
    if (plan?.household_size) return plan.household_size;
    const shared = new Set((plan?.households ?? []).map((household) => household.id));
    const sizes = (households ?? []).filter((household) => shared.has(household.id) && household.members).map((household) => household.members);

    return sizes.length ? Math.max(...sizes) : null;
}

/** Persons within the server's limits (1–100), null when not a number. */
export function normalizePersons(value) {
    const persons = Math.round(Number(value));

    return Number.isFinite(persons) && persons >= 1 ? Math.min(persons, 100) : null;
}

// ---- transitions (changes to patch into an entry)

/** Assign or move to a day and meal. */
export function scheduleChanges(date, meal) {
    return { state: 'scheduled', date, meal: MEALS.includes(meal) ? meal : 'dinner' };
}

/** Back to «Vorgemerkt» (no day). */
export function unscheduleChanges() {
    return { state: 'saved', date: null, meal: null };
}

/** Done: keeps its day, entries without one are dated today (history order). */
export function doneChanges(entry, today) {
    return { state: 'done', date: entry.date ?? today, meal: entry.meal ?? null };
}

/**
 * Put on a shopping list at `at` (ms): an entry with a day stays scheduled, one without is done
 * (dated today), like the planner: list_added_at is set either way.
 */
export function listAddedChanges(entry, at, today) {
    if (entry.state === 'scheduled' && entry.date) return { list_added_at: at };

    return { ...doneChanges(entry, today), list_added_at: at };
}

/** Plan again («Wieder planen»): a new saved entry with the recipe of an earlier one. */
export function againEntry(entry, { id, persons }) {
    return {
        id, meal_plan_id: entry.meal_plan_id, state: 'saved', date: null, meal: null, persons: persons ?? entry.persons ?? null,
        kind: entry.kind, title: entry.title, recipe: entry.recipe ? plainCopy(entry.recipe) : null, list_added_at: null,
    };
}

// ---- recipes and entries

function plainCopy(value) {
    return JSON.parse(JSON.stringify(value));
}

/**
 * Recipe snapshot of a planner recipe (suggestion or saved recipe of GET /planned-recipes): `key` = the
 * saved recipe's id (list items link to it), `suggestion_key` = the planner's key (recipe-<id>, idea-…).
 * Capped like on the server.
 *
 * @param {object} recipe
 * @param {string|null} savedId planned_recipes id
 */
export function recipeSnapshot(recipe, savedId = recipe.id ?? null) {
    const snapshot = Object.fromEntries(RECIPE_FIELDS.filter((field) => recipe[field] != null).map((field) => [field, recipe[field]]));
    snapshot.key = savedId ?? null;
    snapshot.suggestion_key = recipe.suggestion_key ?? (recipe.key && recipe.key !== savedId ? recipe.key : null);

    return capSnapshot(plainCopy(snapshot));
}

/** Drops the preparation, then the ingredients and the reason of a snapshot larger than RECIPE_MAX_BYTES. */
export function capSnapshot(snapshot) {
    const capped = { ...snapshot };
    for (const field of ['instructions', 'ingredients', 'reason']) {
        if (snapshotBytes(capped) <= RECIPE_MAX_BYTES) break;
        delete capped[field];
    }

    return capped;
}

/** Key items link the entry with (`items.recipes[].key`): the saved recipe, else the entry itself. */
export function linkKey(entry) {
    return entry.recipe?.key || entry.id;
}

/** The entry an item link (`recipes[].key`) or a saved recipe id points to (saved recipe first, then the entry id). */
export function entryOfKey(entries, key) {
    if (!key) return null;

    return entries.find((entry) => entry.recipe?.key === key) ?? entries.find((entry) => entry.id === key) ?? null;
}

/**
 * The entry as recipe for the recipe dialog and the planner: the snapshot with the title, the persons
 * as wanted servings, `id` = the saved recipe (null: none), `key` = the planner's key, `entryId`.
 */
export function entryRecipe(entry) {
    const recipe = entry.recipe ?? {};

    return {
        ...recipe,
        id: recipe.key ?? null,
        key: recipe.suggestion_key ?? null,
        name: entry.title,
        source: entry.kind === 'text' ? 'text' : recipe.source ?? 'custom',
        servings: entry.persons ?? recipe.servings ?? null,
        entryId: entry.id,
        planId: entry.meal_plan_id,
        state: entry.state,
        date: entry.date ?? null,
        meal: entry.meal ?? null,
        list_added_at: entry.list_added_at ?? null,
    };
}

/**
 * The planner's planned recipes (not suggested again): recipe entries of the plan not on a list yet (saved, or
 * scheduled without list_added_at) that came from the planner (`suggestion_key`), oldest first, with the
 * saved recipe of GET /planned-recipes merged in when it is the user's own (details created later).
 *
 * @param {object[]} entries all entries on the device
 * @param {string|null} planId active plan
 * @param {object[]} saved the user's saved recipes (GET /planned-recipes)
 */
export function plannedOfPlan(entries, planId, saved = []) {
    const byId = new Map((saved ?? []).map((recipe) => [recipe.id, recipe]));

    return entries
        .filter((entry) => entry.meal_plan_id === planId && entry.kind === 'recipe' && entry.recipe?.suggestion_key
            && (entry.state === 'saved' || (entry.state === 'scheduled' && !entry.list_added_at)))
        .sort(byPosition)
        .map((entry) => {
            const own = byId.get(entry.recipe.key);
            const recipe = entryRecipe(entry);

            return own ? { ...own, ...recipe, ...pick(own, ['ingredients', 'instructions', 'draft_url', 'idea_key']), planned: true } : { ...recipe, planned: true };
        });
}

function pick(object, fields) {
    return Object.fromEntries(fields.filter((field) => object[field] != null).map((field) => [field, object[field]]));
}

/**
 * Open entry: bookmarked, or scheduled for today or later and not on a list yet. Done ones, ones on a
 * list and the ones of past days (history) are not changed by planning the recipe again.
 */
export function isOpenEntry(entry, today) {
    return entry.state === 'saved' || (entry.state === 'scheduled' && !entry.list_added_at && Boolean(entry.date) && entry.date >= today);
}

/**
 * The open entry (isOpenEntry) of a planner recipe in the plan (same saved recipe or same planner key);
 * null: the recipe gets a new entry.
 */
export function openEntryOf(entries, planId, recipe, today = localDate()) {
    return entries.find((entry) => entry.meal_plan_id === planId && isOpenEntry(entry, today)
        && ((recipe.id && entry.recipe?.key === recipe.id) || (recipe.key && entry.recipe?.suggestion_key === recipe.key))) ?? null;
}

/**
 * Ingredients of a recipe entry for a shopping list, scaled from the servings of the snapshot to the
 * entry's persons (amounts rounded to 2 decimals).
 *
 * @returns {{ name: string, amount: number|null, unit: string|null }[]}
 */
export function entryIngredients(entry) {
    const recipe = entry.recipe ?? {};
    const base = Number(recipe.servings) || null;
    const factor = base && entry.persons ? entry.persons / base : 1;

    return (recipe.ingredients ?? []).filter((ingredient) => ingredient?.name).map((ingredient) => ({
        name: ingredient.name,
        amount: ingredient.amount == null || ingredient.amount === '' ? null : Math.round(Number(ingredient.amount) * factor * 100) / 100,
        unit: ingredient.unit || null,
    }));
}

/**
 * Changes of the servings check (`<x-servings-check>`) applied to an entry: the wanted servings are its
 * persons, the confirmed base goes into the snapshot.
 *
 * @param {object} entry
 * @param {{ servings?: number, base_servings?: number, servings_checked?: boolean }} changes
 */
export function entryServingsChanges(entry, changes) {
    const patch = {};
    // Yields (46 Stück) may go above 100 (multiples of the recipe, up to 1000); the rest stays 1–100.
    if (changes.servings != null) patch.persons = wantedServings(servingsInfo({ ...(entry.recipe ?? {}), ...changes }), changes.servings) ?? entry.persons ?? null;
    const recipe = { ...(entry.recipe ?? {}) };
    let recipeChanged = false;
    for (const field of ['base_servings', 'servings_checked']) {
        if (changes[field] !== undefined) {
            recipe[field] = changes[field];
            recipeChanged = true;
        }
    }
    if (recipeChanged) patch.recipe = recipe;

    return patch;
}

/** A plan document the server never sent (created on the device, not confirmed yet): no `updated_at`. */
export function localOnly(plan) {
    return !plan?.updated_at;
}

/** Plans in the order of the switcher: personal position, then name. */
export function sortPlans(plans, locale = 'de-CH') {
    return [...plans].sort((a, b) => (a.position ?? Infinity) - (b.position ?? Infinity) || a.name.localeCompare(b.name, locale));
}

/** The active plan: the last chosen one on the device if it still exists, else the first. */
export function activePlan(plans, storedId) {
    return plans.find((plan) => plan.id === storedId) ?? plans[0] ?? null;
}

/** Position after the last one (null positions count as 0). */
export function nextEntryPosition(entries) {
    return entries.reduce((max, entry) => Math.max(max, entry.position ?? 0), 0) + 1;
}

// ---- slots: «Vorgemerkt» or a meal of a day (several entries each, ordered by `position`)

/**
 * Slot of an entry: «Vorgemerkt» (`date` null) for saved ones, else its day and meal (an unknown meal counts as
 * dinner, like groupEntries); null for a done entry without a day (only in the history).
 *
 * @returns {{ date: string|null, meal: string|null }|null}
 */
export function slotOf(entry) {
    if (entry.state === 'saved') return { date: null, meal: null };
    if (!entry.date) return null;

    return { date: entry.date, meal: MEALS.includes(entry.meal) ? entry.meal : 'dinner' };
}

/** Both «Vorgemerkt», or the same day and meal. */
export function sameSlot(a, b) {
    return Boolean(a && b) && a.date === b.date && (a.date === null || a.meal === b.meal);
}

/** Entries of a slot (`{ date, meal }`, date null: «Vorgemerkt») in their order, like the groups of the Menüplan tab. */
export function slotEntries(entries, slot) {
    return entries.filter((entry) => sameSlot(slotOf(entry), slot)).sort(byPosition);
}

/**
 * Positions that put the entries of a slot into the order `ids`: they get the positions they have among
 * themselves (ascending), handed out in the new order. Entries without a position (older ones) and the ones
 * in `fresh` (moved in from another slot, their position belongs there) get positions after every entry of
 * the plan (`next`, `next + 1` …), so appending an entry writes only that one. Equal positions are handed out
 * anew. Only changed positions are returned.
 *
 * @param {{ id: string, position?: number|null }[]} entries the entries of the slot after the change
 * @param {string[]} ids their new order
 * @param {number} next nextEntryPosition() of the plan
 * @param {string[]} [fresh] ids moved in from another slot
 * @returns {{ id: string, position: number }[]}
 */
export function orderChanges(entries, ids, next, fresh = []) {
    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    let kept = ids.map((id) => byId.get(id)).filter((entry) => entry && entry.position != null && !fresh.includes(entry.id)).map((entry) => entry.position);
    if (new Set(kept).size !== kept.length) kept = [];
    kept.sort((a, b) => a - b);
    const positions = ids.map((_, index) => (index < kept.length ? kept[index] : next + index - kept.length));

    return ids.map((id, index) => ({ id, position: positions[index] })).filter(({ id, position }) => byId.get(id)?.position !== position);
}

/** The order `ids` with `id` moved by `delta` places (−1 up, +1 down); null when it cannot move that way. */
export function shiftedOrder(ids, id, delta) {
    const from = ids.indexOf(id);
    const to = from + delta;
    if (from < 0 || delta === 0 || to < 0 || to >= ids.length) return null;
    const order = [...ids];
    order.splice(to, 0, ...order.splice(from, 1));

    return order;
}
