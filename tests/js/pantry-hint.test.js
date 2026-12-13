import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createUndoStore } from '../../resources/js/undo.js';
import { dismissUsedUpHint, HINT_DELAY, showsUsedUpHint, showUsedUpHint } from '../../resources/js/pantry-hint.js';

// The «Nachkaufen?» hint of the Vorrat is the undo toast with a second action (undo.js + pantry-hint.js).
describe('used up hint', () => {
    let undo;
    let calls;
    const hint = (item) => showUsedUpHint(undo, item, {
        message: `${item.name} aufgebraucht.`,
        restockLabel: 'Nachkaufen',
        restock: () => calls.push(['restock', item.id]),
        untick: () => calls.push(['untick', item.id]),
    });

    beforeEach(() => {
        vi.useFakeTimers();
        undo = createUndoStore();
        calls = [];
    });
    afterEach(() => vi.useRealTimers());

    it('shows only when a pantry item is ticked as used up', () => {
        expect(showsUsedUpHint({ wasDone: false, inPantry: true })).toBe(true);
        expect(showsUsedUpHint({ wasDone: true, inPantry: true })).toBe(false);
        expect(showsUsedUpHint({ wasDone: false, inPantry: false })).toBe(false);
    });

    it('shows the message with «Nachkaufen» and goes after about 6 s without doing anything', () => {
        hint({ id: 'a', name: 'Milch' });
        expect(undo.toast.message).toBe('Milch aufgebraucht.');
        expect(undo.toast.action.label).toBe('Nachkaufen');
        expect(undo.toast.ids).toEqual([]);
        vi.advanceTimersByTime(HINT_DELAY - 100);
        expect(undo.toast).not.toBeNull();
        vi.advanceTimersByTime(200);
        expect(undo.toast).toBeNull();
        expect(calls).toEqual([]);
    });

    it('«Nachkaufen» closes the hint and runs the restock once', () => {
        hint({ id: 'a', name: 'Milch' });
        undo.runAction();
        expect(undo.toast).toBeNull();
        expect(calls).toEqual([['restock', 'a']]);
        vi.advanceTimersByTime(HINT_DELAY * 2);
        expect(calls).toEqual([['restock', 'a']]);
    });

    it('«Rückgängig» unticks the item', () => {
        hint({ id: 'a', name: 'Milch' });
        undo.undo();
        expect(undo.toast).toBeNull();
        expect(calls).toEqual([['untick', 'a']]);
    });

    it('a new tick replaces the hint, the earlier item stays used up', () => {
        hint({ id: 'a', name: 'Milch' });
        vi.advanceTimersByTime(4000);
        hint({ id: 'b', name: 'Butter' });
        expect(undo.toast.message).toBe('Butter aufgebraucht.');
        // The new hint has its own 6 s.
        vi.advanceTimersByTime(4000);
        expect(undo.toast).not.toBeNull();
        undo.undo();
        expect(calls).toEqual([['untick', 'b']]);
    });

    it('unticking the item closes its hint, not the hint of another item', () => {
        hint({ id: 'a', name: 'Milch' });
        dismissUsedUpHint(undo, 'b');
        expect(undo.toast).not.toBeNull();
        dismissUsedUpHint(undo, 'a');
        expect(undo.toast).toBeNull();
        expect(calls).toEqual([]);
    });

    it('replaces a pending deletion like any undoable action (the deletion is done)', async () => {
        const removed = [];
        undo.schedule(['x'], 'Gelöscht', async () => { removed.push('x'); });
        expect(undo.hidden('x')).toBe(true);
        hint({ id: 'a', name: 'Milch' });
        await Promise.resolve();
        expect(removed).toEqual(['x']);
        expect(undo.toast.message).toBe('Milch aufgebraucht.');
    });

    it('keeps the plain undo toast without a second action and with 5 s', () => {
        undo.schedule(['x'], 'Gelöscht', async () => {});
        expect(undo.toast.action).toBeNull();
        vi.advanceTimersByTime(5000);
        expect(undo.toast).toBeNull();
    });
});
