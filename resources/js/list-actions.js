// Actions of a list (pure, used by app.js `listActions`, tested in tests/js/list-actions.test.js). The same
// actions everywhere a list is shown: the rows of «Alle Listen» (#/), the «…» of a place in «Alle Orte»
// (#/pantry) and the «…» of the view switcher when one list (#/list/<id>) or one place (#/pantry/<id>) is
// shown. Places are not in the lists tab, so the Vorrat is the only way to share them.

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
