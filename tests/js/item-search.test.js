import { afterEach, describe, expect, it, vi } from 'vitest';
import { itemSearchable, itemSearchArea, itemSearching, searchItems } from '../../resources/js/item-search.js';
import { listSectionsState } from '../../resources/js/list-sections-area.js';

vi.mock('alpinejs', () => ({ default: { store: () => ({}) } }));

const items = [
    { id: '1', name: 'Crème fraîche', done: false },
    { id: '2', name: 'Vollmilch', done: false },
    { id: '3', name: 'Milchreis', done: true },
    { id: '4', name: 'Brot', done: false },
];

/** A <dialog> as far as the bar uses it: show/close with a `close` event, contains, focus of its input. */
function fakeBar() {
    const input = { focused: false, focus: vi.fn(function focus() { this.focused = true; }) };
    const bar = {
        open: false,
        input,
        listeners: [],
        ownerDocument: { activeElement: null },
        show: vi.fn(() => { bar.open = true; }),
        close: vi.fn(() => {
            bar.open = false;
            for (const listener of bar.listeners) listener();
        }),
        contains: (element) => element === input,
        querySelector: (selector) => (selector === '[data-item-search-input]' ? input : null),
    };

    return bar;
}

/** The mixin with a route and the bar as $refs, its `close` event wired like the markup (@close). */
function component(route = { view: 'list', id: 'l1' }) {
    const bar = fakeBar();
    const win = { innerHeight: 800, visualViewport: null, addEventListener: vi.fn(), removeEventListener: vi.fn() };
    const state = { ...itemSearchArea({ win }), route, $refs: { itemSearch: bar } };
    bar.listeners.push(() => state.itemSearchClosed());

    return { state, bar, win };
}

afterEach(() => vi.useRealTimers());

describe('search of the lists tab and the Vorrat (magnifier)', () => {
    it('is offered for one list, one place and «Alle Listen» / «Alle Orte» (no fixed field there any more)', () => {
        expect(itemSearchable({ view: 'list', id: 'l1' })).toBe(true);
        expect(itemSearchable({ view: 'pantry', id: 'p1' })).toBe(true);
        expect(itemSearchable({ view: 'pantry', id: null })).toBe(true);
        expect(itemSearchable({ view: 'lists', id: null })).toBe(true);
        expect(itemSearchable({ view: 'recipes', id: null })).toBe(false);
        expect(itemSearchable({ view: 'lists/manage', id: null })).toBe(false);
        expect(itemSearchable(null)).toBe(false);
    });

    it('matches every word anywhere in the name, case and accents ignored, done items too', () => {
        expect(searchItems(items, 'milch').map((item) => item.id)).toEqual(['2', '3']);
        expect(searchItems(items, 'CREME')).toEqual([items[0]]);
        expect(searchItems(items, 'fraiche creme')).toEqual([items[0]]);
        expect(searchItems(items, 'milch reis')).toEqual([items[2]]);
        expect(searchItems(items, 'käse')).toEqual([]);
        // No search: everything, the same array.
        expect(searchItems(items, '  ')).toBe(items);
        expect(searchItems(items, null)).toBe(items);
        expect(itemSearching(' milch ')).toBe(true);
        expect(itemSearching('   ')).toBe(false);
    });

    it('opens within the tap (the field focused, iOS keyboard) and filters only while open in the searchable views', () => {
        const { state, bar } = component();
        expect(state.searchedItems(items)).toBe(items);
        state.openItemSearch();
        expect(bar.show).toHaveBeenCalledOnce();
        expect(bar.input.focus).toHaveBeenCalledWith({ preventScroll: true });
        expect(state.itemSearchOpen).toBe(true);
        state.itemQuery = 'milch';
        expect(state.itemSearchActive()).toBe(true);
        expect(state.searchedItems(items).map((item) => item.id)).toEqual(['2', '3']);
        // «Alle Listen» is searched by the bar too; other pages are not.
        state.route = { view: 'lists', id: null };
        expect(state.searchedItems(items).map((item) => item.id)).toEqual(['2', '3']);
        state.route = { view: 'recipes', id: null };
        expect(state.searchedItems(items)).toBe(items);
    });

    it('closes with ✕/Escape/back and clears the search, the full list shows again', () => {
        const { state, bar } = component();
        state.openItemSearch();
        state.itemQuery = 'brot';
        state.closeItemSearch();
        expect(bar.close).toHaveBeenCalledOnce();
        expect(state.itemSearchOpen).toBe(false);
        expect(state.itemQuery).toBe('');
        expect(state.searchedItems(items)).toBe(items);
        // Back (layers.js) closes the dialog itself: the same `close` event.
        state.openItemSearch();
        state.itemQuery = 'brot';
        bar.close();
        expect(state.itemQuery).toBe('');
        // Closing while not open (e.g. leaving a view) only resets the state.
        state.itemQuery = 'x';
        state.closeItemSearch();
        expect(state.itemQuery).toBe('');
        expect(bar.close).toHaveBeenCalledTimes(2);
    });

    it('closes when the empty field loses the focus, stays docked with a search', () => {
        vi.useFakeTimers();
        const { state, bar } = component();
        state.openItemSearch();
        state.itemQuery = 'milch';
        state.itemSearchBlurred();
        vi.runAllTimers();
        expect(state.itemSearchOpen).toBe(true);
        // Focus still inside (the ✕ of the field keeps it): stays open.
        state.itemQuery = '';
        bar.ownerDocument.activeElement = bar.input;
        state.itemSearchBlurred();
        vi.runAllTimers();
        expect(state.itemSearchOpen).toBe(true);
        bar.ownerDocument.activeElement = null;
        state.itemSearchBlurred();
        vi.runAllTimers();
        expect(state.itemSearchOpen).toBe(false);
    });

    it('follows the keyboard while open and stops when closed', () => {
        const { state, win } = component();
        state.openItemSearch();
        expect(win.addEventListener).toHaveBeenCalledWith('resize', expect.any(Function));
        expect(state.itemSearchInset).toBe(0);
        state.closeItemSearch();
        expect(win.removeEventListener).toHaveBeenCalledWith('resize', expect.any(Function));
    });

    it('filters the sections of «Alle Orte» / «Alle Listen» and of one place with the bar\'s search', () => {
        const itemsOf = () => items;
        let bar = '';
        const sections = listSectionsState({ itemsOf, removeItems: async () => {}, query: () => bar });
        const lists = [{ id: 'p1', name: 'Kühlschrank' }, { id: 'p2', name: 'Keller' }];
        // No search: every item.
        expect(sections.sectionSearching()).toBe(false);
        expect(sections.sectionsOf(lists)[0].open).toHaveLength(3);
        // A search: matches across all sections, done ones shown, sections without match hidden.
        bar = 'milch';
        expect(sections.sectionSearching()).toBe(true);
        expect(sections.sectionDoneVisible('p1')).toBe(true);
        expect(sections.sectionsOf([lists[0]])[0].open.map((item) => item.id)).toEqual(['2']);
        expect(sections.sectionsOf([lists[0]])[0].done.map((item) => item.id)).toEqual(['3']);
        bar = 'käse';
        expect(sections.sectionsOf(lists)).toEqual([]);
        // Without a query option nothing is filtered (there is no field of its own any more).
        const plain = listSectionsState({ itemsOf, removeItems: async () => {} });
        expect(plain.sectionSearching()).toBe(false);
        expect(plain.sectionsOf([lists[0]])[0].open).toHaveLength(3);
        expect('sectionSearch' in plain).toBe(false);
    });
});
