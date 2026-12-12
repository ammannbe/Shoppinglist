import { describe, expect, it } from 'vitest';
import { listActionIds } from '../../resources/js/list-actions.js';

describe('list actions', () => {
    it('lets the owner share a place of the Vorrat like a shopping list', () => {
        expect(listActionIds({ kind: 'pantry', is_owner: true }, { loggedIn: true })).toEqual(['edit', 'share', 'delete']);
        expect(listActionIds({ kind: 'shopping', is_owner: true }, { loggedIn: true })).toEqual(['edit', 'share', 'delete']);
        // Created on the device and not synced yet: no is_owner, still the owner's.
        expect(listActionIds({ kind: 'pantry' }, { loggedIn: true })).toEqual(['edit', 'share', 'delete']);
    });

    it('offers no sharing without an account', () => {
        expect(listActionIds({ kind: 'pantry', is_owner: true }, { loggedIn: false })).toEqual(['edit', 'delete']);
        expect(listActionIds({ kind: 'pantry' })).toEqual(['edit', 'delete']);
    });

    it('lets members leave places shared by email, not ones shared through a household', () => {
        expect(listActionIds({ kind: 'pantry', is_owner: false, households: [] }, { loggedIn: true })).toEqual(['edit', 'leave']);
        expect(listActionIds({ kind: 'pantry', is_owner: false, households: [{ id: 'h', name: 'WG' }] }, { loggedIn: true })).toEqual(['edit']);
    });
});
