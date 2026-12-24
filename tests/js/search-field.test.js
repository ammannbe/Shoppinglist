import { describe, expect, it } from 'vitest';
import { clearSearchInput, searchClearShown, searchFieldArea } from '../../resources/js/search-field.js';
import { keyboardShown } from '../../resources/js/tab-bar.js';

/** A search input as far as the ✕ uses it: value, input events, focus. */
function fakeInput(value) {
    const input = new EventTarget();
    input.value = value;
    input.focused = false;
    input.events = [];
    input.addEventListener('input', (event) => input.events.push([event.type, event.bubbles, input.value]));
    input.focus = () => { input.focused = true; };

    return input;
}

describe('search field ✕', () => {
    it('shows with a value while the keyboard is not shown', () => {
        expect(searchClearShown('milch', false)).toBe(true);
        expect(searchClearShown('', false)).toBe(false);
        expect(searchClearShown(null, false)).toBe(false);
        expect(searchClearShown(undefined, false)).toBe(false);
        // A space is a value (the field is not empty).
        expect(searchClearShown(' ', false)).toBe(true);
        expect(searchClearShown('milch', true)).toBe(false);
    });

    it('follows the keyboard: hidden while typing on a phone, back when it closes or the field is left', () => {
        const phone = { coarse: true, windowHeight: 800 };
        const shown = (state) => searchClearShown('milch', keyboardShown({ ...phone, ...state }));
        expect(shown({ textFocused: true, viewportHeight: 450 })).toBe(false);
        expect(shown({ textFocused: true, viewportHeight: 800, settled: false })).toBe(false);
        expect(shown({ textFocused: true, viewportHeight: 800 })).toBe(true);
        expect(shown({ textFocused: false, viewportHeight: 800 })).toBe(true);
        // Desktop: also while focused.
        expect(searchClearShown('milch', keyboardShown({ textFocused: true, coarse: false, viewportHeight: 800, windowHeight: 800 }))).toBe(true);
    });

    it('empties the field with an input event (x-model and the filters update) and leaves the focus alone', () => {
        const input = fakeInput('milch');
        expect(clearSearchInput(input)).toBe(true);
        expect(input.value).toBe('');
        expect(input.events).toEqual([['input', true, '']]);
        expect(input.focused).toBe(false);
        // Nothing to clear: no event.
        expect(clearSearchInput(input)).toBe(false);
        expect(input.events).toHaveLength(1);
        expect(clearSearchInput(null)).toBe(false);
    });

    it('a keyboard activation of the ✕ (which then goes away) moves the focus into the field', () => {
        const input = fakeInput('milch');
        clearSearchInput(input, { keyboard: true });
        expect(input.focused).toBe(true);
    });

    it('the root mixin finds the field of the ✕ and uses the keyboard state', () => {
        const input = fakeInput('eier');
        const wrapper = { querySelector: (selector) => (selector === 'input' ? input : null) };
        const button = { closest: (selector) => (selector === '[data-search-field]' ? wrapper : null) };
        const area = searchFieldArea();
        expect(area.searchClearShown('eier')).toBe(true);
        area.keyboardShown = true;
        expect(area.searchClearShown('eier')).toBe(false);
        area.clearSearch({ currentTarget: button, detail: 1 });
        expect(input.value).toBe('');
        expect(input.focused).toBe(false);
    });
});
