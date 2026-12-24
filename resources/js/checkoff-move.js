// «In den Vorrat» of the shopping lists' «Erledigt» hint (checkoff-hint.js) MOVES the ticked items: they are stored
// in the pantry (pantry.js `storePlan`/`storeActions`, like «Einlagern» of the Vorrat scan) and leave the shopping
// list. The list items go the app's usual way of deleting (undo.js): hidden at once, the RxDB remove (a tombstone,
// synced like any deletion to every member's device) runs when the toast ««Milch» in «Kühlschrank» eingeräumt» goes
// (or the app is hidden). Its «Rückgängig» restores both: the pantry items as before (merged amounts, reopened used up
// ones, new ones removed) and the list items, which were never touched (done or not, position, amount, category,
// shops stay as they are). Items are read again right before writing (another member may have deleted, unticked or
// changed them meanwhile): gone, no longer done or no longer on a shopping list = skipped, the current values are
// stored. Pure apart from the callbacks, tested in tests/js/checkoff-move.test.js; pantry-area.js `storeBought`.

import { STORED_KEY } from './checkoff-hint.js';
import { storeActions, storePlan } from './pantry.js';

/**
 * The bought items as stored now (plain values, current name/amount/unit/photo), without the ones another member
 * deleted, unticked or moved off the shopping lists meanwhile. Keeps the order.
 *
 * @param {object[]} bought items of the hint (at least `id`)
 * @param {(id: string) => Promise<object|null>} getItem the item from the database, null when gone
 * @param {(listId: string) => boolean} onShoppingList the list is a shopping list (not a place) the user has
 */
export async function currentBought(bought, getItem, onShoppingList) {
    const seen = new Set();
    const current = [];
    for (const item of bought) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        const now = await getItem(item.id);
        if (!now || !now.done || !onShoppingList(now.shopping_list_id)) continue;
        current.push({
            id: now.id, name: now.name, amount: now.amount ?? null, unit: now.unit ?? null, image: now.image ?? null,
            shopping_list_id: now.shopping_list_id,
        });
    }

    return current;
}

/**
 * Moves the bought items into the pantry and off their shopping lists, with one undoable toast.
 *
 * @param {object[]} bought the items of the hint
 * @param {object} deps
 * @param {object} deps.undo the undo store (undo.js)
 * @param {() => object[]} deps.places the places (pantry lists) in their order
 * @param {() => object[]} deps.pantryItems the items of all places (without hidden ones)
 * @param {() => string|null} deps.lastPlace the place used last (device), null without
 * @param {(names: string[]) => Promise<string|null>} deps.askPlace asks for a place, null = closed (skipped)
 * @param {(id: string) => Promise<object|null>} deps.getItem the item as stored now (plain), null when gone
 * @param {(listId: string) => boolean} deps.onShoppingList
 * @param {(listId: string, fields: object) => Promise<string>} deps.addItem returns the new id
 * @param {(id: string, patch: object) => Promise<void>} deps.updateItem
 * @param {(ids: string[]) => Promise<void>} deps.removeItems
 * @param {(placements: object[]) => string} deps.message text of the toast
 * @returns {Promise<{ moved: string[], actions: object[], added: string[] }|null>} null when nothing was moved
 */
export async function moveBoughtToPantry(bought, deps) {
    const { undo, places, pantryItems, lastPlace, askPlace, getItem, onShoppingList, addItem, updateItem, removeItems, message } = deps;
    let current = await currentBought(bought ?? [], getItem, onShoppingList);
    if (!current.length) return null;
    let placements = storePlan(current, { places: places(), pantryItems: pantryItems(), lastId: lastPlace() });
    const missing = placements.filter((placement) => !placement.placeId);
    if (missing.length) {
        const chosen = await askPlace(missing.map((placement) => placement.item.name));
        placements = placements
            .map((placement) => (placement.placeId ? placement : { ...placement, placeId: chosen }))
            .filter((placement) => placement.placeId);
        // The dialog may have been open a while: read again what is left.
        current = await currentBought(placements.map((placement) => placement.item), getItem, onShoppingList);
        const byId = new Map(current.map((item) => [item.id, item]));
        placements = placements.filter((placement) => byId.has(placement.item.id))
            .map((placement) => ({ ...placement, item: byId.get(placement.item.id) }));
    }
    if (!placements.length) return null;

    const actions = storeActions(placements, pantryItems());
    const updates = [];
    const added = [];
    for (const action of actions) {
        if (action.kind === 'add') {
            added.push(await addItem(action.placeId, action.fields));
        } else {
            await updateItem(action.id, action.patch);
            updates.push(action);
        }
    }
    const moved = placements.map((placement) => placement.item.id);
    undo.schedule(moved, message(placements), async () => {
        // Another member may have removed some meanwhile: remove only the ones still there.
        const still = [];
        for (const id of moved) if (await getItem(id)) still.push(id);
        if (still.length) await removeItems(still);
    }, async () => {
        for (const action of updates) await updateItem(action.id, action.before);
        if (added.length) await removeItems(added);
    }, { key: STORED_KEY });

    return { moved, actions, added };
}
