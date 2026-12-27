// Week planner page (#/planner, static, no steps) and its plan sheet: the state synced with the server
// (PlannerStateController), the options (preferences.planner) and the plan sheet's rules, without Alpine
// or the browser so they can be tested (tests/js/planner-state.test.js).

import { scalesWithPersons, servingsInfo } from './servings.js';

/**
 * Parts of the planner state kept on the server (cross-device): the found suggestions, the rejected ones
 * and the name search (`query` + its results `found`). Busy flags, errors and warnings stay on the
 * device. The options are preferences (`preferences.planner`), recipes chosen in the plan sheet are
 * entries of the recipe week plan (RxDB), neither is part of the state.
 */
export const SYNCED_KEYS = ['suggestions', 'rejected', 'query', 'found', 'offers_page'];

/** Rejected suggestions remembered per planner run (the server takes 100 names and ids). */
export const REJECTED_LIMIT = 100;

/**
 * Wish chips (PreferenceController::WISHES) with their translation keys. Retired chips (vegan, no pork,
 * light: PreferenceController::RETIRED_WISHES) are dropped from stored options by `plannerOptions`.
 */
export const WISHES = [
    { key: 'vegetarian', label: 'vegetarian' },
    { key: 'quick', label: 'quick' },
    { key: 'no_fish', label: 'no fish' },
    { key: 'child_friendly', label: 'child-friendly' },
];

/** Options of the planner page when the user has none (preferences.planner). */
export const OPTION_DEFAULTS = { persons: 4, count: 3, ideas: true, wishes: [], wish_text: '', use_offers: true, use_pantry: true, household_size: null };

const clamp = (value, min, max, fallback) => {
    const number = Math.round(Number(value));

    return Number.isFinite(number) && number >= min ? Math.min(number, max) : fallback;
};

/**
 * The planner's options from the stored preferences: invalid or missing values get the defaults.
 * Persons («Für wie viele Personen?»): the household size when the active week plan is shared with a
 * household whose size differs from the one the persons were last set with (`household_size`), else
 * the last set value.
 *
 * @param {object|null} stored preferences.planner
 * @param {{ householdSize?: number|null }} context
 */
export function plannerOptions(stored, { householdSize = null } = {}) {
    const prefs = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
    const household = clamp(householdSize, 1, 20, null);
    const persons = household && household !== prefs.household_size ? household : clamp(prefs.persons, 1, 20, household ?? OPTION_DEFAULTS.persons);
    const known = new Set(WISHES.map((wish) => wish.key));

    return {
        persons,
        count: clamp(prefs.count, 1, 10, OPTION_DEFAULTS.count),
        ideas: typeof prefs.ideas === 'boolean' ? prefs.ideas : OPTION_DEFAULTS.ideas,
        wishes: [...new Set(Array.isArray(prefs.wishes) ? prefs.wishes.filter((wish) => known.has(wish)) : [])],
        wish_text: typeof prefs.wish_text === 'string' ? prefs.wish_text.slice(0, 500) : '',
        use_offers: typeof prefs.use_offers === 'boolean' ? prefs.use_offers : true,
        use_pantry: typeof prefs.use_pantry === 'boolean' ? prefs.use_pantry : true,
        household_size: household,
    };
}

/**
 * Options of an older planner state (servings, count, ideas, wishes of the wizard) as preferences, used
 * once when the user has none stored yet; null when the state has none.
 */
export function legacyOptions(state) {
    if (!state || typeof state !== 'object' || !['servings', 'count', 'ideas', 'wishes'].some((key) => key in state)) return null;

    return {
        persons: clamp(state.servings, 1, 20, OPTION_DEFAULTS.persons),
        count: clamp(state.count, 1, 10, OPTION_DEFAULTS.count),
        ideas: typeof state.ideas === 'boolean' ? state.ideas : true,
        wishes: [],
        wish_text: typeof state.wishes === 'string' ? state.wishes.slice(0, 500) : '',
        use_offers: true,
        use_pantry: true,
        household_size: null,
    };
}

/**
 * Wishes sent to the AI: the labels of the chosen chips and the free text (max. 500 characters).
 *
 * @param {string[]} keys chosen chips
 * @param {string} text free text
 * @param {(key: string) => string} label translated label of a chip
 */
