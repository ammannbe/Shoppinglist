import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_ITEM_SORT, filterActive, headerPopover, menuIndex, sortChanged } from '../../resources/js/header-popover.js';

describe('menuIndex', () => {
    it('moves with the arrows and wraps at both ends', () => {
        expect(menuIndex(0, 'ArrowDown', 3)).toBe(1);
        expect(menuIndex(2, 'ArrowDown', 3)).toBe(0);
        expect(menuIndex(0, 'ArrowUp', 3)).toBe(2);
        expect(menuIndex(1, 'ArrowUp', 3)).toBe(0);
    });

    it('starts at the first (down) or last (up) entry without a focused one, Home/End jump', () => {
        expect(menuIndex(-1, 'ArrowDown', 3)).toBe(0);
        expect(menuIndex(-1, 'ArrowUp', 3)).toBe(2);
        expect(menuIndex(1, 'Home', 3)).toBe(0);
        expect(menuIndex(1, 'End', 3)).toBe(2);
    });

    it('ignores other keys and empty menus', () => {
        expect(menuIndex(0, 'Enter', 3)).toBe(null);
        expect(menuIndex(0, 'a', 3)).toBe(null);
        expect(menuIndex(-1, 'ArrowDown', 0)).toBe(null);
    });
});

describe('indicator', () => {
    it('shows a sort other than «Eigene» and any filter', () => {
        expect(DEFAULT_ITEM_SORT).toBe('manual');
        expect(sortChanged('manual')).toBe(false);
        expect(sortChanged(undefined)).toBe(false);
        expect(sortChanged('category')).toBe(true);
        expect(filterActive([])).toBe(false);
        expect(filterActive(null)).toBe(false);
        expect(filterActive(['M'])).toBe(true);
    });
});

describe('headerPopover component', () => {
    function entry(attributes = {}) {
        return {
            focus: vi.fn(),
            getAttribute: (name) => attributes[name] ?? null,
            getClientRects: () => (attributes.hidden ? [] : [{}]),
            disabled: false,
        };
    }

    function make(entries) {
        const popover = headerPopover();
        const trigger = { focus: vi.fn() };
        popover.$refs = { trigger, panel: { querySelectorAll: () => entries } };
        popover.$nextTick = (fn) => fn();

        return { popover, trigger };
    }

    it('opens on the checked entry, closes on a second tap and gives the focus back', () => {
        const items = [entry(), entry({ 'aria-checked': 'true' }), entry()];
        const { popover, trigger } = make(items);
        popover.toggle();
        expect(popover.open).toBe(true);
        expect(items[1].focus).toHaveBeenCalled();
        popover.toggle();
        expect(popover.open).toBe(false);
        expect(trigger.focus).toHaveBeenCalled();
    });

    it('opens on the first entry without a checked one, ↓ on the button opens on the first', () => {
        const items = [entry(), entry()];
        const { popover } = make(items);
        popover.show(0);
        expect(items[0].focus).toHaveBeenCalled();
    });

    it('moves between the enabled entries with the keys, skips disabled and hidden ones', () => {
        const items = [entry(), entry({ 'aria-disabled': 'true' }), entry({ hidden: true }), entry()];
        const { popover } = make(items);
        popover.open = true;
        const event = { key: 'ArrowDown', target: items[0], preventDefault: vi.fn() };
        popover.keydown(event);
        expect(event.preventDefault).toHaveBeenCalled();
        expect(items[3].focus).toHaveBeenCalled();
        popover.keydown({ key: 'ArrowDown', target: items[3], preventDefault: () => {} });
        expect(items[0].focus).toHaveBeenCalledTimes(1);
    });

    it('Tab closes without moving the focus back, closing twice does nothing', () => {
        const { popover, trigger } = make([entry()]);
        popover.open = true;
        popover.keydown({ key: 'Tab', target: null, preventDefault: () => {} });
        expect(popover.open).toBe(false);
        expect(trigger.focus).not.toHaveBeenCalled();
        popover.close(true);
        expect(trigger.focus).not.toHaveBeenCalled();
    });

    it('does not steal the focus when it was closed before the entries were focused', () => {
        const items = [entry()];
        const popover = headerPopover();
        let later = null;
        popover.$refs = { trigger: { focus: vi.fn() }, panel: { querySelectorAll: () => items } };
        popover.$nextTick = (fn) => { later = fn; };
        popover.show();
        popover.close(true);
        later();
        expect(items[0].focus).not.toHaveBeenCalled();
    });
});
