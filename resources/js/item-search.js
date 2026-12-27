import { nameMatches } from './list-sections.js';
import { revealAndFocus, watchViewport } from './quick-add.js';

// Search inside one list (#/list/<id>) or one place (#/pantry/<id>): the magnifier left of the «+» of the quick add
// opens a compact search bar docked at the bottom (on top of the on-screen keyboard, like the composer); typing
// filters the items of the shown view live (every word, case and accents ignored, like the search of «Alle Listen» /
// «Alle Orte»; done (used up) matches are shown). ✕, Escape and back close it and clear the search; leaving the view
// too. «Alle Listen» / «Alle Orte» keep their search field on top of the sections (no magnifier there). Pure helpers
// are tested in tests/js/item-search.test.js; the mixin is spread into the root component (methods and plain state).

/** Route views with the magnifier: one list or one place (not «Alle …», which have their own field). */
export function itemSearchable(route) {
    return Boolean(route?.id) && ['list', 'pantry'].includes(route?.view);
}

/** Items matching the search (all of them without one). */
export function searchItems(items, query) {
    const text = String(query ?? '').trim();
    if (!text) return items;

    return items.filter((item) => nameMatches(item.name, text));
}

/** Whether a search is typed. */
export function itemSearching(query) {
    return String(query ?? '').trim() !== '';
}

/** Root component mixin (spread: methods and plain state only, no getters). */
export function itemSearchArea({ win = globalThis.window } = {}) {
    let stopViewport = null;

    return {
        // The bar is open (the magnifier hides), the typed search and the keyboard inset while open.
        itemSearchOpen: false,
        itemQuery: '',
        itemSearchInset: 0,

        /** Whether the search applies to the shown view (only while the bar is open). */
        itemSearchActive() {
            return this.itemSearchOpen && itemSearchable(this.route) && itemSearching(this.itemQuery);
        },
        /** Items of the shown list/place filtered by the search. */
        searchedItems(items) {
            return this.itemSearchActive() ? searchItems(items, this.itemQuery) : items;
        },

        /** The magnifier: opens the bar and focuses the field within the tap (iOS opens the keyboard only then). */
        openItemSearch() {
            const bar = this.$refs.itemSearch;
            this.itemSearchOpen = true;
            revealAndFocus(bar, bar?.querySelector('[data-item-search-input]') ?? null);
            stopViewport?.();
            stopViewport = win ? watchViewport(win, (inset) => { this.itemSearchInset = inset; }) : null;
        },
        /** ✕, Escape or leaving the view: closes the bar (its `close` event clears the search). */
        closeItemSearch() {
            if (this.$refs.itemSearch?.open) this.$refs.itemSearch.close();
            else this.itemSearchClosed();
        },
        /** The dialog closed (✕, Escape, back): the search is gone, the full list shows again. */
        itemSearchClosed() {
            this.itemSearchOpen = false;
            this.itemQuery = '';
            this.itemSearchInset = 0;
            stopViewport?.();
            stopViewport = null;
        },
        /** Focus left the bar: an empty search closes it (with text it stays docked, the list stays filtered). */
        itemSearchBlurred() {
            setTimeout(() => {
                const bar = this.$refs.itemSearch;
                if (!this.itemSearchOpen || !bar) return;
                const active = bar.ownerDocument?.activeElement ?? null;
                if (!itemSearching(this.itemQuery) && !(active && bar.contains(active))) this.closeItemSearch();
            }, 0);
        },
    };
}
