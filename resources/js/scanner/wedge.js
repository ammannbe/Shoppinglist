// Keyboard-wedge scanners (USB/Bluetooth HID): they type the code plus Enter (or Tab), much faster than a person.
// `createWedgeDetector` (pure, tested with simulated key events) recognises such bursts: at least `minLength`
// characters with at most `maxGap` ms between the keys, ended by Enter/Tab right after the last character.
// `installWedge` listens on the window (capture) and routes a scan:
// - a focused field marked `data-wedge` (the «Code» field of a product, the search of #/products) gets the event
//   `code-scanned` (detail { raw }); the Enter is swallowed, the field decides what to do;
// - no text field focused and no dialog open: `code-scanned` on the window (the app's scan result handler);
// - an open dialog with a shown `data-wedge` field (no text field focused): that field gets it;
// - any other focused text field or dialog: ignored (the keys are typed as usual).

export const WEDGE_MIN_LENGTH = 8;
export const WEDGE_MAX_GAP = 35;

/**
 * @param {object} [options]
 * @param {number} [options.minLength]
 * @param {number} [options.maxGap] ms between two keys of a burst (people type 80+ ms apart)
 */
export function createWedgeDetector({ minLength = WEDGE_MIN_LENGTH, maxGap = WEDGE_MAX_GAP } = {}) {
    let buffer = '';
    let last = -Infinity;

    return {
        /**
         * One keydown: returns the scanned text when Enter/Tab ends a burst, otherwise null.
         *
         * @param {{ key: string, timeStamp: number, ctrlKey?: boolean, metaKey?: boolean, altKey?: boolean }} event
         */
        key(event) {
            const time = event.timeStamp;
            if (event.key === 'Enter' || event.key === 'Tab') {
                const scanned = buffer.length >= minLength && time - last <= maxGap ? buffer : null;
                buffer = '';

                return scanned;
            }
            if (event.key?.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) {
                // Shift (upper case letters of a code) is no character and keeps the burst.
                if (event.key !== 'Shift') buffer = '';
                return null;
            }
            if (time - last > maxGap) buffer = '';
            buffer += event.key;
            last = time;

            return null;
        },

        /** Whether a burst is running (its keys are not typed by a person). */
        active(time) {
            return buffer.length > 0 && time - last <= maxGap;
        },

        reset() {
            buffer = '';
        },
    };
}

/**
 * Where a scan goes (see above): the element to dispatch `code-scanned` on, `window`, or null (ignored).
 *
 * @param {Element|null} focused document.activeElement
 * @param {Document} doc
 * @param {(element: Element|null) => boolean} isTextEntry
 */
export function wedgeTarget(focused, doc, isTextEntry) {
    if (focused?.closest?.('[data-wedge]')) return focused.closest('[data-wedge]');
    if (focused && isTextEntry(focused)) return null;
    const dialogs = [...doc.querySelectorAll('dialog[open]')];
    // Only a field that is shown (not in a closed «Codes» section or hidden).
    if (dialogs.length) return [...dialogs.at(-1).querySelectorAll('[data-wedge]')].find((field) => field.getClientRects().length > 0) ?? null;

    return window;
}

/**
 * Starts listening (capture phase, before the fields and forms). `enabled()` false (preferences.scan_wedge) turns
 * it off. Returns a function that stops it.
 */
export function installWedge({ enabled = () => true, isTextEntry, detector = createWedgeDetector() } = {}) {
    const onKey = (event) => {
        if (!enabled()) return;
        const scanned = detector.key(event);
        if (scanned === null) return;
        const target = wedgeTarget(document.activeElement, document, isTextEntry);
        if (!target) return;
        // The Enter of the scanner must not submit the field's form or add an item.
        event.preventDefault();
        event.stopPropagation();
        // Not bubbling: a field's scan must not reach the window's handler too.
        target.dispatchEvent(new CustomEvent('code-scanned', { detail: { raw: scanned } }));
    };
    window.addEventListener('keydown', onKey, true);

    return () => window.removeEventListener('keydown', onKey, true);
}
