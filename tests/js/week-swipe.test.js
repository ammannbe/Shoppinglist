import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    atEdge, bindWeekSwipe, commitDistance, createWeekSwipe, ignoredTarget, keyDirection, lockAxis, SWIPE, swipeResult,
} from '../../resources/js/week-swipe.js';

// Fake elements: `matches` knows the parts of a selector list the element has (tag names, attributes).
const element = ({ is = [], parent = null, scrollWidth = 0, clientWidth = 0, overflowX = 'visible' } = {}) => ({
    matches: (selector) => selector.split(',').map((part) => part.trim()).some((part) => is.includes(part)),
    parentElement: parent,
    scrollWidth,
    clientWidth,
    overflowX,
});
const style = (el) => ({ overflowX: el.overflowX });

describe('direction lock', () => {
    it('waits for 10 px before deciding', () => {
        expect(lockAxis(0, 0)).toBeNull();
        expect(lockAxis(6, 6)).toBeNull();
        expect(lockAxis(-9, 0)).toBeNull();
        expect(lockAxis(10, 0)).toBe('x');
        expect(lockAxis(0, 10)).toBe('y');
    });

    it('takes only clearly horizontal moves (at most 30° from the horizontal), the rest is scrolling', () => {
        expect(lockAxis(-12, 3)).toBe('x');
        expect(lockAxis(20, 11.5)).toBe('x');
        expect(lockAxis(20, 11.6)).toBe('y');
        // 45° and steeper: scrolling.
        expect(lockAxis(10, 10)).toBe('y');
        expect(lockAxis(-8, 30)).toBe('y');
    });

    it('can be tuned', () => {
        expect(lockAxis(20, 15, { maxAngle: 40 })).toBe('x');
        expect(lockAxis(12, 0, { lock: 16 })).toBeNull();
    });
});

describe('changing the week at the end of a swipe', () => {
    it('needs a quarter of the area, between 56 and 120 px', () => {
        expect(commitDistance(366)).toBe(91.5);
        expect(commitDistance(100)).toBe(SWIPE.minDistance);
        expect(commitDistance(800)).toBe(SWIPE.maxDistance);
    });

    it('goes to the next week when the finger moved left, to the previous one when it moved right', () => {
        expect(swipeResult({ dx: -100, width: 366 })).toBe(1);
        expect(swipeResult({ dx: 100, width: 366 })).toBe(-1);
    });

    it('snaps back after a short slow swipe', () => {
        expect(swipeResult({ dx: -60, velocity: -0.1, width: 366 })).toBe(0);
        expect(swipeResult({ dx: 90, velocity: 0.2, width: 366 })).toBe(0);
    });

    it('takes a quick flick with less distance, but not against the swipe or too short', () => {
        expect(swipeResult({ dx: -30, velocity: -0.5, width: 366 })).toBe(1);
        expect(swipeResult({ dx: 30, velocity: 0.6, width: 366 })).toBe(-1);
        expect(swipeResult({ dx: -30, velocity: 0.5, width: 366 })).toBe(0);
        expect(swipeResult({ dx: -20, velocity: -1, width: 366 })).toBe(0);
    });
});

