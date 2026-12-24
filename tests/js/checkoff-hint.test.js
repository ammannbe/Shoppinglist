import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createUndoStore } from '../../resources/js/undo.js';
import {
    CHECKOFF_DELAY, CHECKOFF_KEY, checkoffBatch, checkoffItems, checkoffMessage, dismissCheckoffHints, dropFromCheckoffHint,
    showCheckoffHint, showsCheckoffHint, STORED_KEY,
} from '../../resources/js/checkoff-hint.js';

// The «Erledigt» hint of the shopping lists is the undo toast with «In den Vorrat» (undo.js + checkoff-hint.js).
describe('checkoff hint', () => {
    let undo;
    let calls;
    const t = (key, values = {}) => key.replace(/:(\w+)/g, (_, name) => values[name] ?? `:${name}`);
    const options = () => ({
        t,
        storeLabel: 'In den Vorrat',
        store: (items) => calls.push(['store', items.map((item) => item.id)]),
        untick: (items) => calls.push(['untick', items.map((item) => item.id)]),
    });
    const tick = (item) => showCheckoffHint(undo, checkoffBatch(undo, item), options());
    const milk = { id: 'a', name: 'Milch', amount: 1, unit: 'l', image: null, shopping_list_id: 'list' };
    const butter = { id: 'b', name: 'Butter', shopping_list_id: 'list' };
    const eggs = { id: 'c', name: 'Eier', amount: 6, shopping_list_id: 'other' };

    beforeEach(() => {
        vi.useFakeTimers();
        undo = createUndoStore();
        calls = [];
    });
    afterEach(() => vi.useRealTimers());

    it('shows only when an item of a shopping list is ticked off (places have their own hint)', () => {
        expect(showsCheckoffHint({ wasDone: false, inPantry: false })).toBe(true);
        expect(showsCheckoffHint({ wasDone: true, inPantry: false })).toBe(false);
        expect(showsCheckoffHint({ wasDone: false, inPantry: true })).toBe(false);
    });

    it('names a single item with «In den Vorrat» and goes after about 6 s without doing anything', () => {
        tick(milk);
        expect(undo.toast.message).toBe('Milch done.');
        expect(undo.toast.action.label).toBe('In den Vorrat');
        expect(undo.toast.key).toBe(CHECKOFF_KEY);
        // A hint hides no rows.
        expect(undo.toast.ids).toEqual([]);
        vi.advanceTimersByTime(CHECKOFF_DELAY - 100);
        expect(undo.toast).not.toBeNull();
        vi.advanceTimersByTime(200);
        expect(undo.toast).toBeNull();
        expect(calls).toEqual([]);
    });

    it('groups items ticked in a row and starts the time again', () => {
        tick(milk);
        vi.advanceTimersByTime(4000);
        tick(butter);
        vi.advanceTimersByTime(4000);
        tick(eggs);
        expect(undo.toast.message).toBe('3 items done.');
        expect(checkoffItems(undo).map((item) => item.id)).toEqual(['a', 'b', 'c']);
        vi.advanceTimersByTime(CHECKOFF_DELAY - 100);
        expect(undo.toast).not.toBeNull();
    });

    it('keeps plain values of the ticked items (no Alpine proxies), each once', () => {
        tick(milk);
        tick({ ...milk, note: 'x' });
        expect(checkoffItems(undo)).toEqual([{ id: 'a', name: 'Milch', amount: 1, unit: 'l', image: null, shopping_list_id: 'list' }]);
        expect(checkoffMessage(checkoffItems(undo), t)).toBe('Milch done.');
    });

    it('«In den Vorrat» closes the hint and stores the whole group once', () => {
        tick(milk);
        tick(butter);
        undo.runAction();
        expect(undo.toast).toBeNull();
        expect(calls).toEqual([['store', ['a', 'b']]]);
        vi.advanceTimersByTime(CHECKOFF_DELAY * 2);
        expect(calls).toEqual([['store', ['a', 'b']]]);
    });

    it('«Rückgängig» unticks every item of the group', () => {
        tick(milk);
        tick(butter);
        undo.undo();
        expect(undo.toast).toBeNull();
        expect(calls).toEqual([['untick', ['a', 'b']]]);
    });

    it('unticking an item takes it out of the group; the last one closes the hint', () => {
        tick(milk);
        tick(butter);
        dropFromCheckoffHint(undo, 'x', options());
        expect(checkoffItems(undo)).toHaveLength(2);
        dropFromCheckoffHint(undo, 'a', options());
        expect(undo.toast.message).toBe('Butter done.');
        undo.undo();
        expect(calls).toEqual([['untick', ['b']]]);

        tick(milk);
        dropFromCheckoffHint(undo, 'a', options());
        expect(undo.toast).toBeNull();
        expect(calls).toEqual([['untick', ['b']]]);
    });

    it('another undoable action replaces the hint and starts a new group afterwards', async () => {
        tick(milk);
        const removed = [];
        undo.schedule(['x'], 'Gelöscht', async () => { removed.push('x'); });
        expect(undo.toast.message).toBe('Gelöscht');
        expect(checkoffItems(undo)).toEqual([]);
        // Unticking milk now leaves the deletion's toast alone.
        dropFromCheckoffHint(undo, 'a', options());
        expect(undo.toast.message).toBe('Gelöscht');
        tick(butter);
        await Promise.resolve();
        expect(removed).toEqual(['x']);
        expect(checkoffItems(undo).map((item) => item.id)).toEqual(['b']);
    });

    it('opening the composer closes the hint and the stored toast, not other toasts', () => {
        tick(milk);
        dismissCheckoffHints(undo);
        expect(undo.toast).toBeNull();
        undo.schedule([], 'Milch in Kühlschrank', async () => {}, () => {}, { key: STORED_KEY });
        dismissCheckoffHints(undo);
        expect(undo.toast).toBeNull();
        undo.schedule(['x'], 'Gelöscht', async () => {});
        dismissCheckoffHints(undo);
        expect(undo.toast.message).toBe('Gelöscht');
        expect(calls).toEqual([]);
    });
});
