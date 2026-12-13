import { describe, expect, it } from 'vitest';
import { isTextEntry, KEYBOARD_MIN_HEIGHT, keyboardOpen } from '../../resources/js/tab-bar.js';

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
