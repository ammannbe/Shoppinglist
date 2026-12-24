// «Erledigt» hint of the shopping lists (app.js `toggle`, «Alle Listen» and a list shown alone): ticking an item off
// shows «Milch erledigt.» above the tab bar with «In den Vorrat» and «Rückgängig» for about 6 s, like the Vorrat's
// «Nachkaufen?» hint (pantry-hint.js). It is the undo toast (undo.js) with a second action, so any other undoable
// action replaces it and it works offline. Ticking more items while it shows groups them («3 Artikel erledigt.»,
// the 6 s start again): «In den Vorrat» moves all of them into the pantry and off the shopping list (pantry-area.js
// `storeBought` → checkoff-move.js: the item's usual place, else the last used or only place, else asked; the next
// toast's «Rückgängig» restores both), «Rückgängig» unticks all of them. Unticking an item takes it out
// of the group (the last one closes the hint). Nothing happens on its own. Tested in tests/js/checkoff-hint.test.js.

/** How long the hint stays (ms), the same as the Vorrat's hint. */
export const CHECKOFF_DELAY = 6000;

/** Key of the hint in the undo store (one hint for all lists, it groups). */
export const CHECKOFF_KEY = 'checked-off';

/** Key of the toast after «In den Vorrat» (pantry-area.js `storeBought`, with «Rückgängig»). */
export const STORED_KEY = 'stored';

/** Opening the quick add composer closes both hints (the change stays): the toast would sit on the composer. */
export function dismissCheckoffHints(undo) {
    undo.dismiss(CHECKOFF_KEY);
    undo.dismiss(STORED_KEY);
}

/** Ticking an item (`wasDone`: done before the tick) of a shopping list shows the hint; places have their own one. */
export function showsCheckoffHint({ wasDone, inPantry }) {
    return !wasDone && !inPantry;
}

/** Items of the hint shown now (oldest first), [] without it. */
export function checkoffItems(undo) {
    return undo.toast?.key === CHECKOFF_KEY ? undo.toast.data?.items ?? [] : [];
}

/** The group after ticking `item`: the items of the hint shown plus this one (once, as plain values). */
export function checkoffBatch(undo, item) {
    const plain = { id: item.id, name: item.name, amount: item.amount ?? null, unit: item.unit ?? null, image: item.image ?? null, shopping_list_id: item.shopping_list_id };

    return [...checkoffItems(undo).filter((each) => each.id !== item.id), plain];
}

/** Text of the hint: the name of a single item, otherwise the count. */
export function checkoffMessage(items, t) {
    return items.length === 1 ? t(':name done.', { name: items[0].name }) : t(':count items done.', { count: items.length });
}

/**
 * Shows the hint for `items` (replaces the toast shown, also an earlier hint: pass the whole group, checkoffBatch).
 *
 * @param {object} undo the undo store (undo.js)
 * @param {object[]} items the ticked items of the group
 * @param {{ t: Function, storeLabel: string, store: (items: object[]) => unknown, untick: (items: object[]) => unknown }} options
 */
export function showCheckoffHint(undo, items, { t, storeLabel, store, untick }) {
    if (!items.length) {
        undo.dismiss(CHECKOFF_KEY);
        return;
    }
    undo.schedule([], checkoffMessage(items, t), async () => {}, () => untick(items), {
        action: { label: storeLabel, run: () => store(items) },
        delay: CHECKOFF_DELAY,
        key: CHECKOFF_KEY,
        data: { items },
    });
}

/**
 * The item was unticked meanwhile (another tap on its check): it leaves the group, the hint stays for the others
 * (with their time again) or goes with the last one. Other toasts are left alone.
 */
export function dropFromCheckoffHint(undo, id, options) {
    const items = checkoffItems(undo);
    if (!items.some((each) => each.id === id)) return;
    showCheckoffHint(undo, items.filter((each) => each.id !== id), options);
}