export function wishesText(keys, text, label = (key) => key) {
    const labels = WISHES.filter((wish) => (keys ?? []).includes(wish.key)).map((wish) => label(wish.label));
    const joined = [...labels, String(text ?? '').trim()].filter(Boolean).join(', ');

    return joined ? joined.slice(0, 500) : null;
}

/**
 * State of an older version in the current shape (stored on the device or on the server): only the
 * suggestions (without their selection), the rejected ones and the name search stay. The wizard's
 * offers, pantry, built items and list target are dropped (the planned recipes are entries of the week
 * plan since its migration, nothing planned is lost).
 */
export function migrateState(state) {
    if (!state || typeof state !== 'object' || Array.isArray(state)) return {};
    const migrated = {};
    if (Array.isArray(state.suggestions)) {
        migrated.suggestions = state.suggestions.filter((suggestion) => suggestion?.key).map(({ selected, saved, planned_id: plannedId, ...suggestion }) => suggestion);
    }
    if ('rejected' in state) migrated.rejected = Array.isArray(state.rejected) ? state.rejected.slice(-REJECTED_LIMIT) : [];
    if (typeof state.query === 'string') migrated.query = state.query.slice(0, 100);
    if (Array.isArray(state.found)) migrated.found = state.found.filter((recipe) => recipe?.key);
    if ('offers_page' in state) migrated.offers_page = offersPage(state.offers_page);

    return migrated;
}

/** Plain copy of the synced parts (Alpine proxies become plain values), data URLs dropped. */
export function syncedState(state) {
    const picked = Object.fromEntries(SYNCED_KEYS.filter((key) => state[key] !== undefined).map((key) => [key, state[key]]));

    return JSON.parse(JSON.stringify(picked, (key, value) => (typeof value === 'string' && value.startsWith('data:') ? null : value)));
}

/**
 * The selection a recipe planned again in the Menüplan tab is matched with (POST /planned-recipes/{id}/plan):
 * the user's offers (resolved by the server) unless switched off in the planner, and the Vorrat names.
 *
 * @param {object|null} options preferences.planner
 * @param {string[]} pantryNames open items of the Vorrat
 */
export function plannerSelection(options, pantryNames = []) {
    const { use_offers: useOffers, use_pantry: usePantry } = plannerOptions(options);

    return { use_offers: useOffers, pantry: usePantry ? [...new Set(pantryNames)].slice(0, 200) : [] };
}

// ---- plan sheet («Einplanen»)

/** Meals of the week plan the sheet offers (meal-plan.js MEALS). */
const SHEET_MEALS = ['breakfast', 'lunch', 'dinner'];

/** «Wann?» of the plan sheet: '' = not chosen yet («Bitte wählen»), 'saved' = «Vormerken (ohne Tag)», else a day (Y-m-d). */
export const SHEET_BOOKMARK = 'saved';

/** A day was chosen in «Wann?» (then the meal has to be chosen too). */
export function sheetHasDay(when) {
    return typeof when === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(when);
}

/**
 * What the plan sheet writes into the week plan (rules of the recipe week plan), from its two checkboxes
 * «Zutaten auf eine Einkaufsliste» (`toList`) and «Im Menüplan eintragen» (`toPlan` with `when` + `meal`):
 * list + day → scheduled + `list_added_at`; list only → done (dated today) + `list_added_at`; day only →
 * scheduled without list; «Vormerken» only → saved; list + «Vormerken» → saved + `list_added_at`.
 * Nothing chosen (or the Menüplan without a valid «Wann?» and no list) → null.
 *
 * @param {{ toList: boolean, toPlan?: boolean, when?: string|null, meal?: string|null, at: number, today: string }} choice
 * @returns {{ state: string, date: string|null, meal: string|null, list_added_at: number|null }|null}
 */
export function sheetOutcome({ toList, toPlan = false, when = null, meal = null, at, today }) {
    const listAdded = toList ? at : null;
    if (toPlan && sheetHasDay(when)) return { state: 'scheduled', date: when, meal: SHEET_MEALS.includes(meal) ? meal : 'dinner', list_added_at: listAdded };
    if (toPlan && when === SHEET_BOOKMARK) return { state: 'saved', date: null, meal: null, list_added_at: listAdded };
    if (toList) return { state: 'done', date: today, meal: null, list_added_at: at };

    return null;
}

