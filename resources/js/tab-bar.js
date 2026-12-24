// Floating tab bar at the bottom (app.blade.php `[data-tab-bar]`, pure rules, tested in tests/js/tab-bar.test.js):
// hidden while the on-screen keyboard is open, so it does not sit on top of the keyboard or the focused field.
// The same detection (app.js `watchKeyboard`) tells the search fields when the keyboard is really shown
// (`keyboardShown`, <x-search-field>: their ✕ hides only then).

/** Input types that open no on-screen keyboard. */
const NO_KEYBOARD_TYPES = ['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit'];

/** Height (px) the visual viewport must lose against the window to count as an open keyboard. */
export const KEYBOARD_MIN_HEIGHT = 120;

/**
 * Whether an element takes text from the on-screen keyboard: text-like inputs, textareas and content
 * editable elements that are not read only or disabled.
 *
 * @param {{ tagName?: string, type?: string, readOnly?: boolean, disabled?: boolean, isContentEditable?: boolean }|null} element
 */
export function isTextEntry(element) {
    if (!element) return false;
    if (element.isContentEditable) return true;
    if (element.readOnly || element.disabled) return false;
    const tag = String(element.tagName ?? '').toUpperCase();
    if (tag === 'TEXTAREA') return true;

    return tag === 'INPUT' && !NO_KEYBOARD_TYPES.includes(String(element.type ?? 'text').toLowerCase());
}

/**
 * The on-screen keyboard is (probably) open: a text field has the focus on a touch device, or the visual
 * viewport is clearly lower than the window (the keyboard covers the rest; also a hardware-keyboard-less
 * tablet with a fine pointer).
 *
 * @param {object} state
 * @param {boolean} state.textFocused a text field has the focus (isTextEntry of document.activeElement)
 * @param {boolean} state.coarse the primary pointer is coarse (phone, tablet)
 * @param {number|null} state.viewportHeight visualViewport.height, null without the API
 * @param {number} state.windowHeight window.innerHeight
 */
export function keyboardOpen({ textFocused, coarse, viewportHeight = null, windowHeight = 0 }) {
    if (!textFocused) return false;
    if (coarse) return true;

    return viewportShrunk(viewportHeight, windowHeight);
}

/** The visual viewport is clearly lower than the window (the keyboard covers the rest); false without the API. */
export function viewportShrunk(viewportHeight, windowHeight) {
    return viewportHeight !== null && windowHeight - viewportHeight >= KEYBOARD_MIN_HEIGHT;
}

/**
 * The on-screen keyboard is shown, stricter than `keyboardOpen`: a text field has the focus and the visual viewport
 * is clearly lower than the window. On a touch device a field just focused counts as shown until the viewport was
 * measured (`settled`: it shrank since the focus, or a moment passed), so nothing flashes while the keyboard slides
 * in; a keyboard closed with the field still focused (Android back) then counts as hidden. Without the API a focused
 * field on a touch device counts as shown.
 *
 * @param {object} state the state of `keyboardOpen` plus
 * @param {boolean} [state.settled] the visual viewport shrank (or a moment passed) since the focus moved
 */
export function keyboardShown({ textFocused, coarse, viewportHeight = null, windowHeight = 0, settled = true }) {
    if (!textFocused) return false;
    if (viewportHeight === null) return Boolean(coarse);
    if (viewportShrunk(viewportHeight, windowHeight)) return true;

    return Boolean(coarse) && !settled;
}
