// Floating tab bar at the bottom (app.blade.php `[data-tab-bar]`, pure rules, tested in tests/js/tab-bar.test.js):
// hidden while the on-screen keyboard is open, so it does not sit on top of the keyboard or the focused field.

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

    return viewportHeight !== null && windowHeight - viewportHeight >= KEYBOARD_MIN_HEIGHT;
}