/**
 * Why «Speichern» of the plan sheet is disabled (a translation key shown above the footer), null when it can
 * save: at least one checkbox; the list needs a ticked ingredient and a chosen (or named new) list; the
 * Menüplan needs an explicit «Wann?» and, for a day, a meal (no hidden defaults).
 *
 * @param {{ toList: boolean, toPlan: boolean, when: string, meal: string, target: string|null, listName: string, loading?: boolean }} sheet
 * @param {number} selected ticked ingredients
 */
export function sheetBlocked(sheet, selected) {
    if (!sheet) return null;
    if (!sheet.toList && !sheet.toPlan) return 'Tick the shopping list or the meal plan.';
    if (sheet.toList && !sheet.loading) {
        if (!selected) return 'Tick at least one ingredient.';
        if (sheet.target === null) return 'Choose a list.';
        if (sheet.target === '' && !String(sheet.listName ?? '').trim()) return 'Name the new list.';
    }
    if (sheet.toPlan) {
        if (!sheetHasDay(sheet.when) && sheet.when !== SHEET_BOOKMARK) return 'Choose a day or “Bookmark”.';
        if (sheetHasDay(sheet.when) && !SHEET_MEALS.includes(sheet.meal)) return 'Choose a meal.';
    }

    return null;
}

/** «Speichern» is disabled: blocked, saving, or the ingredients for the list still loading. */
export function sheetSaveDisabled(sheet, selected) {
    return !sheet || Boolean(sheetBlocked(sheet, selected)) || Boolean(sheet.saving) || Boolean(sheet.toList && sheet.loading);
}

// ---- planner settings («Berücksichtigen» + options)

/**
 * Where the planner's settings (chips Aktionen/Vorrat with their links, the options card) are shown:
 * 'with-results' (decided reading of Benjamin's request): on the page while no results are shown, behind
 * the summary row «Einstellungen · … ›» in the popup «Planer-Einstellungen» once suggestions or a name search
 * are shown. Flip with this one value: 'without-results' (popup before the first search, on the page with
 * results), 'always' or 'never'.
 */
export const SETTINGS_POPUP = 'with-results';

/**
 * @param {{ suggestions?: object[], searched?: string|null }} state
 * @param {string} mode SETTINGS_POPUP
 */
export function settingsInPopup({ suggestions = [], searched = null } = {}, mode = SETTINGS_POPUP) {
    const results = (suggestions?.length ?? 0) > 0 || Boolean(searched);
    if (mode === 'always') return true;
    if (mode === 'never') return false;

    return mode === 'without-results' ? !results : results;
}

/**
 * Second line of the summary row: «4 Personen · 3 Vorschläge · Aktionen · Vorrat · 2 Wünsche» (Aktionen and
 * Vorrat only when switched on, the wishes only when there are some).
 *
 * @param {{ persons: number, count: number, use_offers: boolean, use_pantry: boolean }} options
 * @param {number} wishes number of wishes (chips and own tags)
 * @param {(key: string, replace?: object) => string} t translation
 */
export function settingsSummary({ persons, count, use_offers: offers, use_pantry: pantry }, wishes, t = (key, replace = {}) => key.replace(':count', replace.count)) {
    return [
        t(Number(persons) === 1 ? '1 person' : ':count people', { count: persons }),
        t(Number(count) === 1 ? '1 suggestion' : ':count suggestions', { count }),
        offers ? t('Offers') : null,
        pantry ? t('Pantry') : null,
        wishes ? t(wishes === 1 ? '1 wish' : ':count wishes', { count: wishes }) : null,
    ].filter(Boolean).join(' · ');
}

/**
 * Items of the sheet with their checkbox: ingredients in the Vorrat (`at_home`) start unticked, the
 * others ticked; a reload (persons changed) keeps what the user changed by name.
 *
 * @param {object[]} items answer of POST /planner/recipe-items
 * @param {object[]} previous items shown before ({ name, selected, at_home })
 */
