// Width of the suggestion lists (<x-suggestions>, suggest.js): the surrounding box, not only the field.
// Without Alpine, so the pure part is tested in tests/js/suggest-width.test.js.

/** Gap a suggestion list keeps to the window edges (px), like the dialogs and the composer card. */
export const SUGGEST_EDGE_GAP = 8;

/**
 * Horizontal insets (CSS `left`/`right`, px, relative to the field's wrapper) that let a suggestion list span the
 * content box of the surrounding box instead of only its field: never narrower than the field, never closer to the
 * window edges than `gap`. Without a box the list keeps the field's width. Rects in viewport coordinates, so it works
 * the same in both writing directions.
 *
 * @param {{left: number, right: number}} field the wrapper the list is positioned in
 * @param {{left: number, right: number}|null} box content box of the surrounding dialog, card or form
 * @param {number} viewportWidth
 */
export function suggestionInsets(field, box, viewportWidth, gap = SUGGEST_EDGE_GAP) {
    if (!box) return { left: 0, right: 0 };
    const start = Math.max(box.left, gap);
    const end = Math.min(box.right, viewportWidth - gap);

    return { left: Math.min(0, Math.round(start - field.left)) || 0, right: Math.min(0, Math.round(field.right - end)) || 0 };
}

/** The box a suggestion list spans: an element marked `data-suggest-box`, the composer card or the dialog. */
const SUGGEST_BOX = '[data-suggest-box], .composer-card, dialog';

/** Content box (inside border and padding) of an element in viewport coordinates. */
function contentEdges(element) {
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    const inset = (side) => (parseFloat(style[`border${side}Width`]) || 0) + (parseFloat(style[`padding${side}`]) || 0);

    return { left: rect.left + inset('Left'), right: rect.right - inset('Right') };
}

/** Stretches a suggestion list (`<x-suggestions>`) to the surrounding box; run when it opens and on resize. */
export function fitSuggestions(list) {
    const field = list?.parentElement;
    if (!field) return;
    const box = field.closest(SUGGEST_BOX);
    const { left, right } = suggestionInsets(field.getBoundingClientRect(), box ? contentEdges(box) : null, document.documentElement.clientWidth);
    list.style.left = `${left}px`;
    list.style.right = `${right}px`;
}
