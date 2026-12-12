import Alpine from 'alpinejs';
import { uuid7 } from './helpers.js';
import {
    activePlan, capSnapshot, entryOfKey, listAddedChanges, localDate, nextEntryPosition, openEntryOf, personsDefault, recipeSnapshot, sortPlans,
} from './meal-plan.js';

// Recipe week plan on the device (RxDB `mealplans` + `mealentries`, synced in the background): the active
// plan (device only, `shoppinglist.menu-plan`), creating the first plan on first use, and the writes the
// Recipes tab and the planner share. Everything works offline. app.js hands over the database
// (setMealPlanDatabase) and keeps Alpine.store('data').mealplans / .mealentries up to date.

// Last chosen plan (device only).
export const PLAN_KEY = 'shoppinglist.menu-plan';
// Persons last set on an entry (device only): default when the plan is not shared with a household.
export const PERSONS_KEY = 'shoppinglist.menu-persons';

let db = null;
let creating = null;

export function setMealPlanDatabase(database) {
    db = database;
}

/** Store with the active plan id (reactive for the tab and the planner). */
export function createMenuStore() {
    return {
        planId: localStorage.getItem(PLAN_KEY),
        choose(id) {
            this.planId = id;
            if (id) localStorage.setItem(PLAN_KEY, id);
            else localStorage.removeItem(PLAN_KEY);
        },
    };
}

/** Logout or another account: device-only choices go with the local data. */
export function clearMealPlanState() {
    [PLAN_KEY, PERSONS_KEY].forEach((key) => localStorage.removeItem(key));
}

function data() {
    return Alpine.store('data');
}

function hidden(id) {
    return Alpine.store('undo')?.hidden?.(id) ?? false;
}

/** Plans on the device in the switcher's order. */
export function plans() {
    return sortPlans((data().mealplans ?? []).filter((plan) => !hidden(plan.id)), Alpine.store('i18n').locale.replace('_', '-'));
}

/** Entries on the device (not waiting for undo). */
export function entries() {
    return (data().mealentries ?? []).filter((entry) => !hidden(entry.id));
}

/** The active plan document, null before the first plan exists. */
export function currentPlan() {
    return activePlan(plans(), Alpine.store('menu').planId);
}

export function planEntries(planId) {
    return entries().filter((entry) => entry.meal_plan_id === planId);
}

/** Persons default of a new entry in the plan. */
export function defaultPersons(plan = currentPlan()) {
    return personsDefault({ plan, households: Alpine.store('sync').user?.households ?? [], lastUsed: localStorage.getItem(PERSONS_KEY) });
}

export function rememberPersons(persons) {
    if (persons) localStorage.setItem(PERSONS_KEY, String(persons));
}

/**
 * The active plan, the first one («Wochenplan») created if the device has none: with the id the server
 * uses for the user's first plan (/me `meal_plans.first_id`), so a plan the migration or another device
 * created already is the same document (the server's state wins).
 *
 * @param {string} name translated default name
 */
export async function ensurePlan(name) {
    const plan = currentPlan();
    if (plan) return plan;
    creating ??= (async () => {
        const fields = { name, owner_email: Alpine.store('sync').user?.email ?? null, is_owner: true, members: [], households: [], household_size: null, position: 1 };
        let id = Alpine.store('sync').user?.meal_plans?.first_id ?? uuid7();
        if (!await db.mealplans.findOne(id).exec()) {
            try {
                await db.mealplans.insert({ id, ...fields });
            } catch {
                // Deleted on this device before: a new id.
                id = uuid7();
                await db.mealplans.insert({ id, ...fields });
            }
        }
        Alpine.store('menu').choose(id);
    })().finally(() => { creating = null; });
    await creating;

    return currentPlan() ?? { id: Alpine.store('menu').planId, name };
}

export async function createPlan(name) {
    const id = uuid7();
    const position = plans().reduce((max, plan) => Math.max(max, plan.position ?? 0), 0) + 1;
    await db.mealplans.insert({ id, name, owner_email: Alpine.store('sync').user?.email ?? null, is_owner: true, members: [], households: [], household_size: null, position });
    Alpine.store('menu').choose(id);

    return id;
}

export async function renamePlan(id, name) {
    await (await db.mealplans.findOne(id).exec())?.incrementalPatch({ name });
}

/** Owner: deletes the plan for all (the server sends its entries as deleted). */
export async function removePlan(id) {
    await (await db.mealplans.findOne(id).exec())?.remove();
    if (Alpine.store('menu').planId === id) Alpine.store('menu').choose(plans().find((plan) => plan.id !== id)?.id ?? null);
}