export function sheetItems(items, previous = []) {
    const changed = new Map((previous ?? []).filter((item) => item.selected === Boolean(item.at_home)).map((item) => [String(item.name).toLowerCase(), item.selected]));

    return (items ?? []).map((item) => {
        const key = String(item.name).toLowerCase();

        return { ...item, selected: changed.has(key) ? changed.get(key) : !item.at_home };
    });
}

/**
 * List of the sheet: the last used one (`shoppinglist.planner-list`), else the only shopping list; with
 * several the user picks one (`pick`, nothing preselected), without any a new one is named (`create`).
 *
 * @returns {{ target: string|null, mode: 'add'|'pick'|'create' }}
 */
export function sheetTarget(lists, lastId = null) {
    const last = lastId ? (lists ?? []).find((list) => list.id === lastId) : null;
    if (last) return { target: last.id, mode: 'add' };
    if ((lists ?? []).length === 1) return { target: lists[0].id, mode: 'add' };

    return lists?.length ? { target: null, mode: 'pick' } : { target: '', mode: 'create' };
}

/**
 * Entries of the shopping list from the ticked items: the shop of the offer as tag, its note, and the
 * recipe link (`items.recipes`, recipe-links.js).
 *
 * @param {object[]} items sheet items
 * @param {{ name: string, url?: string|null, key: string }} recipe link
 */
export function sheetListItems(items, recipe) {
    const link = { name: recipe.name, url: recipe.url ?? null, key: recipe.key ?? null };

    return (items ?? []).filter((item) => item.selected).map(({ name, amount, unit, store, note }) => ({
        name, amount: amount ?? null, unit: unit ?? null, note: note ?? null, stores: store ? [store] : [], recipes: [link],
    }));
}

/**
 * Ingredients of an AI idea scaled to the persons on the device (offline fallback of the sheet, no
 * offers): from the servings they are written for (`ingredients_servings`, else the suggestion's).
 */
export function scaledIngredients(recipe, persons) {
    const base = Number(recipe.ingredients_servings ?? recipe.servings) || null;
    const factor = base && persons ? persons / base : 1;

    return (recipe.ingredients ?? []).filter((ingredient) => ingredient?.name).map((ingredient) => ({
        name: ingredient.name,
        amount: ingredient.amount == null || ingredient.amount === '' ? null : Math.round(Number(ingredient.amount) * factor * 100) / 100,
        unit: ingredient.unit || null,
        store: null,
        note: null,
        at_home: false,
    }));
}

/** Days the sheet offers for the week plan: today and the next six (Y-m-d). */
export function sheetDays(today, addDays, count = 7) {
    return Array.from({ length: count }, (_, index) => addDays(today, index));
}

/** Suggestions without the recipes planned already (same key; own recipes are "recipe-<id>"). */
export function withoutPlanned(suggestions, planned) {
    const keys = new Set((planned ?? []).map((recipe) => recipe.key));

    return suggestions.filter((suggestion) => !keys.has(suggestion.key));
}

/**
 * Rows of the name search: every recipe the recipe app found, in its order. Unlike the suggestions a recipe planned
 * already (same key) is never hidden (otherwise a bookmarked «Lasagne» read «No recipe matches»), it is marked with
 * the state of its entry: `plannedState` 'saved' (bookmarked) or 'scheduled'. «Einplanen» then updates that entry.
 */
export function foundRows(found, planned) {
    const states = new Map((planned ?? []).filter((recipe) => recipe?.key).map((recipe) => [recipe.key, recipe.state === 'saved' ? 'saved' : 'scheduled']));

    return (found ?? []).map((recipe) => (states.has(recipe.key) ? { ...recipe, plannedState: states.get(recipe.key) } : recipe));
}

/** Recipes not to suggest again (`exclude` of POST /planner/suggestions, max. 100 each: the latest). */
export function suggestionExclude(suggestions) {
    return {
        recipe_ids: suggestions.map((suggestion) => suggestion.recipe_id).filter(Boolean).slice(-REJECTED_LIMIT),
        names: suggestions.map((suggestion) => suggestion.name).slice(-REJECTED_LIMIT),
    };
}

function nameKey(name) {
    return String(name ?? '').trim().toLowerCase();
}

