import { describe, expect, it } from 'vitest';
import { ACTION_PREFIX, switcherChoice, switcherOptions } from '../../resources/js/view-switcher.js';

const views = [{ value: 'all', label: 'Alle Listen' }, { value: 'a', label: 'Wocheneinkauf (4)' }];
const actions = [{ id: 'new', label: 'Neue Liste …', run: () => {} }];

describe('view switcher', () => {
    it('lists the views, then the actions', () => {
        expect(switcherOptions(views, actions, 'a')).toEqual([
            ...views,
            { value: `${ACTION_PREFIX}new`, label: 'Neue Liste …', action: true },
        ]);
        expect(switcherOptions(views, [], '')).toEqual(views);
    });

    it('keeps an unknown shown view as hidden placeholder (not synced yet)', () => {
        expect(switcherOptions(views, [], 'x')[0]).toEqual({ value: 'x', label: '–', placeholder: true });
    });

    it('tells a chosen view from an action', () => {
        expect(switcherChoice('a', actions, 'all')).toEqual({ action: null, view: 'a' });
        expect(switcherChoice('all', actions, 'all')).toEqual({ action: null, view: null });
        expect(switcherChoice(`${ACTION_PREFIX}new`, actions, 'a')).toEqual({ action: actions[0], view: null });
        expect(switcherChoice(`${ACTION_PREFIX}gone`, actions, 'a')).toEqual({ action: null, view: null });
    });
});