describe('starts that are not a swipe', () => {
    it('leaves the screen edges to the system back gestures', () => {
        expect(atEdge(10, 390)).toBe(true);
        expect(atEdge(23, 390)).toBe(true);
        expect(atEdge(24, 390)).toBe(false);
        expect(atEdge(366, 390)).toBe(false);
        expect(atEdge(380, 390)).toBe(true);
    });

    it('ignores fields, sliders, sortable rows and opt-outs, buttons still swipe', () => {
        const root = element();
        const card = element({ parent: root });
        expect(ignoredTarget(element({ is: ['button'], parent: card }), root, { style })).toBe(false);
        expect(ignoredTarget(element({ is: ['input'], parent: card }), root, { style })).toBe(true);
        expect(ignoredTarget(element({ is: ['select'], parent: card }), root, { style })).toBe(true);
        expect(ignoredTarget(element({ is: ['[role="slider"]'], parent: card }), root, { style })).toBe(true);
        const row = element({ is: ['[data-sort-id]'], parent: card });
        expect(ignoredTarget(element({ is: ['button'], parent: row }), root, { style })).toBe(true);
        expect(ignoredTarget(element({ is: ['[data-no-swipe]'], parent: card }), root, { style })).toBe(true);
    });

    it('ignores horizontally scrollable areas, not clipped ones, and stops at the swipe area', () => {
        const root = element({ is: ['[data-no-swipe]'] });
        const scroller = element({ parent: root, scrollWidth: 800, clientWidth: 300, overflowX: 'auto' });
        expect(ignoredTarget(element({ parent: scroller }), root, { style })).toBe(true);
        const clipped = element({ parent: root, scrollWidth: 800, clientWidth: 300, overflowX: 'hidden' });
        expect(ignoredTarget(element({ parent: clipped }), root, { style })).toBe(false);
        // The area itself (and what is above it) does not count.
        expect(ignoredTarget(element({ parent: root }), root, { style })).toBe(false);
    });
});

describe('arrow keys', () => {
    const key = (fields) => ({ key: 'ArrowRight', target: { closest: () => null }, ...fields });

    it('changes the week with ← and →', () => {
        expect(keyDirection(key({ key: 'ArrowLeft' }))).toBe(-1);
        expect(keyDirection(key({ key: 'ArrowRight' }))).toBe(1);
        expect(keyDirection(key({ key: 'ArrowUp' }))).toBe(0);
        expect(keyDirection(key({ key: 'Enter' }))).toBe(0);
    });

    it('leaves modified keys, typing, selects and handled keys alone', () => {
        expect(keyDirection(key({ altKey: true }))).toBe(0);
        expect(keyDirection(key({ metaKey: true }))).toBe(0);
        expect(keyDirection(key({ ctrlKey: true }))).toBe(0);
        expect(keyDirection(key({ shiftKey: true }))).toBe(0);
        expect(keyDirection(key({ isComposing: true }))).toBe(0);
        expect(keyDirection(key({ defaultPrevented: true }))).toBe(0);
        expect(keyDirection(key({ target: { closest: () => ({}) } }))).toBe(0);
        expect(keyDirection(key({ target: { isContentEditable: true, closest: () => null } }))).toBe(0);
        // No focus: the body.
        expect(keyDirection(key({ target: null }))).toBe(1);
    });
});

