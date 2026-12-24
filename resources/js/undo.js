// Undoable deletions: rows are hidden immediately, the actual delete runs after a
// few seconds (or when the app goes to the background). Deleting late keeps the
// sync simple: a deleted document is never revived.
// The same toast carries short hints with a second action, e.g. «Milch aufgebraucht.» with «Nachkaufen» and
// «Rückgängig» (pantry-hint.js): `schedule([], message, noop, restore, { action, delay, key })`; the shopping lists'
// «Milch erledigt.» with «In den Vorrat» keeps its group of ticked items in `data` (checkoff-hint.js).

const DELAY = 5000;

export function createUndoStore() {
    return {
        // id => true, reactive through Alpine.store
        pending: {},
        toast: null,
        timer: null,
        commit: null,

        init() {
            // iOS may kill a backgrounded PWA without further events.
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'hidden') this.flush();
            });
            window.addEventListener('pagehide', () => this.flush());
        },

        hidden(id) {
            return this.pending[id] === true;
        },

        /**
         * @param {string|string[]} ids rows to hide until the deletion is final
         * @param {string} message toast text
         * @param {() => Promise<void>} remove the actual deletion
         * @param {() => Promise<void>} [restore] runs on undo (e.g. removes a copy made already)
         * @param {object} [options]
         * @param {{ label: string, run: () => void }} [options.action] a second button next to «Rückgängig»: closes the
         *        toast (keeps the change, like the timeout) and runs
         * @param {number} [options.delay] ms until the toast goes (default 5 s)
         * @param {string} [options.key] identifies the toast (dismiss(key))
         * @param {object} [options.data] kept with the toast (`toast.data`), e.g. the items of a grouped hint
         */
        schedule(ids, message, remove, restore = null, { action = null, delay = DELAY, key = null, data = null } = {}) {
            this.flush();
            ids = [].concat(ids);
            ids.forEach((id) => { this.pending[id] = true; });

            this.commit = async () => {
                this.commit = null;
                try {
                    await remove();
                } finally {
                    ids.forEach((id) => delete this.pending[id]);
                }
            };
            this.toast = { message, ids, restore, action, key, data };
            this.timer = setTimeout(() => this.flush(), delay);
        },

        /** The second button of the toast: the change stays (like the timeout), then its action runs. */
        runAction() {
            const action = this.toast?.action;
            this.flush();
            action?.run();
        },

        /** Closes the toast of `key` (the change stays), other toasts are left alone. */
        dismiss(key) {
            if (key && this.toast?.key === key) this.flush();
        },

        undo() {
            clearTimeout(this.timer);
            this.toast?.ids.forEach((id) => delete this.pending[id]);
            this.toast?.restore?.();
            this.toast = null;
            this.commit = null;
        },

        flush() {
            clearTimeout(this.timer);
            this.toast = null;
            this.commit?.();
        },
    };
}