/** New entry at the end of the plan; returns its id. */
export async function insertEntry(planId, fields) {
    const id = fields.id ?? uuid7();
    await db.mealentries.insert({
        state: 'saved', date: null, meal: null, persons: null, kind: 'recipe', recipe: null, list_added_at: null,
        creator_email: Alpine.store('sync').user?.email ?? null,
        position: nextEntryPosition(planEntries(planId)),
        ...JSON.parse(JSON.stringify(fields)),
        id,
        meal_plan_id: planId,
    });
    if (fields.persons) rememberPersons(fields.persons);

    return id;
}

/** Patches an entry (plain values only: Alpine proxies cannot be cloned by RxDB). */
export async function patchEntry(id, changes) {
    const plain = JSON.parse(JSON.stringify(changes));
    if ('recipe' in plain && plain.recipe) plain.recipe = capSnapshot(plain.recipe);
    await (await db.mealentries.findOne(id).exec())?.incrementalPatch(plain);
    if (plain.persons) rememberPersons(plain.persons);
}

export async function removeEntry(id) {
    await (await db.mealentries.findOne(id).exec())?.remove();
}

// ---- the planner (wizard) keeps the plan in line

/**
 * «Plan» in the planner: the recipe (saved by POST /planned-recipes) becomes a saved entry of the active
 * plan, or updates the entry it has already (same saved recipe or planner key).
 *
 * @param {object} recipe saved recipe (id = planned_recipes id, key = planner key)
 * @param {string} defaultName name of a first plan created on the way
 */
export async function saveRecipeEntry(recipe, defaultName) {
    const plan = await ensurePlan(defaultName);
    const existing = openEntryOf(entries(), plan.id, recipe);
    const snapshot = recipeSnapshot(recipe, recipe.id ?? null);
    if (existing) {
        await patchEntry(existing.id, { title: recipe.name, recipe: { ...existing.recipe, ...snapshot } });

        return existing.id;
    }

    return insertEntry(plan.id, { kind: 'recipe', title: recipe.name, persons: Math.round(Number(recipe.servings)) || defaultPersons(plan), recipe: snapshot });
}

/** ✕ (unplan) in the planner: the entry leaves the plan. */
export async function removeRecipeEntry(recipe) {
    const entry = recipe.entryId ? entries().find((each) => each.id === recipe.entryId) : openEntryOf(entries(), currentPlan()?.id, recipe);
    if (entry) await removeEntry(entry.id);
}

/**
 * A saved recipe changed on the server (details created, servings changed, imported into the recipe
 * app): the snapshots of the entries of it take the new data.
 */
export async function updateRecipeEntries(recipe) {
    if (!recipe?.id) return;
    for (const entry of entries().filter((each) => each.recipe?.key === recipe.id)) {
        const snapshot = recipeSnapshot(recipe, recipe.id);
        // Keeps the planner key of the entry (an imported idea's entry stays the planned one).
        const changes = { recipe: { ...entry.recipe, ...snapshot, suggestion_key: snapshot.suggestion_key ?? entry.recipe.suggestion_key ?? null } };
        // Wanted servings changed in the planner: the persons of an entry not done yet follow.
        if (entry.state !== 'done' && recipe.servings && Number(entry.recipe.servings) !== Number(recipe.servings)) {
            changes.persons = Math.min(100, Math.max(1, Math.round(Number(recipe.servings))));
        }
        if (JSON.stringify(changes.recipe) !== JSON.stringify(entry.recipe) || changes.persons) await patchEntry(entry.id, changes);
    }
}

/**
 * The planner's items were added to a list: the entries the recipes came from are on a list now (done,
 * or scheduled + list_added_at with a day). `built`: the planner's builtRecipes ({ key, entry }).
 */
export async function markEntriesOnList(built, at = Date.now()) {
    const today = localDate();
    const all = entries();
    for (const recipe of built ?? []) {
        const entry = (recipe.entry && all.find((each) => each.id === recipe.entry)) || (recipe.key && entryOfKey(all.filter((each) => each.state !== 'done'), recipe.key));
        if (!entry || entry.state === 'done' || entry.list_added_at) continue;
        await patchEntry(entry.id, listAddedChanges(entry, at, today));
    }
}

/** Entries built into items get the saved recipe's id they had not yet (so the item links resolve to them). */
export async function linkSavedRecipes(built) {
    const all = entries();
    for (const recipe of built ?? []) {
        const entry = recipe.entry && all.find((each) => each.id === recipe.entry);
        if (entry && recipe.key && !entry.recipe?.key) await patchEntry(entry.id, { recipe: { ...entry.recipe, key: recipe.key } });
    }
}
