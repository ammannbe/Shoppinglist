import { describe, expect, it } from 'vitest';
import { listSections, nameMatches, sectionsEmptyState } from '../../resources/js/list-sections.js';

const migros = { id: 'm', name: 'Migros' };
const coop = { id: 'c', name: 'Coop' };
const empty = { id: 'e', name: 'Leer' };
const items = [
    { id: '1', shopping_list_id: 'm', name: 'Milch', done: false },
    { id: '2', shopping_list_id: 'm', name: 'Crème fraîche', done: true },
    { id: '3', shopping_list_id: 'c', name: 'Brot', done: false },
    { id: '4', shopping_list_id: 'c', name: 'Vollmilch', done: false },
];
// Like app.js itemsOf: the list's items in its own item sort (here: as given).
const itemsOf = (listId) => items.filter((item) => item.shopping_list_id === listId);

describe('«Alle Listen» / «Alle Orte» sections', () => {
    it('matches every word of the search, case and accents ignored', () => {
        expect(nameMatches('Crème fraîche', 'creme')).toBe(true);
        expect(nameMatches('Crème fraîche', 'FRAICHE cr')).toBe(true);
        expect(nameMatches('Crème fraîche', 'milch')).toBe(false);
        expect(nameMatches('Milch', '  ')).toBe(true);
    });

    it('groups the items per list in the order of the lists, open and done apart', () => {
        const sections = listSections([coop, migros, empty], itemsOf);
        expect(sections.map((section) => [section.list.id, section.open.map((item) => item.id), section.done.map((item) => item.id), section.openCount]))
            .toEqual([['c', ['3', '4'], [], 2], ['m', ['1'], ['2'], 1], ['e', [], [], 0]]);
    });

    it('filters by name across all lists and hides lists without a match', () => {
        const sections = listSections([migros, coop, empty], itemsOf, 'milch');
        expect(sections.map((section) => [section.list.id, section.open.map((item) => item.id)])).toEqual([['m', ['1']], ['c', ['4']]]);
        // The count stays the list's open items.
        expect(sections[1].openCount).toBe(2);
        // Done matches are shown too.
        expect(listSections([migros], itemsOf, 'creme')[0].done.map((item) => item.id)).toEqual(['2']);
        expect(listSections([migros, coop], itemsOf, 'Zucker')).toEqual([]);
    });

    it('tells which empty state to show', () => {
        expect(sectionsEmptyState({ entries: 0, sections: 0, searching: false })).toBe('none');
        expect(sectionsEmptyState({ entries: 2, sections: 0, searching: true })).toBe('nothing-found');
        expect(sectionsEmptyState({ entries: 2, sections: 2, searching: false })).toBeNull();
        // One place shown alone: unknown on this device until the sync settles.
        expect(sectionsEmptyState({ entries: 2, sections: 0, searching: false, all: false })).toBe('missing');
        expect(sectionsEmptyState({ entries: 2, sections: 1, searching: false, all: false })).toBeNull();
        // One place searched with the magnifier bar: no match is «nothing found», an unknown place stays «missing».
        expect(sectionsEmptyState({ entries: 2, sections: 0, searching: true, all: false })).toBe('nothing-found');
        expect(sectionsEmptyState({ entries: 2, sections: 0, searching: true, all: false, exists: false })).toBe('missing');
    });
});
