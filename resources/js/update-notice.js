// «Neue Version verfügbar» (store `update` in app.js, notice in app.blade.php; pure rules, tests in
// tests/js/update-notice.test.js). The notice must never be in the way: it only shows while the server is
// reachable (applying the update reloads the app, which offline would come back from the old cache or fail),
// «Später» hides it for this session, and after `UPDATE_SNOOZE` it comes back (installed apps stay open for days).
// A new app start shows it again (the dismissal is not stored).

/** How long «Später» hides the notice (ms): about 12 hours. */
export const UPDATE_SNOOZE = 12 * 60 * 60 * 1000;

/** Sync states in which the server is not reachable (see the `sync` store in app.js). */
const UNREACHABLE = ['offline', 'error', 'broken'];

/**
 * The server can be reached: the device is online and the sync does not report it offline or failing.
 *
 * @param {boolean} online navigator.onLine / sync.online
 * @param {string} status sync status
 */
export function serverReachable(online, status) {
    return Boolean(online) && !UNREACHABLE.includes(status);
}

/**
 * Whether the notice is shown.
 *
 * @param {object} state
 * @param {boolean} state.ready a new version waits (the service worker's onNeedRefresh came)
 * @param {boolean} state.online
 * @param {string} state.status sync status
 * @param {number|null} state.dismissedAt time of «Später» in this session (ms), null: not dismissed
 * @param {number} state.now current time (ms)
 */
export function updateNoticeVisible({ ready, online, status, dismissedAt = null, now }) {
    if (!ready || !serverReachable(online, status)) return false;

    return dismissedAt === null || now - dismissedAt >= UPDATE_SNOOZE;
}
