import Alpine from 'alpinejs';

/** How long the offline tooltip stays (ms). */
export const OFFLINE_TIP_TIME = 4000;

/**
 * Offline tooltip of buttons that need a connection (`<x-offline-tip key="…">`, planner searches, «Aus Foto
 * erfassen» in the Vorrat, «Suchen» in the Menüplan add dialog): offline the button is greyed out
 * (`aria-disabled`, still clickable) and a tap shows «Dafür braucht es eine Internetverbindung.» above it for a
 * few seconds or until the next tap elsewhere (outside `[data-offline-anchor]`). Spread into an Alpine
 * component and call `watchOfflineTip()` from its `init()`.
 */
export function offlineTips() {
    let timer = null;

    return {
        // Key of the button whose tooltip is shown, null: none.
        offlineTip: null,

        watchOfflineTip() {
            document.addEventListener('pointerdown', (event) => {
                if (this.offlineTip && !event.target.closest?.('[data-offline-anchor]')) this.hideOfflineTip();
            });
            window.addEventListener('online', () => this.hideOfflineTip());
        },

        isOnline() {
            return navigator.onLine && Alpine.store('sync').online !== false;
        },

        /** Offline tap on a button that needs the connection: the tooltip above it for a few seconds. */
        showOfflineTip(key) {
            this.offlineTip = key;
            clearTimeout(timer);
            timer = setTimeout(() => this.hideOfflineTip(), OFFLINE_TIP_TIME);
        },

        hideOfflineTip() {
            clearTimeout(timer);
            this.offlineTip = null;
        },

        /** Online: true; offline: shows the tooltip of `key` and returns false (the action is not started). */
        requireOnline(key) {
            if (this.isOnline()) return true;
            this.showOfflineTip(key);

            return false;
        },
    };
}
