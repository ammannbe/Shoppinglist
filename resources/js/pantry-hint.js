// «Nachkaufen?» hint of the Vorrat (pantry-area.js, app.js `toggle`): ticking an item of a place as used up shows
// «<name> aufgebraucht.» above the tab bar with «Nachkaufen» and «Rückgängig» for about 6 s. It is the undo toast
// (undo.js) with a second action, so a new tick (or any other undoable action) replaces it and it works offline.
// «Nachkaufen» runs the restock row action (requestRestock: the last used or only shopping list, otherwise the dialog;
// undoable), «Rückgängig» unticks the item. Nothing happens on its own.

/** How long the hint stays (ms). */
export const HINT_DELAY = 6000;

/** Key of the hint of an item in the undo store. */
export const hintKey = (id) => `used-up:${id}`;

/** Ticking `item` (done before the tick: `wasDone`) shows the hint: a pantry item ticked as used up. */
export function showsUsedUpHint({ wasDone, inPantry }) {
    return Boolean(inPantry) && !wasDone;
}

/**
 * Shows the hint for an item ticked as used up (replaces the toast shown).
 *
 * @param {object} undo the undo store (undo.js)
 * @param {{ id: string }} item
 * @param {{ message: string, restockLabel: string, restock: () => void, untick: () => unknown }} options
 */
export function showUsedUpHint(undo, item, { message, restockLabel, restock, untick }) {
    undo.schedule([], message, async () => {}, untick, {
        action: { label: restockLabel, run: restock },
        delay: HINT_DELAY,
        key: hintKey(item.id),
    });
}

/** The item was unticked meanwhile (another tap on the check): its hint goes. */
export function dismissUsedUpHint(undo, id) {
    undo.dismiss(hintKey(id));
}