/**
 * Rejects a suggestion: it leaves the suggestions and is remembered for the planner run (synced,
 * `rejected`: { key, name, recipe_id }), the oldest go beyond REJECTED_LIMIT.
 *
 * @returns {{ suggestions: object[], rejected: object[] }}
 */
export function rejectSuggestion(suggestions, rejected, suggestion) {
    const entry = { key: suggestion.key, name: suggestion.name, recipe_id: suggestion.recipe_id ?? null };

    return {
        suggestions: (suggestions ?? []).filter((each) => each.key !== suggestion.key),
        rejected: [...(rejected ?? []).filter((each) => each.key !== suggestion.key), entry].slice(-REJECTED_LIMIT),
    };
}

/**
 * The planner's persons («Für wie viele Personen?») as the wanted servings of the shown recipes (suggestions,
 * found ones): the plan sheet starts with them and own recipes scale from their confirmed base. Own batch
 * recipes (Blech, Form …) keep their whole units, yields (46 Stück, 4 Gläser) their multiple of the recipe.
 * The same array when nothing changes.
 */
export function withPersons(recipes, persons) {
    if (!Array.isArray(recipes) || !(persons >= 1)) return recipes;
    let changed = false;
    const next = recipes.map((recipe) => {
        if (!scalesWithPersons(servingsInfo(recipe)) || Number(recipe.servings) === persons) return recipe;
        changed = true;

        return { ...recipe, servings: persons };
    });

    return changed ? next : recipes;
}

/**
 * What a search sends besides offers and options: the planned and shown recipes (`exclude`) and
 * the rejected ones (`rejected`), so every search finds further recipes.
 */
export function suggestionRequest({ planned = [], suggestions = [], rejected = [], offers_page: page = 0 }) {
    const shown = [...planned, ...suggestions];

    return {
        exclude: shown.length ? suggestionExclude(shown) : undefined,
        rejected: rejected.length ? suggestionExclude(rejected) : undefined,
        offers_page: offersPage(page),
    };
}

/** Largest page counter sent (the server takes up to 10 000 and wraps around itself). */
const OFFERS_PAGE_MAX = 10000;

/** A stored or sent page counter: a whole number from 0, anything else 0. */
export function offersPage(value) {
    const page = Number(value);

    return Number.isInteger(page) && page >= 0 ? Math.min(page, OFFERS_PAGE_MAX) : 0;
}

/**
 * Page of the user's offers for the next «Weitere suchen» (POST /planner/suggestions `offers_page`): the one
 * after the page the server used (it wraps past the last one, `offers_wrapped`); without paging (offers off,
 * older server) the one after the page sent.
 *
 * @param {{ offers_page?: number|null }} result answer of the suggestions
 * @param {number} sent page sent with the request
 */
export function nextOffersPage(result, sent) {
    const used = Number.isInteger(result?.offers_page) ? result.offers_page : offersPage(sent);

    return offersPage(used + 1);
}

/**
 * Planner options whose change starts the offers afresh (page 0): the Aktionen chip, the wishes (chips and
 * free text) and the switch «Auch neue Ideen (KI)». Persons, number of suggestions and the Vorrat chip keep
 * the page (decided by Benjamin), so does editing or clearing the search text.
 */
export const OFFERS_PAGE_RESET_OPTIONS = ['use_offers', 'wishes', 'wish_text', 'ideas'];

/**
 * The offers page after an event of the planner page (pure, the rules of the paging):
 * - `suggestions` (a suggestion search, empty field): `result` is its answer, the counter advances;
 * - `clear` («Suche löschen»): back to 0;
 * - `options` (the user changed options, `changed` = their keys, `changedOptions`): back to 0 only for
 *   `OFFERS_PAGE_RESET_OPTIONS`;
 * - anything else (name search, typing or clearing the search text, options taken from the account): unchanged.
 *
 * @param {number} page current counter
 * @param {{ type: string, result?: object, changed?: string[] }} event
 */
export function offersPageAfter(page, event) {
    if (event?.type === 'suggestions') return nextOffersPage(event.result, page);
    if (event?.type === 'clear') return 0;
    if (event?.type === 'options' && (event.changed ?? []).some((key) => OFFERS_PAGE_RESET_OPTIONS.includes(key))) return 0;

    return offersPage(page);
}

