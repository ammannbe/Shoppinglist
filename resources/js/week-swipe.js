// Swipe between the weeks of the Menüplan (resources/js/recipe-history.js): a small pointer gesture recogniser that
// never takes the vertical scrolling. The swipe area has `touch-action: pan-y pinch-zoom` (markup), so the browser
// keeps scrolling and zooming itself and only hands horizontal moves over; once it scrolls it cancels the pointer
// (pointercancel) and the gesture ends. All listeners are passive, nothing is prevented. Only touch and pen swipe;
// mouse users have ‹ › and the arrow keys (keyDirection). Pure decisions are exported for tests/js/week-swipe.test.js.

export const SWIPE = {
    // Movement (px) before the direction is decided.
    lock: 10,
    // A movement counts as horizontal only within this angle of the horizontal axis (degrees), i.e. at least 60° away
    // from vertical (Android's ViewPager: about 27°); anything steeper is scrolling and the gesture is dropped.
    maxAngle: 30,
    // Starts this close (px) to the left or right screen edge belong to the system (iOS Safari's back swipe, Android's
    // back gesture).
    edge: 24,
    // Distance that changes the week: a quarter of the swipe area, at least 56 px, at most 120 px.
    ratio: 0.25,
    minDistance: 56,
    maxDistance: 120,
    // A quick flick changes it with less distance: px/ms over the last `window` ms, in the direction of the swipe and
    // at least `flickDistance` px.
    flick: 0.4,
    flickDistance: 24,
    window: 100,
};

/**
 * Direction of a gesture after moving `dx`/`dy` px: null while it moved less than `lock` px, 'x' when it is
 * horizontal (within `maxAngle` of the horizontal axis), else 'y' (scrolling).
 *
 * @returns {'x'|'y'|null}
 */
export function lockAxis(dx, dy, { lock = SWIPE.lock, maxAngle = SWIPE.maxAngle } = {}) {
    const x = Math.abs(dx);
    const y = Math.abs(dy);
    if (Math.hypot(x, y) < lock) return null;

    return y <= x * Math.tan((maxAngle * Math.PI) / 180) ? 'x' : 'y';
}

/** Distance (px) a swipe needs to change the week in an area `width` px wide. */
export function commitDistance(width, { ratio = SWIPE.ratio, minDistance = SWIPE.minDistance, maxDistance = SWIPE.maxDistance } = {}) {
    return Math.min(Math.max(width * ratio, minDistance), maxDistance);
}

/**
 * Result of a horizontal swipe: 1 = next week (the finger moved to the left), −1 = previous week, 0 = snap back.
 *
 * @param {{ dx: number, velocity?: number, width: number }} swipe velocity in px/ms (negative: to the left)
 */
export function swipeResult({ dx, velocity = 0, width }, options = {}) {
    const { flick, flickDistance } = { ...SWIPE, ...options };
    const direction = dx < 0 ? 1 : -1;
    if (Math.abs(dx) >= commitDistance(width, options)) return direction;
    if (Math.abs(dx) >= flickDistance && Math.abs(velocity) >= flick && Math.sign(velocity) === Math.sign(dx)) return direction;

    return 0;
}

/** Whether a gesture starts at a screen edge (left to the system's back gestures). */
export function atEdge(x, viewportWidth, edge = SWIPE.edge) {
    return x < edge || x > viewportWidth - edge;
}

// Starts on these belong to the element: fields and sliders, sortable rows (they drag), explicit opt-outs.
const IGNORED = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="slider"], [data-sort-id], [data-no-swipe]';

/**
 * Whether a gesture starting on `target` belongs to something else than the week swipe: fields, sliders, sortable
 * rows, `[data-no-swipe]`, or a horizontally scrollable element between the target and the swipe area `root`.
 *
 * @param {object} [options] `style(element)`: computed style (tests pass a stub)
 */
export function ignoredTarget(target, root, { style = (element) => getComputedStyle(element) } = {}) {
    for (let element = target; element && element !== root; element = element.parentElement) {
        if (element.matches?.(IGNORED)) return true;
        if (element.scrollWidth > element.clientWidth + 1 && ['auto', 'scroll'].includes(style(element).overflowX)) return true;
    }

    return false;
}

// Focus in these keeps the arrow keys (text cursor, select options, menus).
const KEY_FIELDS = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="slider"], [role="listbox"], [role="menu"], [role="combobox"]';

/**
 * Week of an arrow key: −1 (←), 1 (→) or 0 (other keys, with a modifier such as Alt+← = browser back, while typing
 * or in a select/menu, or handled already).
 */
export function keyDirection(event) {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return 0;
    const direction = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    if (!direction) return 0;
    const target = event.target;
    if (target?.isContentEditable || target?.closest?.(KEY_FIELDS)) return 0;

    return direction;
}