describe('the gesture', () => {
    let drags;
    let ends;
    let enabled;
    let swipe;
    const pointer = (fields) => ({ pointerId: 1, pointerType: 'touch', isPrimary: true, target: {}, timeStamp: 0, ...fields });
    // A finger from (x, y) by (dx, dy) in `steps` moves over `duration` ms, then lifted.
    const gesture = ({ x = 200, y = 300, dx, dy = 0, steps = 10, duration = 300, id = 1, lift = true }) => {
        swipe.down(pointer({ pointerId: id, clientX: x, clientY: y, timeStamp: 1000 }));
        for (let step = 1; step <= steps; step++) {
            swipe.move(pointer({ pointerId: id, clientX: x + (dx * step) / steps, clientY: y + (dy * step) / steps, timeStamp: 1000 + (duration * step) / steps }));
        }
        if (lift) swipe.up(pointer({ pointerId: id, clientX: x + dx, clientY: y + dy, timeStamp: 1000 + duration + 10 }));
    };

    beforeEach(() => {
        drags = [];
        ends = [];
        enabled = true;
        swipe = createWeekSwipe({
            enabled: () => enabled, width: () => 366, viewport: () => 390,
            ignore: (target) => Boolean(target.ignored), onDrag: (dx) => drags.push(dx), onEnd: (direction) => ends.push(direction),
        });
    });

    it('follows a horizontal swipe and goes to the next week (to the left) or the previous one (to the right)', () => {
        gesture({ dx: -120 });
        expect(drags.length).toBeGreaterThan(5);
        expect(drags.at(-1)).toBe(-120);
        expect(ends).toEqual([1]);
        gesture({ dx: 120, dy: 20 });
        expect(ends).toEqual([1, -1]);
        expect(swipe.active).toBe(false);
    });

    it('snaps back after a short slow swipe and takes a quick flick', () => {
        gesture({ dx: -50, duration: 500 });
        expect(ends).toEqual([0]);
        gesture({ dx: -40, steps: 4, duration: 40 });
        expect(ends).toEqual([0, 1]);
    });

    it('leaves vertical scrolling alone, also when it turns sideways later', () => {
        gesture({ dx: 4, dy: 160, lift: false });
        swipe.move(pointer({ clientX: 50, clientY: 470, timeStamp: 1400 }));
        swipe.up(pointer({ clientX: 50, clientY: 470, timeStamp: 1410 }));
        // A slanted scroll (45°) too.
        gesture({ dx: -150, dy: 150 });
        expect(drags).toEqual([]);
        expect(ends).toEqual([]);
    });

    it('decides only after 10 px', () => {
        swipe.down(pointer({ clientX: 200, clientY: 300, timeStamp: 0 }));
        swipe.move(pointer({ clientX: 194, clientY: 301, timeStamp: 16 }));
        expect(swipe.active).toBe(true);
        expect(swipe.dragging).toBe(false);
        expect(drags).toEqual([]);
        swipe.move(pointer({ clientX: 188, clientY: 301, timeStamp: 32 }));
        expect(swipe.dragging).toBe(true);
        expect(drags).toEqual([-12]);
    });

    it('ignores starts at the screen edges, on ignored targets, of a mouse and while disabled', () => {
        gesture({ x: 10, dx: 150 });
        gesture({ x: 380, dx: -150 });
        swipe.down(pointer({ clientX: 200, clientY: 300, target: { ignored: true } }));
        expect(swipe.active).toBe(false);
        swipe.down(pointer({ pointerType: 'mouse', clientX: 200, clientY: 300 }));
        expect(swipe.active).toBe(false);
        swipe.down(pointer({ isPrimary: false, clientX: 200, clientY: 300 }));
        expect(swipe.active).toBe(false);
        enabled = false;
        gesture({ dx: -150 });
        expect(drags).toEqual([]);
        expect(ends).toEqual([]);
    });

    it('takes a pen like a finger', () => {
        swipe.down(pointer({ pointerType: 'pen', clientX: 200, clientY: 300, timeStamp: 0 }));
        swipe.move(pointer({ pointerType: 'pen', clientX: 60, clientY: 305, timeStamp: 100 }));
        swipe.up(pointer({ pointerType: 'pen', clientX: 60, clientY: 305, timeStamp: 110 }));
        expect(ends).toEqual([1]);
    });

    it('snaps back when the browser cancels, a dialog opens, or a second finger comes', () => {
        gesture({ dx: -150, lift: false });
        swipe.cancel(pointer({}));
        expect(ends).toEqual([0]);
        // Moves after the cancel do nothing.
        swipe.move(pointer({ clientX: 0, clientY: 300, timeStamp: 1500 }));
        swipe.up(pointer({ clientX: 0, clientY: 300, timeStamp: 1510 }));
        expect(ends).toEqual([0]);

        gesture({ dx: -150, lift: false });
        enabled = false;
        swipe.move(pointer({ clientX: 20, clientY: 300, timeStamp: 1400 }));
        expect(ends).toEqual([0, 0]);
        enabled = true;

        gesture({ dx: -150, lift: false });
        swipe.down(pointer({ pointerId: 2, clientX: 300, clientY: 400, timeStamp: 1350 }));
        expect(ends).toEqual([0, 0, 0]);
        // Neither finger swipes on.
        swipe.move(pointer({ pointerId: 2, clientX: 100, clientY: 400, timeStamp: 1400 }));
        expect(swipe.active).toBe(false);
    });

    it('ignores the moves of other pointers and a cancel of another pointer', () => {
        gesture({ dx: -30, steps: 3, lift: false });
        const count = drags.length;
        swipe.move(pointer({ pointerId: 7, clientX: 0, clientY: 300, timeStamp: 1350 }));
        swipe.cancel(pointer({ pointerId: 7 }));
        expect(drags.length).toBe(count);
        expect(swipe.dragging).toBe(true);
        swipe.up(pointer({ clientX: 50, clientY: 300, timeStamp: 1400 }));
        expect(ends).toEqual([1]);
    });

    it('does nothing for a tap', () => {
        swipe.down(pointer({ clientX: 200, clientY: 300, timeStamp: 0 }));
        swipe.move(pointer({ clientX: 202, clientY: 301, timeStamp: 30 }));
        swipe.up(pointer({ clientX: 202, clientY: 301, timeStamp: 60 }));
        expect(drags).toEqual([]);
        expect(ends).toEqual([]);
        expect(swipe.active).toBe(false);
    });
});

