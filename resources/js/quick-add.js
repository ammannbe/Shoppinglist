// Quick add composer (<x-quick-add>, quick-add-area.js): pure rules and the small DOM helpers that keep the composer
// on top of the on-screen keyboard and the keyboard open while adding. Tested in tests/js/quick-add.test.js.
//
// The keyboard: iOS Safari and Android Chrome (since 108, `resizes-visual`) keep the layout viewport when the
// keyboard opens and only shrink the visual viewport, so a `position: fixed; bottom: 0` element ends up behind the
// keyboard. The composer moves up by the part of the layout viewport the visual viewport no longer shows below it
// (`keyboardInset`), updated on the visual viewport's resize and scroll (iOS pans it). Without `visualViewport` (old
// browsers) the inset stays 0: the browser then resizes the window itself or scrolls the focused field into view.

/** Last list (lists tab) resp. place (Vorrat) something was added to with the composer (device only). */
export const LIST_TARGET_KEY = 'shoppinglist.quick-add-list';
export const PLACE_TARGET_KEY = 'shoppinglist.quick-add-place';

/** How long the confirmation («Milch zu «Wocheneinkauf» hinzugefügt») stays (ms). */
export const CONFIRM_DELAY = 2500;

/**
 * Pixels the composer has to rise from the bottom of the window to sit right on top of the on-screen keyboard:
 * the part of the layout viewport below the visible one. 0 without the visual viewport API or with the keyboard closed.
 *
 * @param {object} state
 * @param {number} state.windowHeight window.innerHeight (layout viewport)
 * @param {number|null} [state.viewportHeight] visualViewport.height, null without the API
 * @param {number} [state.viewportTop] visualViewport.offsetTop (iOS pans the visual viewport when focusing)
 */
export function keyboardInset({ windowHeight, viewportHeight = null, viewportTop = 0 }) {
    if (viewportHeight === null || !windowHeight) return 0;

    return Math.max(0, Math.round(windowHeight - viewportHeight - (viewportTop || 0)));
}

/**
 * The list the composer adds to: the fixed one (a list or place shown alone, or the section whose «+» opened it),
 * else the one used last with the composer (still there), else the list of the newest item (ids are UUID v7, so the
 * largest id is the latest addition), else the first list. Never a list that is not offered.
 *
 * @param {object} state
 * @param {{ id: string }[]} state.targets lists/places offered, in the shown order
 * @param {string|null} [state.fixed]
 * @param {string|null} [state.remembered] LIST_TARGET_KEY / PLACE_TARGET_KEY
 * @param {{ id: string, shopping_list_id: string }[]} [state.items] items of the offered lists
 * @returns {string|null}
 */
export function defaultTarget({ targets, fixed = null, remembered = null, items = [] }) {
    const ids = new Set(targets.map((target) => target.id));
    if (fixed && ids.has(fixed)) return fixed;
    if (remembered && ids.has(remembered)) return remembered;
    let latest = null;
    for (const item of items) {
        if (ids.has(item.shopping_list_id) && (latest === null || String(item.id) > String(latest.id))) latest = item;
    }

    return latest?.shopping_list_id ?? targets[0]?.id ?? null;
}

/**
 * Whether the composer closes after its field lost the focus: only when the focus left the composer, nothing is
 * typed and no question («ist schon auf der Liste») waits. With text it stays (docked at the bottom, keyboard closed).
 *
 * @param {object} state
 * @param {string} state.text typed text
 * @param {boolean} state.insideComposer the focus is still inside the composer (target select, buttons)
 * @param {boolean} [state.pending] a question waits for an answer
 */
export function closesOnBlur({ text, insideComposer, pending = false }) {
    return !insideComposer && !pending && String(text ?? '').trim() === '';
}

/**
 * Shows the composer and focuses its field in the same task: iOS opens the keyboard only for a focus inside the
 * user's tap, so this must run synchronously in the click handler (no $nextTick, no x-show round trip).
 *
 * @param {{ open: boolean, show: () => void }} dialog the composer (<dialog>, non-modal)
 * @param {{ focus: (options?: object) => void }|null} input
 */
export function revealAndFocus(dialog, input) {
    if (!dialog.open) dialog.show();
    input?.focus({ preventScroll: true });
}

/**
 * Puts the focus back into the field (after an Alpine update or a tap on a button of the composer) without scrolling.
 * The focus normally never leaves: the composer's buttons prevent `pointerdown`/`mousedown`, so the keyboard stays.
 *
 * @param {{ focus: (options?: object) => void }|null} input
 * @param {{ activeElement: unknown }} [doc]
 */
export function refocus(input, doc = globalThis.document) {
    if (input && doc?.activeElement !== input) input.focus({ preventScroll: true });
}

/**
 * Follows the visual viewport while the composer is open: `onChange(inset, height)` with the keyboard inset and the
 * visible height (room for the suggestions), right away and on resize/scroll. Returns a function that stops it.
 *
 * @param {Window} win
 * @param {(inset: number, height: number) => void} onChange
 */
export function watchViewport(win, onChange) {
    const viewport = win.visualViewport ?? null;
    const update = () => onChange(
        keyboardInset({ windowHeight: win.innerHeight, viewportHeight: viewport?.height ?? null, viewportTop: viewport?.offsetTop ?? 0 }),
        viewport?.height ?? win.innerHeight,
    );
    update();
    viewport?.addEventListener('resize', update);
    viewport?.addEventListener('scroll', update);
    win.addEventListener('resize', update);

    return () => {
        viewport?.removeEventListener('resize', update);
        viewport?.removeEventListener('scroll', update);
        win.removeEventListener('resize', update);
    };
}