/**
 * Swipe recogniser without DOM: feed it pointer events (`pointerId`, `pointerType`, `isPrimary`, `clientX`,
 * `clientY`, `timeStamp`, `target`). While a horizontal swipe follows the finger it calls `onDrag(dx)`, at its end
 * `onEnd(direction)` (−1, 1, or 0 = snap back). Ignored: mouse pointers, a start at a screen edge or on an ignored
 * target, and everything while `enabled()` is false (a dialog, a menu, moving an entry). Ended without a change
 * (`onEnd(0)` when it was dragging): a vertical movement first (the browser scrolls), pointercancel, a second finger
 * (pinch), or `enabled()` turning false.
 *
 * @param {object} handlers
 * @param {() => boolean} [handlers.enabled]
 * @param {(target: object) => boolean} [handlers.ignore]
 * @param {() => number} [handlers.width] width of the swipe area (px)
 * @param {() => number} [handlers.viewport] width of the window (px)
 * @param {(dx: number) => void} [handlers.onDrag]
 * @param {(direction: number) => void} [handlers.onEnd]
 * @param {object} [handlers.options] overrides of SWIPE
 */
export function createWeekSwipe({ enabled = () => true, ignore = () => false, width = () => 360, viewport = () => 390, onDrag = () => {}, onEnd = () => {}, options = {} } = {}) {
    const config = { ...SWIPE, ...options };
    let gesture = null;

    const finish = (direction) => {
        const dragging = gesture?.axis === 'x';
        gesture = null;
        if (dragging) onEnd(direction);
    };

    return {
        /** A finger is down on the area (decided or not). */
        get active() {
            return gesture !== null;
        },

        /** A horizontal swipe follows the finger. */
        get dragging() {
            return gesture?.axis === 'x';
        },

        down(event) {
            // A second finger: pinch or two-finger scrolling, never a swipe.
            if (gesture) {
                finish(0);
                return;
            }
            if (event.pointerType === 'mouse' || event.isPrimary === false) return;
            if (!enabled() || atEdge(event.clientX, viewport(), config.edge) || ignore(event.target)) return;
            gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, axis: null, samples: [{ x: event.clientX, t: event.timeStamp }] };
        },

        move(event) {
            if (!gesture || event.pointerId !== gesture.id) return;
            if (!enabled()) {
                finish(0);
                return;
            }
            const dx = event.clientX - gesture.x;
            const dy = event.clientY - gesture.y;
            if (!gesture.axis) {
                gesture.axis = lockAxis(dx, dy, config);
                if (!gesture.axis) return;
                // Scrolling belongs to the browser: the gesture is dropped for good.
                if (gesture.axis === 'y') {
                    gesture = null;
                    return;
                }
            }
            gesture.samples.push({ x: event.clientX, t: event.timeStamp });
            while (gesture.samples.length > 2 && gesture.samples[0].t < event.timeStamp - config.window) gesture.samples.shift();
            onDrag(dx);
        },

        up(event) {
            if (!gesture || event.pointerId !== gesture.id) return;
            if (gesture.axis !== 'x') {
                gesture = null;
                return;
            }
            const first = gesture.samples[0];
            const elapsed = event.timeStamp - first.t;
            const velocity = elapsed > 0 ? (event.clientX - first.x) / elapsed : 0;
            finish(swipeResult({ dx: event.clientX - gesture.x, velocity, width: width() }, config));
        },

        /** pointercancel (the browser took the gesture over), the page hidden, or the caller gave up. */
        cancel(event) {
            if (!gesture || (event && event.pointerId !== undefined && event.pointerId !== gesture.id)) return;
            finish(0);
        },
    };
}

/**
 * Binds the recogniser to the swipe area `element` (passive pointer listeners; the markup sets `touch-action:
 * pan-y pinch-zoom`). A click right after a swipe (a browser may still send one) is swallowed, a hidden page ends the
 * gesture. Returns a function that removes the listeners.
 *
 * @param {HTMLElement} element
 * @param {{ enabled?: () => boolean, onDrag?: (dx: number) => void, onEnd?: (direction: number) => void, options?: object }} handlers
 */
export function bindWeekSwipe(element, { enabled, onDrag, onEnd, options } = {}) {
    let swallowUntil = 0;
    const swipe = createWeekSwipe({
        enabled,
        onDrag,
        options,
        ignore: (target) => ignoredTarget(target, element),
        width: () => element.getBoundingClientRect().width,
        viewport: () => window.innerWidth,
        onEnd: (direction) => {
            swallowUntil = performance.now() + 400;
            onEnd?.(direction);
        },
    });
    const listeners = {
        pointerdown: (event) => swipe.down(event),
        pointermove: (event) => swipe.move(event),
        pointerup: (event) => swipe.up(event),
        pointercancel: (event) => swipe.cancel(event),
    };
    const swallowClick = (event) => {
        if (performance.now() > swallowUntil) return;
        swallowUntil = 0;
        event.preventDefault();
        event.stopPropagation();
    };
    const hidden = () => {
        if (document.visibilityState === 'hidden') swipe.cancel();
    };
    for (const [type, listener] of Object.entries(listeners)) element.addEventListener(type, listener, { passive: true });
    element.addEventListener('click', swallowClick, true);
    document.addEventListener('visibilitychange', hidden);

    return () => {
        for (const [type, listener] of Object.entries(listeners)) element.removeEventListener(type, listener);
        element.removeEventListener('click', swallowClick, true);
        document.removeEventListener('visibilitychange', hidden);
        swipe.cancel();
    };
}
