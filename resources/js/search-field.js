// Search fields (<x-search-field>, resources/views/components/search-field.blade.php; tested in
// tests/js/search-field.test.js): a ✕ at the end of the field while it has a value and the on-screen keyboard is not
// shown (tab-bar.js `keyboardShown`, kept up to date by app.js `watchKeyboard`); with the keyboard up the field stays
// uncluttered (the keyboard has its own clear key). Tapping the ✕ empties the field with an `input` event, so x-model
// and the filters (@input) update as if typed, and leaves the focus as it was: the button prevents pointerdown, so no
// keyboard opens and an open one stays; only a keyboard activation (Enter/Space on the focused ✕, which then goes
// away) moves the focus into the field. Mixed into the root component (`searchFieldArea`), so the component needs no
// x-data of its own (x-ref and the scope of the page stay untouched).

/** The ✕ shows: the field has a value and the keyboard is not shown. */
export function searchClearShown(value, keyboardShown) {
    return String(value ?? '') !== '' && !keyboardShown;
}

/**
 * Empties a search field like typing would (x-model and @input listeners see an `input` event). The focus stays
 * unless `keyboard` (the ✕ was activated by the keyboard and disappears): then the field gets it.
 *
 * @returns {boolean} whether the field had a value
 */
export function clearSearchInput(input, { keyboard = false } = {}) {
    if (!input || input.value === '') return false;
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    if (keyboard) input.focus({ preventScroll: true });

    return true;
}

/** Root component mixin: `keyboardShown` is set by app.js `watchKeyboard` (tab-bar.js). */
export function searchFieldArea() {
    return {
        // The on-screen keyboard is shown (tab-bar.js keyboardShown): the ✕ of the search fields hides.
        keyboardShown: false,

        searchClearShown(value) {
            return searchClearShown(value, this.keyboardShown);
        },

        /** Click on the ✕ of a search field (detail 0 = activated by the keyboard). */
        clearSearch(event) {
            const input = event.currentTarget.closest('[data-search-field]')?.querySelector('input');
            clearSearchInput(input, { keyboard: event.detail === 0 });
        },
    };
}
