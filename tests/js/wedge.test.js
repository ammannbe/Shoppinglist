import { describe, expect, it } from 'vitest';
import { createWedgeDetector, wedgeTarget } from '../../resources/js/scanner/wedge.js';

/** Key events of a text typed with `gap` ms between the keys, then Enter after `enterGap`. */
function type(detector, text, { gap = 10, enterGap = gap, start = 1000, end = 'Enter' } = {}) {
    let time = start;
    const results = [];
    for (const key of text) {
        results.push(detector.key({ key, timeStamp: time }));
        time += gap;
    }
    results.push(detector.key({ key: end, timeStamp: time - gap + enterGap }));

    return results.filter((result) => result !== null);
}

describe('keyboard-wedge bursts', () => {
    it('recognise a scanner: fast keys ending in Enter or Tab', () => {
        expect(type(createWedgeDetector(), '7610200000002')).toEqual(['7610200000002']);
        expect(type(createWedgeDetector(), '96385074', { end: 'Tab' })).toEqual(['96385074']);
        expect(type(createWedgeDetector(), 'ABC-1234', { gap: 5 })).toEqual(['ABC-1234']);
    });

    it('ignore people typing and short bursts', () => {
        expect(type(createWedgeDetector(), '7610200000002', { gap: 120 })).toEqual([]);
        expect(type(createWedgeDetector(), '1234567')).toEqual([]);
        // Enter typed by hand after a fast burst (e.g. a pasted text).
        expect(type(createWedgeDetector(), '7610200000002', { enterGap: 400 })).toEqual([]);
    });

    it('start a new burst after a pause and keep it across Shift', () => {
        const detector = createWedgeDetector();
        detector.key({ key: '9', timeStamp: 0 });
        expect(type(detector, '4006381333931', { start: 500 })).toEqual(['4006381333931']);
        const shifted = createWedgeDetector();
        let time = 0;
        for (const key of ['Shift', 'A', 'B', 'Shift', 'C', '1', '2', '3', '4', '5']) shifted.key({ key, timeStamp: (time += 5) });
        expect(shifted.key({ key: 'Enter', timeStamp: time + 5 })).toBe('ABC12345');
    });

    it('break on other keys and modifiers', () => {
        const detector = createWedgeDetector();
        let time = 0;
        for (const key of '7610200') detector.key({ key, timeStamp: (time += 5) });
        detector.key({ key: 'ArrowDown', timeStamp: (time += 5) });
        for (const key of '000002') detector.key({ key, timeStamp: (time += 5) });
        expect(detector.key({ key: 'Enter', timeStamp: time + 5 })).toBe(null);
        detector.key({ key: 'v', ctrlKey: true, timeStamp: (time += 5) });
        expect(detector.active(time)).toBe(false);
    });
});

describe('where a scan goes', () => {
    const field = (attributes = {}) => ({
        wedge: false, shown: true, ...attributes,
        closest(selector) { return selector === '[data-wedge]' && this.wedge ? this : null; },
        getClientRects() { return this.shown ? [{}] : []; },
    });
    const doc = (dialogs = []) => ({ querySelectorAll: () => dialogs });
    const isText = (element) => Boolean(element?.text);

    it('goes to a focused code field, never to other text fields', () => {
        const code = field({ wedge: true, text: true });
        expect(wedgeTarget(code, doc(), isText)).toBe(code);
        expect(wedgeTarget(field({ text: true }), doc(), isText)).toBe(null);
    });

    it('goes to the app without focus and to the shown code field of an open dialog', () => {
        globalThis.window = globalThis.window ?? {};
        expect(wedgeTarget(null, doc(), isText)).toBe(window);
        const hidden = field({ wedge: true, shown: false });
        const shown = field({ wedge: true });
        const dialog = { querySelectorAll: () => [hidden, shown] };
        expect(wedgeTarget(null, doc([dialog]), isText)).toBe(shown);
        expect(wedgeTarget(null, doc([{ querySelectorAll: () => [hidden] }]), isText)).toBe(null);
    });
});