/** Keys whose values differ between two option objects (compared as JSON, e.g. the wishes array). */
export function changedOptions(before, after) {
    const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);

    return [...keys].filter((key) => JSON.stringify(before?.[key]) !== JSON.stringify(after?.[key]));
}

/**
 * Suggestions of a search that are new: not planned, not shown and not rejected (own recipes by
 * recipe id, ideas by name, each key once).
 */
export function newSuggestions(found, { planned = [], suggestions = [], rejected = [] }) {
    const known = [...planned, ...suggestions, ...rejected];
    const keys = new Set(known.map((recipe) => recipe.key));
    const recipeIds = new Set(known.map((recipe) => recipe.recipe_id).filter(Boolean));
    const names = new Set(known.map((recipe) => nameKey(recipe.name)));
    const added = [];
    for (const suggestion of found ?? []) {
        const repeated = suggestion.recipe_id ? recipeIds.has(suggestion.recipe_id) : names.has(nameKey(suggestion.name));
        if (keys.has(suggestion.key) || repeated) continue;
        keys.add(suggestion.key);
        added.push(suggestion);
    }

    return added;
}

/**
 * Suggestions with the AI ideas imported in the recipe app meanwhile replaced by the own recipe
 * (the saved recipe names the idea's key as `idea_key`, RecipeDrafts on the server). Returns the
 * same array when nothing changed.
 *
 * @param {object[]} suggestions
 * @param {object[]} recipes saved recipes of GET /planned-recipes
 */
export function linkImportedSuggestions(suggestions, recipes) {
    const imported = new Map((recipes ?? []).filter((recipe) => recipe.idea_key && recipe.source === 'recipes').map((recipe) => [recipe.idea_key, recipe]));
    if (!(suggestions ?? []).some((suggestion) => imported.has(suggestion.key))) return suggestions;
    const linked = suggestions.map((suggestion) => {
        const recipe = imported.get(suggestion.key);
        if (!recipe) return suggestion;
        const { ingredients, instructions, category, complexity, savedUrl, draft_url: draftUrl, ...rest } = suggestion;

        return { ...rest, key: recipe.key, source: 'recipes', recipe_id: recipe.recipe_id, name: recipe.name, url: recipe.url ?? null, savedUrl: null };
    });
    const seen = new Set();

    return linked.filter((suggestion) => !seen.has(suggestion.key) && seen.add(suggestion.key));
}

/** Fields of a suggestion the server saves (POST /planned-recipes, recipes of POST /planner/list). */
const RECIPE_FIELDS = ['key', 'source', 'recipe_id', 'name', 'url', 'servings', 'recipe_servings', 'serving_type', 'servings_unit', 'servings_kind', 'portions_per_batch', 'base_servings', 'servings_checked', 'reason', 'category', 'complexity', 'ingredients', 'instructions', 'uses_offers', 'uses_pantry', 'uses_season'];

/**
 * Whether a saved typed dish (`custom`) still lacks its ingredients or preparation, so the
 * dialog offers to create them (POST /planner/dishes/{id}). Not for read only (shared) recipes.
 */
export function needsDishDetails(recipe) {
    return Boolean(recipe?.id && recipe.source === 'custom' && !recipe.shared && !recipe.unavailable
        && !(recipe.ingredients?.length && String(recipe.instructions ?? '').trim()));
}

/** Plain copy of a suggestion with the saved fields only (no selection or other device state). */
export function recipePayload(suggestion) {
    const picked = Object.fromEntries(RECIPE_FIELDS.filter((field) => suggestion[field] != null).map((field) => [field, suggestion[field]]));
    if (picked.servings != null) picked.servings = Number(picked.servings) || 1;

    return JSON.parse(JSON.stringify(picked));
}

/**
 * Whether the server's state replaces the local one: newer than the local change (last write
 * wins). `local`/`remote`: { updated_at } in milliseconds, 0 if never changed.
 */
export function remoteIsNewer(local, remote) {
    return Boolean(remote?.state) && (remote.updated_at ?? 0) > (local?.updated_at ?? 0);
}

