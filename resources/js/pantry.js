// Pantry (Vorrat): stored as shopping lists with `kind: 'pantry'`, so sharing, sync, undo and photos
// work the same. Each pantry list is a place («Ort», e.g. fridge, freezer) of the Vorrat area
// (#/pantry, pantry-area.js). Checked items are used up and stay on the list; "Restock" copies an item
// onto a shopping list. The week planner takes the open items of all places ("at home") and saves
// recognized ones into a place. Pure helpers, used by app.js, pantry-area.js and planner.js.

import { normalizeName, parseItemInput, sameName } from './helpers.js';

export const KINDS = ['shopping', 'pantry'];

export function isPantry(list) {
    return list?.kind === 'pantry';
}

/** Lists items can be bought on (lists without kind are shopping lists). */
export function shoppingLists(lists) {
    return lists.filter((list) => !isPantry(list));
}

/** Places of the Vorrat (pantry lists). */
export function pantryLists(lists) {
    return lists.filter(isPantry);
}

/**
 * The list a choice falls on without asking: the last used one if it still exists, the only one
 * if there is just one; otherwise the user picks one (`pick`), or none exists yet (`create`, never
 * created without asking).
 *
 * @param {object[]} lists lists to choose from
 * @param {string|null} lastId list used last time (device only)
 * @returns {{ action: 'add', list: object } | { action: 'pick' } | { action: 'create' }}
 */
export function chooseList(lists, lastId = null) {
    const last = lastId ? lists.find((list) => list.id === lastId) : null;
    if (last) return { action: 'add', list: last };
    if (lists.length === 1) return { action: 'add', list: lists[0] };

    return { action: lists.length ? 'pick' : 'create' };
}

/** Where "Restock" puts an item: a shopping list (`chooseList`, last one `shoppinglist.restock-list`). */
export function restockTarget(shopping, lastId = null) {
    return chooseList(shopping, lastId);
}

/** Where the planner's "Save to pantry" saves: a place (`chooseList`, last one `shoppinglist.pantry-place`). */
export function placeTarget(places, lastId = null) {
    return chooseList(places, lastId);
}

/** Fields of a pantry item copied onto a shopping list ("Restock"): the product with amount and photo. */
export function restockItem(item) {
    return { name: item.name, amount: item.amount ?? null, unit: item.unit ?? null, image: item.image ?? null };
}

/** Open (not used up) items of all places of the Vorrat, in the order of the places. */
export function openPantryItems(lists, items) {
    const order = new Map(pantryLists(lists).map((list, index) => [list.id, index]));

    return items
        .filter((item) => !item.done && order.has(item.shopping_list_id))
        .sort((a, b) => order.get(a.shopping_list_id) - order.get(b.shopping_list_id));
}

/** Whether an item name matches the search of the Vorrat: every word, case and accents ignored. */
export function nameMatches(name, query) {
    const words = normalizeName(query).split(' ').filter(Boolean);
    const text = normalizeName(name);

    return words.every((word) => text.includes(word));
}

/**
 * Sections of the Vorrat page: one per place with its open and used up items. With a search only
 * the matching items and only the places with a match.
 *
 * @param {object[]} places pantry lists in the order shown
 * @param {(listId: string) => object[]} itemsOf items of a list (sorted, without hidden ones)
 * @param {string} query search
 * @returns {{ place: object, open: object[], used: object[], openCount: number }[]}
 */
export function placeSections(places, itemsOf, query = '') {
    const searching = normalizeName(query) !== '';

    return places
        .map((place) => {
            const items = itemsOf(place.id);
            const shown = searching ? items.filter((item) => nameMatches(item.name, query)) : items;

            return {
                place,
                open: shown.filter((item) => !item.done),
                used: shown.filter((item) => item.done),
                openCount: items.filter((item) => !item.done).length,
            };
        })
        .filter((section) => !searching || section.open.length || section.used.length);
}

/** In a pantry no shops and recipe links are shown (the item keeps them). */
export function rowStores(pantry, item) {
    return pantry ? [] : item.stores ?? [];
}

export function rowRecipes(pantry, item) {
    return pantry ? [] : item.recipes ?? [];
}

/**
 * Week planner: the open (not used up) items of the Vorrat as entries of the step "At home"
 * ({ name, amount }: the amount as text like the ones read from photos).
 *
 * @param {object[]} items items of the places
 * @param {(item: object) => string} amountText formatted amount and unit ('' without)
 */
export function pantryEntries(items, amountText) {
    return items.filter((item) => !item.done).map((item) => ({ name: item.name, amount: amountText(item) || null }));
}

/**
 * Adds entries to the planner's pantry, selected; names already there (or twice in `entries`)
 * are skipped, case-insensitive.
 */
export function mergePantry(pantry, entries) {
    const known = new Set(pantry.map((item) => item.name.trim().toLowerCase()));
    const added = [];
    for (const entry of entries) {
        const key = entry.name.trim().toLowerCase();
        if (!key || known.has(key)) continue;
        known.add(key);
        added.push({ ...entry, name: entry.name.trim(), selected: true });
    }

    return [...pantry, ...added];
}

/**
 * Week planner → place ("Save to pantry"): new items for the entries not open there yet.
 * An amount like "500 g" becomes amount and unit, other texts ("half a pack") the note.
 *
 * @param {{ name: string, amount?: string|null }[]} entries
 * @param {object[]} items items of the place (used up ones may be added again)
 * @param {string[]} units known units
 * @returns {{ name: string, amount: number|null, unit: string|null, note: string|null }[]}
 */
export function pantryItemsToSave(entries, items, units = []) {
    const open = items.filter((item) => !item.done);
    const result = [];
    for (const entry of entries) {
        const name = entry.name.trim();
        if (!name || [...open, ...result].some((item) => sameName(item.name, name))) continue;
        const text = String(entry.amount ?? '').trim();
        const parsed = text ? parseItemInput(`${text} ${name}`, units) : null;
        if (parsed?.amount !== null && parsed?.amount !== undefined && sameName(parsed.name, name)) {
            result.push({ name, amount: parsed.amount, unit: parsed.unit, note: null });
        } else {
            result.push({ name, amount: null, unit: null, note: text ? text.slice(0, 255) : null });
        }
    }

    return result;
}
