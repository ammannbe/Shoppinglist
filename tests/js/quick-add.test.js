import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    CONFIRM_DELAY, closesOnBlur, defaultTarget, keyboardInset, LIST_TARGET_KEY, PLACE_TARGET_KEY, refocus, revealAndFocus, watchViewport,
} from '../../resources/js/quick-add.js';
import { quickAdd } from '../../resources/js/quick-add-area.js';

describe('keyboardInset', () => {
    it('is the part of the window below the visual viewport', () => {
        expect(keyboardInset({ windowHeight: 844, viewportHeight: 500 })).toBe(344);
        // iOS pans the visual viewport when focusing: the part above does not count.
        expect(keyboardInset({ windowHeight: 844, viewportHeight: 500, viewportTop: 120 })).toBe(224);
    });

    it('is 0 with the keyboard closed, without the API and never negative', () => {
        expect(keyboardInset({ windowHeight: 844, viewportHeight: 844 })).toBe(0);
        expect(keyboardInset({ windowHeight: 844, viewportHeight: null })).toBe(0);
        expect(keyboardInset({ windowHeight: 844 })).toBe(0);
        // Android with resizes-content: the window shrinks with the keyboard, nothing to add.
        expect(keyboardInset({ windowHeight: 500, viewportHeight: 500 })).toBe(0);
        // Pinch zoom: the visual viewport is smaller but scrolled down, never below 0.
        expect(keyboardInset({ windowHeight: 844, viewportHeight: 400, viewportTop: 600 })).toBe(0);
        expect(keyboardInset({ windowHeight: 844, viewportHeight: 500.4, viewportTop: 0.3 })).toBe(343);
    });
});

describe('defaultTarget', () => {
    const targets = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    const items = [
        { id: '0190a000-0000-7000-8000-000000000001', shopping_list_id: 'a' },
        { id: '0190a000-0000-7000-8000-000000000009', shopping_list_id: 'c' },
        { id: '0190a000-0000-7000-8000-000000000005', shopping_list_id: 'b' },
        // Newest, but on a list that is not offered (a place, another tab).
        { id: '0190b000-0000-7000-8000-000000000000', shopping_list_id: 'x' },
    ];

    it('takes the fixed list first (shown alone, the section whose «+» was tapped)', () => {
        expect(defaultTarget({ targets, fixed: 'b', remembered: 'c', items })).toBe('b');
    });

    it('then the one used last with the composer', () => {
        expect(defaultTarget({ targets, remembered: 'a', items })).toBe('a');
    });

    it('then the list of the newest item, then the first list', () => {
        expect(defaultTarget({ targets, items })).toBe('c');
        expect(defaultTarget({ targets, remembered: 'gone', items: [] })).toBe('a');
    });

    it('never picks a list that is not offered', () => {
        expect(defaultTarget({ targets, fixed: 'x', remembered: 'y', items: [{ id: 'z', shopping_list_id: 'x' }] })).toBe('a');
        expect(defaultTarget({ targets: [], fixed: 'a', remembered: 'a', items })).toBe(null);
    });
});

describe('closesOnBlur', () => {
    it('closes when the focus left the composer and nothing is typed', () => {
        expect(closesOnBlur({ text: '', insideComposer: false })).toBe(true);
        expect(closesOnBlur({ text: '   ', insideComposer: false })).toBe(true);
    });

    it('stays with text, with the focus inside or with an open question', () => {
        expect(closesOnBlur({ text: 'Milch', insideComposer: false })).toBe(false);
        expect(closesOnBlur({ text: '', insideComposer: true })).toBe(false);
        expect(closesOnBlur({ text: '', insideComposer: false, pending: true })).toBe(false);
    });
});

describe('focus helpers', () => {
    it('shows the dialog and focuses the field in the same call (iOS keyboard)', () => {
        const calls = [];
        const dialog = { open: false, show() { calls.push('show'); this.open = true; } };
        const input = { focus: (options) => calls.push(['focus', options]) };
        revealAndFocus(dialog, input);
        expect(calls).toEqual(['show', ['focus', { preventScroll: true }]]);
        revealAndFocus(dialog, input);
        expect(calls.filter((call) => call === 'show')).toHaveLength(1);
    });

    it('refocuses only when the field lost the focus', () => {
        const input = { focus: vi.fn() };
        refocus(input, { activeElement: input });
        expect(input.focus).not.toHaveBeenCalled();
        refocus(input, { activeElement: null });
        expect(input.focus).toHaveBeenCalledWith({ preventScroll: true });
        expect(() => refocus(null, { activeElement: null })).not.toThrow();
    });
});

