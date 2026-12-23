// Icon button with a small dropdown (<x-header-popover>): «Filtern» and «Sortieren» in the row of the view switcher
// (lists tab: one list; Vorrat: one place). Menu button pattern: the button has `aria-haspopup="menu"` and
// `aria-expanded`, the panel `role="menu"` with `menuitemradio` / `menuitemcheckbox` / `menuitem` entries. Opening
// focuses the checked entry (else the first); ↑/↓ move (wrapping), Home/End jump, Tab and a tap outside close,
// Escape closes and puts the focus back on the button. A dot on the icon shows a choice that differs from the default;
// every panel ends with a reset entry. Tested in tests/js/header-popover.test.js.

/** Default item sort of a list or place (shopping_lists.item_sort): «Eigene» (manual order). */
export const DEFAULT_ITEM_SORT = 'manual';

/**
 * Index of the entry to focus after a key, null for other keys. Wraps at both ends.
 *
 * @param {number} current focused entry (-1: none)
 * @param {string} key KeyboardEvent.key
 * @param {number} count number of enabled entries
 */
export function menuIndex(current, key, count) {
    if (count < 1) return null;
    if (key === 'ArrowDown') return current < 0 ? 0 : (current + 1) % count;
    if (key === 'ArrowUp') return current < 0 ? count - 1 : (current - 1 + count) % count;
    if (key === 'Home') return 0;
    if (key === 'End') return count - 1;

    return null;
}

/** Whether the sort differs from the default (dot on the icon). */
export function sortChanged(sort) {
    return Boolean(sort) && sort !== DEFAULT_ITEM_SORT;
}

/** Whether a filter is set (dot on the icon). */
export function filterActive(filter) {
    return Array.isArray(filter) && filter.length > 0;
}

/** Entries of a panel that can take the focus (enabled, shown). */
function entries(panel) {
    return [...(panel?.querySelectorAll('[role^="menuitem"]') ?? [])]
        .filter((entry) => entry.getAttribute('aria-disabled') !== 'true' && !entry.disabled && entry.getClientRects().length > 0);
}

/** Alpine component of `<x-header-popover>` (refs `trigger` and `panel`). */
export function headerPopover() {
    return {
        open: false,

        toggle() {
            if (this.open) this.close(true);
            else this.show();
        },
        /** Opens and focuses the checked entry (or the first, `index`). */
        show(index = null) {
            this.open = true;
            this.$nextTick(() => {
                // Closed again meanwhile (Escape right after the tap): keep the focus where close() put it.
                if (!this.open) return;
                const list = entries(this.$refs.panel);
                const checked = list.findIndex((entry) => entry.getAttribute('aria-checked') === 'true');
                list[index ?? (checked >= 0 ? checked : 0)]?.focus();
            });
        },
        /** Closes; `refocus` puts the focus back on the button (Escape, a choice that closes it). */
        close(refocus = false) {
            if (!this.open) return;
            this.open = false;
            if (refocus) this.$refs.trigger?.focus();
        },
        keydown(event) {
            if (event.key === 'Tab') {
                this.close();
                return;
            }
            const list = entries(this.$refs.panel);
            const next = menuIndex(list.indexOf(event.target), event.key, list.length);
            if (next === null) return;
            event.preventDefault();
            list[next].focus();
        },
    };
}
