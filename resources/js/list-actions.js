// Actions of a list (pure, used by app.js `listActions`, tested in tests/js/list-actions.test.js). The same
// actions everywhere a list is shown: the rows of the lists overview (#/), the «…» of a place in the
// Vorrat (#/pantry) and the «…» in the header of a list page (#/list/<id>, also a place). Since places are
// no longer on the overview, the Vorrat and the list page are the only ways to share them.

/**
 * Ids of the actions of a list, in menu order: `edit` (rename dialog, everyone), `share` (owner, logged in;
 * also places of the Vorrat), then `delete` (owner) or `leave` (member shared by email; members through
 * a household leave the household, not the list).
 *
 * @param {{ is_owner?: boolean, households?: object[] }} list
 * @param {{ loggedIn?: boolean }} context
 * @returns {('edit'|'share'|'leave'|'delete')[]}
 */
export function listActionIds(list, { loggedIn = false } = {}) {
    const owner = list?.is_owner !== false;
    const ids = ['edit'];
    if (loggedIn && owner) ids.push('share');
    if (owner) ids.push('delete');
    else if (!list.households?.length) ids.push('leave');

    return ids;
}