describe('watchViewport', () => {
    function fakeWindow({ height = 844, viewport = true } = {}) {
        const listeners = {};
        const target = (name) => ({
            addEventListener: (type, fn) => { (listeners[`${name}:${type}`] ??= new Set()).add(fn); },
            removeEventListener: (type, fn) => listeners[`${name}:${type}`]?.delete(fn),
        });
        const win = { innerHeight: height, ...target('window') };
        if (viewport) win.visualViewport = { height, offsetTop: 0, ...target('viewport') };
        const fire = (key) => [...(listeners[key] ?? [])].forEach((fn) => fn());

        return { win, listeners, fire };
    }

    it('reports the inset right away, on resize and scroll of the visual viewport, and stops', () => {
        const { win, listeners, fire } = fakeWindow();
        const seen = [];
        const stop = watchViewport(win, (inset, height) => seen.push([inset, height]));
        expect(seen).toEqual([[0, 844]]);
        win.visualViewport.height = 500;
        fire('viewport:resize');
        win.visualViewport.offsetTop = 100;
        fire('viewport:scroll');
        expect(seen.slice(1)).toEqual([[344, 500], [244, 500]]);
        stop();
        expect(Object.values(listeners).every((set) => set.size === 0)).toBe(true);
    });

    it('falls back to the window without the visual viewport API (inset 0)', () => {
        const { win, fire } = fakeWindow({ viewport: false });
        const seen = [];
        watchViewport(win, (inset, height) => seen.push([inset, height]));
        win.innerHeight = 500;
        fire('window:resize');
        expect(seen).toEqual([[0, 844], [0, 500]]);
    });
});

