import Alpine from 'alpinejs';
import { uuid7 } from './helpers.js';
import {
    activePlan, capSnapshot, householdSize, localDate, localOnly, MEALS, nextEntryPosition, openEntryOf, orderChanges, personsDefault, recipeSnapshot, sameSlot,
    scheduleChanges, shiftedOrder, slotEntries, slotOf, sortPlans, unscheduleChanges,
} from './meal-plan.js';

// Recipe week plan on the device (RxDB `mealplans` + `mealentries`, synced in the background): the active
// plan (device only, `shoppinglist.menu-plan`), creating the first plan on first use, and the writes the
// Menüplan tab and the planner share. Everything works offline. app.js hands over the database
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

/** Household size of the plan (largest household it is shared with), null when not shared with one. */
export function planHouseholdSize(plan = currentPlan()) {
    return householdSize({ plan, households: Alpine.store('sync').user?.households ?? [] });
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

/**
 * Owner: deletes the plan for all (the server sends its entries as deleted). A plan the server never
 * confirmed (created offline, `localOnly`) takes its entries along on the device: the server never gets
 * that plan, its entries would wait for it forever. Entries of a synced plan stay to the server (a
 * refused deletion, e.g. a conflict, must not lose them).
 */
export async function removePlan(id) {
    const plan = await db.mealplans.findOne(id).exec();
    if (plan && localOnly(plan.toJSON())) await db.mealentries.find({ selector: { meal_plan_id: id } }).remove();
    await plan?.remove();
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

// ---- slots: several entries per meal of a day (and in «Vorgemerkt»), ordered by `position`

/** Fields a move changes, as they were (restoreEntries puts them back). */
const MOVED_FIELDS = ['state', 'date', 'meal', 'position'];

/** Writes the changes ({ id => patch }) and returns the fields they change as they were before. */
async function writeChanges(all, changes) {
    const before = [...changes.keys()].map((id) => {
        const entry = all.find((each) => each.id === id) ?? {};

        return { id, ...Object.fromEntries(MOVED_FIELDS.map((field) => [field, entry[field] ?? null])) };
    });
    for (const [id, patch] of changes) await patchEntry(id, patch);

    return before;
}

/**
 * Moves an entry into a meal of a day (`date`, `meal`) or into «Vorgemerkt» (`date` null) at `index` (default:
 * the end) and writes the new order of that slot (orderChanges: appending writes only the entry). Returns
 * the previous fields of the changed entries (undo: restoreEntries).
 *
 * @param {string} id
 * @param {{ date?: string|null, meal?: string|null, index?: number|null }} target
 */
export async function moveEntry(id, { date = null, meal = null, index = null } = {}) {
    const entry = entries().find((each) => each.id === id);
    if (!entry) return [];
    const all = planEntries(entry.meal_plan_id);
    const slot = date ? { date, meal: MEALS.includes(meal) ? meal : 'dinner' } : { date: null, meal: null };
    const same = sameSlot(slotOf(entry), slot);
    const others = slotEntries(all, slot).filter((each) => each.id !== id);
    const ids = others.map((each) => each.id);
    ids.splice(Math.max(0, Math.min(index ?? ids.length, ids.length)), 0, id);
    const changes = new Map(orderChanges([...others, entry], ids, nextEntryPosition(all), same ? [] : [id]).map(({ id: each, position }) => [each, { position }]));
    if (!same) changes.set(id, { ...(date ? scheduleChanges(slot.date, slot.meal) : unscheduleChanges()), ...changes.get(id) });

    return writeChanges(all, changes);
}

/** Moves an entry up (−1) or down (+1) within its slot; returns the previous fields (undo), [] at the edge. */
export async function shiftEntry(id, delta) {
    const entry = entries().find((each) => each.id === id);
    const slot = entry ? slotOf(entry) : null;
    if (!slot) return [];
    const all = planEntries(entry.meal_plan_id);
    const siblings = slotEntries(all, slot);
    const order = shiftedOrder(siblings.map((each) => each.id), id, delta);
    if (!order) return [];

    return writeChanges(all, new Map(orderChanges(siblings, order, nextEntryPosition(all)).map(({ id: each, position }) => [each, { position }])));
}

/** Writes the order `ids` of a slot of the plan (dragging the rows of «Vorgemerkt»); returns the previous fields. */
export async function orderSlot(planId, slot, ids) {
    const all = planEntries(planId);
    const siblings = slotEntries(all, slot);

    return writeChanges(all, new Map(orderChanges(siblings, ids, nextEntryPosition(all)).map(({ id, position }) => [id, { position }])));
}

/** Undo of moveEntry/shiftEntry/orderSlot: the fields as they were (entries removed meanwhile are skipped). */
export async function restoreEntries(before) {
    for (const { id, ...fields } of before ?? []) await patchEntry(id, fields);
}

// ---- the planner (plan sheet) writes into the plan

/**
 * Open entry (bookmarked, or scheduled from today on and not on a list) of a planner recipe in the plan:
 * same saved recipe or same planner key.
 */
export function openRecipeEntry(planId, recipe) {
    return openEntryOf(entries(), planId, recipe, localDate());
}

/**
 * Plan sheet of the planner: writes the recipe's entry (`id`: the open entry of the recipe, patched, or a
 * new one) with the outcome of the sheet (planner-state.js sheetOutcome).
 */
export async function writeRecipeEntry(planId, id, fields) {
    const existing = entries().find((entry) => entry.id === id);
    if (!existing) {
        await insertEntry(planId, { ...fields, id });
        return;
    }
    // Into another slot: at its end, like a new entry.
    const slot = slotOf({ ...existing, ...fields });
    const moved = slot && !sameSlot(slotOf(existing), slot);
    await patchEntry(id, moved ? { ...fields, position: nextEntryPosition(planEntries(planId)) } : fields);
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