describe('binding to the swipe area', () => {
    let documentListeners;

    beforeEach(() => {
        documentListeners = {};
        vi.stubGlobal('window', { innerWidth: 390 });
        vi.stubGlobal('document', {
            visibilityState: 'visible',
            addEventListener: (type, listener) => { documentListeners[type] = listener; },
            removeEventListener: (type) => { delete documentListeners[type]; },
        });
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    const area = () => {
        const listeners = {};
        return {
            listeners,
            getBoundingClientRect: () => ({ width: 366 }),
            addEventListener: (type, listener, options) => { listeners[`${type}${options === true ? ':capture' : ''}`] = { listener, options }; },
            removeEventListener: (type, listener, options) => { delete listeners[`${type}${options === true ? ':capture' : ''}`]; },
            fire(type, fields) {
                const event = { pointerId: 1, pointerType: 'touch', isPrimary: true, target: { matches: () => false, parentElement: null }, timeStamp: performance.now(), ...fields };
                this.listeners[type]?.listener(event);
                return event;
            },
        };
    };

    it('listens passively and swallows the click after a swipe, not a normal tap', () => {
        const element = area();
        const ends = [];
        const unbind = bindWeekSwipe(element, { onEnd: (direction) => ends.push(direction) });
        for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) expect(element.listeners[type].options).toEqual({ passive: true });

        const click = () => {
            const event = { preventDefault: vi.fn(), stopPropagation: vi.fn() };
            element.listeners['click:capture'].listener(event);
            return event;
        };
        expect(click().preventDefault).not.toHaveBeenCalled();

        element.fire('pointerdown', { clientX: 250, clientY: 300 });
        element.fire('pointermove', { clientX: 200, clientY: 302 });
        element.fire('pointermove', { clientX: 100, clientY: 304 });
        element.fire('pointerup', { clientX: 100, clientY: 304 });
        expect(ends).toEqual([1]);
        expect(click().preventDefault).toHaveBeenCalled();
        // Only once.
        expect(click().preventDefault).not.toHaveBeenCalled();

        unbind();
        expect(Object.keys(element.listeners)).toEqual([]);
        expect(documentListeners).toEqual({});
    });

    it('ends a swipe when the page is hidden', () => {
        const element = area();
        const ends = [];
        bindWeekSwipe(element, { onEnd: (direction) => ends.push(direction) });
        element.fire('pointerdown', { clientX: 250, clientY: 300 });
        element.fire('pointermove', { clientX: 150, clientY: 302 });
        document.visibilityState = 'hidden';
        documentListeners.visibilitychange();
        expect(ends).toEqual([0]);
    });
});