describe('quickAdd component', () => {
    let storage;
    let items;
    const lists = [{ id: 'l1', name: 'Wocheneinkauf' }, { id: 'l2', name: 'Baumarkt' }];

    function make({ kind = 'lists', fixed = null } = {}) {
        const input = { focus: vi.fn() };
        const dialog = {
            open: false,
            show() { this.open = true; },
            close() { this.open = false; component.closed(); },
            querySelector: () => input,
            contains: () => false,
            ownerDocument: { activeElement: null },
        };
        const added = [];
        const updated = [];
        const component = quickAdd({
            kind,
            shown: () => true,
            targets: () => lists,
            fixed: () => fixed,
            itemsOf: (id) => items.filter((item) => item.shopping_list_id === id),
            units: () => ['l', 'kg'],
            add: async (listId, parsed) => { added.push([listId, parsed]); },
            update: async (id, patch) => { updated.push([id, patch]); },
            storage,
            win: null,
        });
        component.$refs = { composer: dialog };
        component.$t = (key, replace = {}) => Object.entries(replace).reduce((text, [name, value]) => text.replace(`:${name}`, value), key);

        return { component, dialog, input, added, updated };
    }

    beforeEach(() => {
        vi.useFakeTimers();
        const data = new Map();
        storage = { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, String(value)) };
        items = [{ id: '0190a000-0000-7000-8000-000000000002', shopping_list_id: 'l2', name: 'Schrauben', amount: 1, unit: 'kg', done: false }];
    });
    afterEach(() => vi.useRealTimers());

    it('opens on the list of the newest item and focuses the field', () => {
        const { component, dialog, input } = make();
        expect(component.fabVisible).toBe(true);
        component.start();
        expect(dialog.open).toBe(true);
        expect(input.focus).toHaveBeenCalled();
        expect(component.target.id).toBe('l2');
        expect(component.fabVisible).toBe(false);
    });

    it('adds the parsed item, clears the field, keeps the focus, names the list and remembers it', async () => {
        const { component, input, added } = make();
        component.start();
        component.chooseTarget('l1');
        component.text = '2 l Milch';
        input.focus.mockClear();
        await component.submit();
        expect(added).toEqual([['l1', { name: 'Milch', amount: 2, unit: 'l' }]]);
        expect(component.text).toBe('');
        expect(input.focus).toHaveBeenCalled();
        expect(component.confirmation).toBe('“Milch” added to “Wocheneinkauf”');
        expect(storage.getItem(LIST_TARGET_KEY)).toBe('l1');
        vi.advanceTimersByTime(CONFIRM_DELAY);
        expect(component.confirmation).toBe('');
        // Next time: the remembered list.
        component.close();
        component.start();
        expect(component.target.id).toBe('l1');
    });

    it('a list shown alone is fixed', async () => {
        const { component, added } = make({ fixed: 'l1' });
        storage.setItem(LIST_TARGET_KEY, 'l2');
        component.start();
        expect(component.fixedId).toBe('l1');
        component.text = 'Brot';
        await component.submit();
        expect(added[0][0]).toBe('l1');
    });

    it('shows several items as a preview and adds the ticked ones, merging open items', async () => {
        const { component, added, updated, dialog } = make();
        component.start('l2');
        component.text = 'drei Schrauben, zwei Kilo Nägel und ein paar Dübel';
        await component.submit();
        expect(added).toEqual([]);
        expect(component.text).toBe('');
        expect(component.batch.rows.map((row) => [row.parsed.name, row.parsed.amount, row.parsed.unit, row.parsed.note, Boolean(row.existing)])).toEqual([
            ['Schrauben', 3, null, null, true],
            ['Nägel', 2, 'kg', null, false],
            ['Dübel', null, null, 'ein paar', false],
        ]);
        // Schrauben (1 kg) and 3 pieces do not merge: added as a new item.
        expect(component.batch.rows[0].merged).toBeNull();
        // A blur while the preview waits does not close.
        component.focusLeft();
        vi.runAllTimers();
        expect(dialog.open).toBe(true);
        component.toggleBatchRow(component.batch.rows[2].key);
        expect(component.batchSelected).toBe(2);
        await component.addBatch();
        expect(added).toEqual([['l2', { name: 'Schrauben', amount: 3, unit: null }], ['l2', { name: 'Nägel', amount: 2, unit: 'kg' }]]);
        expect(updated).toEqual([]);
        expect(component.batch).toBeNull();
        expect(component.confirmation).toBe('2 items added to “Baumarkt”');
    });

    it('merges a previewed item into the open one when the units fit and keeps the note of vague amounts', async () => {
        const { component, added, updated } = make();
        component.start('l2');
        component.text = 'ein halbes Kilo Schrauben, ein paar Dübel';
        await component.submit();
        expect(component.batch.rows[0].merged).toBe(1.5);
        await component.addBatch();
        expect(updated).toEqual([[items[0].id, { amount: 1.5, unit: 'kg' }]]);
        expect(added).toEqual([['l2', { name: 'Dübel', amount: null, unit: null, note: 'ein paar' }]]);
    });

    it('cancelling the preview adds nothing; one item in words is added at once', async () => {
        const { component, added } = make();
        component.start('l1');
        component.text = 'Milch und Brot';
        await component.submit();
        component.cancelBatch();
        expect(component.batch).toBeNull();
        component.text = 'zwei Liter Milch';
        await component.submit();
        expect(added).toEqual([['l1', { name: 'Milch', amount: 2, unit: 'l' }]]);
    });

    it('a section opens it for its list', () => {
        const { component } = make();
        component.start('l1');
        expect(component.target.id).toBe('l1');
    });

    it('asks before adding a product open there: merge or add anyway, both keep the composer', async () => {
        const { component, added, updated, dialog } = make();
        component.start('l2');
        component.text = '2 kg schrauben';
        await component.submit();
        expect(added).toEqual([]);
        expect(component.duplicate.existing.name).toBe('Schrauben');
        expect(component.duplicate.merged).toBe(3);
        // A blur while the question waits does not close.
        component.focusLeft();
        vi.runAllTimers();
        expect(dialog.open).toBe(true);
        await component.mergeDuplicate((value) => `${value.amount} ${value.unit}`);
        expect(updated).toEqual([[items[0].id, { amount: 3, unit: 'kg' }]]);
        expect(component.confirmation).toBe('“Schrauben” now 3 kg (“Baumarkt”)');
        component.text = 'Schrauben';
        await component.submit();
        await component.addDuplicate();
        expect(added).toEqual([['l2', { name: 'Schrauben', amount: null, unit: null }]]);
        expect(component.duplicate).toBe(null);
    });

    it('does nothing without a name', async () => {
        const { component, added } = make();
        component.start();
        component.text = '   ';
        await component.submit();
        expect(added).toEqual([]);
    });

    it('closes on blur only when empty, and forgets the text on close', () => {
        const { component, dialog } = make();
        component.start();
        component.text = 'Nüss';
        component.focusLeft();
        vi.runAllTimers();
        expect(dialog.open).toBe(true);
        component.text = '';
        component.focusLeft();
        vi.runAllTimers();
        expect(dialog.open).toBe(false);
        expect(component.composing).toBe(false);
        component.start();
        component.text = 'Rest';
        component.close();
        expect(component.text).toBe('');
    });

    it('Escape closes the suggestions first, then the composer', () => {
        const { component, dialog } = make();
        component.start();
        component.escape({ target: { getAttribute: () => 'true' } });
        expect(dialog.open).toBe(true);
        component.escape({ target: { getAttribute: () => 'false' } });
        expect(dialog.open).toBe(false);
    });

    it('the Vorrat remembers its own place and says «eingeräumt»', async () => {
        const { component } = make({ kind: 'pantry' });
        component.start('l1');
        component.text = '6 Eier';
        await component.submit();
        expect(storage.getItem(PLACE_TARGET_KEY)).toBe('l1');
        expect(storage.getItem(LIST_TARGET_KEY)).toBe(null);
        expect(component.confirmation).toBe('“Eier” added to “Wocheneinkauf”');
    });
});
