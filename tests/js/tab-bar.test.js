import { describe, expect, it } from 'vitest';
import { isTextEntry, KEYBOARD_MIN_HEIGHT, keyboardOpen, keyboardShown, viewportShrunk } from '../../resources/js/tab-bar.js';

describe('isTextEntry', () => {
    it('counts text inputs, textareas and content editable elements', () => {
        for (const type of ['text', 'search', 'email', 'number', 'password', 'tel', 'url', undefined]) {
            expect(isTextEntry({ tagName: 'INPUT', type })).toBe(true);
        }
        expect(isTextEntry({ tagName: 'textarea' })).toBe(true);
        expect(isTextEntry({ tagName: 'DIV', isContentEditable: true })).toBe(true);
    });

    it('leaves out buttons, checkboxes, files, selects, read only and disabled fields', () => {
        for (const type of ['checkbox', 'radio', 'file', 'button', 'submit', 'range']) {
            expect(isTextEntry({ tagName: 'INPUT', type })).toBe(false);
        }
        expect(isTextEntry({ tagName: 'SELECT' })).toBe(false);
        expect(isTextEntry({ tagName: 'BUTTON' })).toBe(false);
        expect(isTextEntry({ tagName: 'INPUT', type: 'text', readOnly: true })).toBe(false);
        expect(isTextEntry({ tagName: 'TEXTAREA', disabled: true })).toBe(false);
        expect(isTextEntry(null)).toBe(false);
    });
});

describe('keyboardOpen', () => {
    it('is open with a focused text field on a touch device', () => {
        expect(keyboardOpen({ textFocused: true, coarse: true, viewportHeight: 800, windowHeight: 800 })).toBe(true);
        expect(keyboardOpen({ textFocused: false, coarse: true, viewportHeight: 400, windowHeight: 800 })).toBe(false);
    });

    it('with a fine pointer only when the visual viewport shrank', () => {
        expect(keyboardOpen({ textFocused: true, coarse: false, viewportHeight: 800, windowHeight: 800 })).toBe(false);
        expect(keyboardOpen({ textFocused: true, coarse: false, viewportHeight: 800 - KEYBOARD_MIN_HEIGHT, windowHeight: 800 })).toBe(true);
        expect(keyboardOpen({ textFocused: true, coarse: false, viewportHeight: 790, windowHeight: 800 })).toBe(false);
        expect(keyboardOpen({ textFocused: true, coarse: false, viewportHeight: null, windowHeight: 800 })).toBe(false);
    });
});

// The search fields' ✕ (search-field.js) hides only while the keyboard is really shown.
describe('keyboardShown', () => {
    const phone = { textFocused: true, coarse: true, windowHeight: 800 };

    it('needs a focused field and a shrunk visual viewport', () => {
        expect(keyboardShown({ ...phone, viewportHeight: 450 })).toBe(true);
        expect(keyboardShown({ ...phone, textFocused: false, viewportHeight: 450 })).toBe(false);
        // Android: the keyboard closed with back, the field keeps the focus.
        expect(keyboardShown({ ...phone, viewportHeight: 800 })).toBe(false);
        // Desktop: focused, nothing shrinks.
        expect(keyboardShown({ textFocused: true, coarse: false, viewportHeight: 800, windowHeight: 800 })).toBe(false);
    });

    it('counts a field just focused on a touch device as shown until the viewport was measured', () => {
        expect(keyboardShown({ ...phone, viewportHeight: 800, settled: false })).toBe(true);
        // A small step of the sliding keyboard is no keyboard yet, but the field was just focused.
        expect(keyboardShown({ ...phone, viewportHeight: 760, settled: false })).toBe(true);
        expect(keyboardShown({ textFocused: true, coarse: false, viewportHeight: 800, windowHeight: 800, settled: false })).toBe(false);
    });

    it('without the visual viewport API: shown on touch devices while focused', () => {
        expect(keyboardShown({ ...phone, viewportHeight: null })).toBe(true);
        expect(keyboardShown({ textFocused: true, coarse: false, viewportHeight: null, windowHeight: 800 })).toBe(false);
    });

    it('is stricter than keyboardOpen (which hides the tab bar as soon as a field is focused on touch)', () => {
        const closed = { ...phone, viewportHeight: 800 };
        expect(keyboardOpen(closed)).toBe(true);
        expect(keyboardShown(closed)).toBe(false);
        expect(viewportShrunk(800 - KEYBOARD_MIN_HEIGHT, 800)).toBe(true);
        expect(viewportShrunk(null, 800)).toBe(false);
    });
});
