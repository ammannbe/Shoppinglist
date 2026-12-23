import { describe, expect, it } from 'vitest';
import {
    activePlan, addDays, againEntry, capSnapshot, daysBetween, doneChanges, entryIngredients, entryOfKey, entryRecipe, entryServingsChanges, foldPastDays, groupEntries, inHistory,
    householdSize, isOpenEntry, isoWeek, linkKey, listAddedChanges, localDate, localOnly, movedWindow, nextEntryPosition, normalizePersons, openEntryOf, orderChanges, personsDefault,
    plannedOfPlan, RECIPE_MAX_BYTES, recipeSnapshot, relativeWeek, sameSlot, scheduleChanges, shiftedOrder, slotEntries, slotOf, snapshotBytes, sortPlans, unscheduleChanges,
    weekOffset, weekStart, windowDays,
} from '../../resources/js/meal-plan.js';

const entry = (fields) => ({ id: fields.id ?? 'e', meal_plan_id: 'p', state: 'saved', date: null, meal: null, persons: null, kind: 'recipe', title: 'Suppe', recipe: null, list_added_at: null, ...fields });

describe('dates and the week', () => {
    it('uses local calendar days without time zones', () => {
        expect(localDate(new Date(2026, 11, 12, 23, 30))).toBe('2026-12-12');
        expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
        expect(addDays('2026-03-29', 1)).toBe('2026-03-30');
        expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
        expect(windowDays('2026-12-07')).toEqual(['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13']);
    });

    it('starts the week on Monday', () => {
        // Saturday, Sunday, Monday, across a year and a DST change.
        expect(weekStart('2026-12-12')).toBe('2026-12-07');
        expect(weekStart('2026-12-13')).toBe('2026-12-07');
        expect(weekStart('2026-12-14')).toBe('2026-12-14');
        expect(weekStart('2027-01-01')).toBe('2026-12-28');
        expect(weekStart('2026-03-29')).toBe('2026-03-23');
    });

    it('counts calendar days across months, years and DST changes', () => {
        expect(daysBetween('2026-12-21', '2026-12-28')).toBe(7);
        expect(daysBetween('2026-12-28', '2026-12-21')).toBe(-7);
        expect(daysBetween('2026-12-30', '2027-01-02')).toBe(3);
        expect(daysBetween('2026-03-28', '2026-03-30')).toBe(2);
    });

    it('numbers the calendar weeks like ISO 8601 («KW»)', () => {
        expect(isoWeek('2026-12-23')).toEqual({ week: 52, year: 2026 });
        // 2026 starts on a Thursday: 53 weeks, the last one reaches into January.
        expect(isoWeek('2026-12-28')).toEqual({ week: 53, year: 2026 });
        expect(isoWeek('2027-01-03')).toEqual({ week: 53, year: 2026 });
        expect(isoWeek('2027-01-04')).toEqual({ week: 1, year: 2027 });
        expect(isoWeek('2026-01-01')).toEqual({ week: 1, year: 2026 });
        // The end of December can be week 1 of the next year.
        expect(isoWeek('2024-12-30')).toEqual({ week: 1, year: 2025 });
        expect(isoWeek('2021-01-01')).toEqual({ week: 53, year: 2020 });
        expect(isoWeek('2026-03-30')).toEqual({ week: 14, year: 2026 });
    });

    it('names a week relative to the current one', () => {
        // Wednesday 23.12.: the current week starts on Monday 21.12.
        expect(weekOffset('2026-12-21', '2026-12-23')).toBe(0);
        expect(weekOffset('2026-12-28', '2026-12-23')).toBe(1);
        expect(weekOffset('2026-12-14', '2026-12-23')).toBe(-1);
        expect(weekOffset('2027-01-11', '2026-12-27')).toBe(3);
        expect(relativeWeek(0)).toEqual({ key: 'This week' });
        expect(relativeWeek(1)).toEqual({ key: 'Next week' });
        expect(relativeWeek(-1)).toEqual({ key: 'Last week' });
        expect(relativeWeek(3)).toEqual({ key: 'In :count weeks', count: 3 });
        expect(relativeWeek(-2)).toEqual({ key: ':count weeks ago', count: 2 });
    });
});

describe('groups of the Menüplan tab', () => {
    // Saturday: the week runs from Monday 7.12. to Sunday 13.12.
    const today = '2026-12-12';
    const entries = [
        entry({ id: 'saved', position: 2 }),
        entry({ id: 'saved-first', position: 1 }),
        entry({ id: 'tonight', state: 'scheduled', date: today, meal: 'dinner' }),
        entry({ id: 'breakfast', state: 'scheduled', date: '2026-12-13', meal: 'breakfast', kind: 'text', title: 'Müesli' }),
        entry({ id: 'thursday', state: 'scheduled', date: '2026-12-10', meal: 'lunch' }),
        entry({ id: 'last-week', state: 'scheduled', date: '2026-12-06', meal: 'lunch' }),
        entry({ id: 'done-today', state: 'done', date: today, meal: 'lunch' }),
        entry({ id: 'done-old', state: 'done', date: '2026-12-01' }),
        entry({ id: 'later', state: 'scheduled', date: '2026-12-20', meal: 'dinner' }),
    ];

    it('splits bookmarked, the days of the week (Monday to Sunday) and the derived history', () => {
        const groups = groupEntries(entries, { today });
        expect(groups.saved.map((each) => each.id)).toEqual(['saved-first', 'saved']);
        expect(groups.days).toHaveLength(7);
        expect(groups.days[0]).toMatchObject({ date: '2026-12-07', today: false });
        expect(groups.days[5]).toMatchObject({ date: today, today: true });
        expect(groups.days[5].meals.dinner.map((each) => each.id)).toEqual(['tonight']);
        expect(groups.days[5].meals.lunch.map((each) => each.id)).toEqual(['done-today']);
        expect(groups.days[6].meals.breakfast.map((each) => each.id)).toEqual(['breakfast']);
        // Earlier days of this week stay in the week, not in the history.
        expect(groups.days[3].meals.lunch.map((each) => each.id)).toEqual(['thursday']);
        // Newest first; scheduled entries before this Monday and done ones count as history, nothing is written.
        expect(groups.history.map((each) => each.id)).toEqual(['done-today', 'last-week', 'done-old']);
        expect(groups.days.flatMap((day) => Object.values(day.meals).flat()).map((each) => each.id)).not.toContain('later');
    });

    it('folds the past days of the current week away and starts at today', () => {
        const { past, shown, pastEntries } = foldPastDays(groupEntries(entries, { today }).days, today);
        expect(past.map((day) => day.date)).toEqual(['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11']);
        expect(shown.map((day) => day.date)).toEqual([today, '2026-12-13']);
        // Only the Thursday has an entry before today.
        expect(pastEntries).toBe(1);
        // Another week: all days, nothing folded.
        const next = foldPastDays(groupEntries(entries, { today, start: '2026-12-14' }).days, today);
        expect([next.past.length, next.shown.length, next.pastEntries]).toEqual([0, 7, 0]);
        // Monday: nothing to fold.
        expect(foldPastDays(groupEntries([], { today: '2026-12-07' }).days, '2026-12-07').past).toEqual([]);
    });

    it('can be browsed by whole weeks', () => {
        const groups = groupEntries(entries, { today, start: '2026-12-14' });
        expect(groups.days[0].date).toBe('2026-12-14');
        expect(groups.days.some((day) => day.today)).toBe(false);
        expect(groups.days[6].meals.dinner.map((each) => each.id)).toEqual(['later']);
        expect(groupEntries(entries, { today, start: '2026-11-30' }).days[6].meals.lunch.map((each) => each.id)).toEqual(['last-week']);
    });

    it('knows what is history', () => {
        expect(inHistory(entry({ state: 'done' }), today)).toBe(true);
        expect(inHistory(entry({ state: 'done', date: '2026-12-13' }), today)).toBe(true);
        expect(inHistory(entry({ state: 'scheduled', date: '2026-12-06' }), today)).toBe(true);
        expect(inHistory(entry({ state: 'scheduled', date: '2026-12-07' }), today)).toBe(false);
        expect(inHistory(entry({ state: 'scheduled', date: '2026-12-11' }), today)).toBe(false);
        expect(inHistory(entry({ state: 'scheduled', date: today }), today)).toBe(false);
        expect(inHistory(entry({ state: 'saved' }), today)).toBe(false);
    });

    it('keeps «open» as today or later (planner), independent of the week', () => {
        expect(isOpenEntry(entry({ state: 'scheduled', date: '2026-12-11' }), today)).toBe(false);
        expect(inHistory(entry({ state: 'scheduled', date: '2026-12-11' }), today)).toBe(false);
        expect(isOpenEntry(entry({ state: 'scheduled', date: today }), today)).toBe(true);
    });
});

describe('persons default', () => {
    it('takes the largest household, else the last used value, else 1', () => {
        expect(personsDefault({ plan: { household_size: 4 }, lastUsed: '2' })).toBe(4);
        const plan = { household_size: null, households: [{ id: 'h1' }, { id: 'h2' }] };
        expect(personsDefault({ plan, households: [{ id: 'h1', members: 2 }, { id: 'h2', members: 5 }, { id: 'h3', members: 9 }] })).toBe(5);
        expect(personsDefault({ plan: { households: [] }, households: [{ id: 'h3', members: 9 }], lastUsed: '3' })).toBe(3);
        expect(personsDefault({ lastUsed: 'x' })).toBe(1);
        expect(personsDefault()).toBe(1);
        expect(normalizePersons('2.6')).toBe(3);
        expect(normalizePersons(0)).toBe(null);
        expect(normalizePersons(500)).toBe(100);
    });

    it('knows the household size of a plan (the planner\'s persons default), null without a household', () => {
        const plan = { household_size: null, households: [{ id: 'h1' }, { id: 'h2' }] };
        expect(householdSize({ plan, households: [{ id: 'h1', members: 2 }, { id: 'h2', members: 5 }] })).toBe(5);
        expect(householdSize({ plan: { household_size: 3 } })).toBe(3);
        expect(householdSize({ plan: { households: [] }, households: [{ id: 'h1', members: 4 }] })).toBeNull();
        expect(householdSize()).toBeNull();
    });
});

describe('transitions', () => {
    const today = '2026-12-12';

    it('schedules, unschedules and marks done', () => {
        expect(scheduleChanges('2026-12-13', 'lunch')).toEqual({ state: 'scheduled', date: '2026-12-13', meal: 'lunch' });
        expect(scheduleChanges('2026-12-13', 'snack').meal).toBe('dinner');
        expect(unscheduleChanges()).toEqual({ state: 'saved', date: null, meal: null });
        expect(doneChanges(entry({ state: 'scheduled', date: '2026-12-13', meal: 'lunch' }), today)).toEqual({ state: 'done', date: '2026-12-13', meal: 'lunch' });
        expect(doneChanges(entry({}), today)).toEqual({ state: 'done', date: today, meal: null });
    });

    it('puts on a list: with a day it stays scheduled, otherwise it is done', () => {
        expect(listAddedChanges(entry({ state: 'scheduled', date: '2026-12-14', meal: 'dinner' }), 99, today)).toEqual({ list_added_at: 99 });
        expect(listAddedChanges(entry({ state: 'saved' }), 99, today)).toEqual({ state: 'done', date: today, meal: null, list_added_at: 99 });
    });

    it('plans an earlier entry again as a new bookmarked one', () => {
        const done = entry({ id: 'old', state: 'done', date: '2026-12-01', persons: 2, recipe: { key: 'r1', ingredients: [] }, list_added_at: 5 });
        expect(againEntry(done, { id: 'new', persons: 4 })).toEqual({
            id: 'new', meal_plan_id: 'p', state: 'saved', date: null, meal: null, persons: 4, kind: 'recipe', title: 'Suppe', recipe: { key: 'r1', ingredients: [] }, list_added_at: null,
        });
    });

    it('applies the servings check to the entry', () => {
        const own = entry({ persons: 2, recipe: { key: 'r1', base_servings: 4 } });
        expect(entryServingsChanges(own, { servings: 3 })).toEqual({ persons: 3 });
        expect(entryServingsChanges(own, { base_servings: 2, servings_checked: true })).toEqual({ recipe: { key: 'r1', base_servings: 2, servings_checked: true } });
    });
});

describe('recipes and entries', () => {
    it('snapshots a saved recipe with its id as link key and the planner key', () => {
        const snapshot = recipeSnapshot({ id: 'uuid-1', key: 'idea-x', source: 'ai', name: 'Curry', servings: 2, ingredients: [{ name: 'Reis' }], draft_url: 'x', planned: true });
        expect(snapshot).toEqual({ source: 'ai', servings: 2, ingredients: [{ name: 'Reis' }], key: 'uuid-1', suggestion_key: 'idea-x' });
        expect(recipeSnapshot({ key: 'recipe-5', source: 'recipes', recipe_id: 5 }, null)).toMatchObject({ key: null, suggestion_key: 'recipe-5', recipe_id: 5 });
    });

    it('caps large snapshots like the server', () => {
        const capped = capSnapshot({ source: 'ai', instructions: 'a'.repeat(RECIPE_MAX_BYTES), ingredients: [{ name: 'Reis' }] });
        expect(capped).not.toHaveProperty('instructions');
        expect(capped.ingredients).toHaveLength(1);
    });

    it('resolves item links: the saved recipe first, then the entry', () => {
        const entries = [entry({ id: 'e1', recipe: { key: 'r1' } }), entry({ id: 'e2' })];
        expect(entryOfKey(entries, 'r1').id).toBe('e1');
        expect(entryOfKey(entries, 'e2').id).toBe('e2');
        expect(entryOfKey(entries, 'unknown')).toBe(null);
        expect(linkKey(entries[0])).toBe('r1');
        expect(linkKey(entries[1])).toBe('e2');
    });

    it('turns an entry into a recipe for the dialog', () => {
        expect(entryRecipe(entry({ id: 'e1', persons: 3, recipe: { key: 'r1', suggestion_key: 'idea-x', source: 'ai', servings: 2 } })))
            .toMatchObject({ id: 'r1', key: 'idea-x', name: 'Suppe', source: 'ai', servings: 3, entryId: 'e1' });
        expect(entryRecipe(entry({ kind: 'text', title: 'Müesli' }))).toMatchObject({ id: null, source: 'text', name: 'Müesli' });
    });

    it('lists the planner’s planned recipes of the active plan', () => {
        const entries = [
            entry({ id: 'a', position: 2, recipe: { key: 'r1', suggestion_key: 'idea-a' } }),
            entry({ id: 'b', position: 1, state: 'scheduled', date: '2026-12-13', meal: 'dinner', recipe: { key: 'r2', suggestion_key: 'idea-b' } }),
            entry({ id: 'c', state: 'scheduled', date: '2026-12-13', meal: 'lunch', list_added_at: 5, recipe: { key: 'r3', suggestion_key: 'idea-c' } }),
            entry({ id: 'd', state: 'done', recipe: { key: 'r4', suggestion_key: 'idea-d' } }),
            entry({ id: 'e', kind: 'text', title: 'Müesli' }),
            entry({ id: 'f', meal_plan_id: 'other', recipe: { key: 'r6', suggestion_key: 'idea-f' } }),
        ];
        const planned = plannedOfPlan(entries, 'p', [{ id: 'r1', draft_url: 'https://draft', instructions: 'Neu' }]);
        expect(planned.map((recipe) => recipe.entryId)).toEqual(['b', 'a']);
        expect(planned[1]).toMatchObject({ id: 'r1', key: 'idea-a', draft_url: 'https://draft', instructions: 'Neu', planned: true });
        expect(openEntryOf(entries, 'p', { id: 'r2' }, '2026-12-12').id).toBe('b');
        expect(openEntryOf(entries, 'p', { key: 'idea-a' }, '2026-12-12').id).toBe('a');
        expect(openEntryOf(entries, 'p', { id: 'r4' }, '2026-12-12')).toBe(null);
    });

    it('plans a recipe again as a new entry unless it is bookmarked or scheduled from today on and not on a list', () => {
        const recipe = { key: 'r1', suggestion_key: 'idea-a' };
        const today = '2026-12-12';
        const open = [
            entry({ id: 'saved', recipe }),
            entry({ id: 'today', state: 'scheduled', date: today, meal: 'dinner', recipe }),
            entry({ id: 'later', state: 'scheduled', date: '2026-12-14', meal: 'lunch', recipe }),
        ];
        const closed = [
            entry({ id: 'listed', state: 'scheduled', date: '2026-12-14', meal: 'dinner', list_added_at: 5, recipe }),
            entry({ id: 'past', state: 'scheduled', date: '2026-12-11', meal: 'dinner', recipe }),
            entry({ id: 'done', state: 'done', date: '2026-12-10', recipe }),
            entry({ id: 'undated', state: 'scheduled', date: null, recipe }),
        ];
        expect(open.every((each) => isOpenEntry(each, today))).toBe(true);
        expect(closed.some((each) => isOpenEntry(each, today))).toBe(false);
        // Re-planning a favourite never moves an entry on a list, of a past day or done.
        expect(openEntryOf(closed, 'p', { id: 'r1' }, today)).toBe(null);
        expect(openEntryOf(closed, 'p', { key: 'idea-a' }, today)).toBe(null);
        expect(openEntryOf([...closed, open[2]], 'p', { id: 'r1' }, today).id).toBe('later');
    });

    it('scales the ingredients to the persons', () => {
        const soup = entry({ persons: 6, recipe: { servings: 4, ingredients: [{ name: 'Kürbis', amount: 500, unit: 'g' }, { name: 'Salz', amount: null }, { name: '' }] } });
        expect(entryIngredients(soup)).toEqual([{ name: 'Kürbis', amount: 750, unit: 'g' }, { name: 'Salz', amount: null, unit: null }]);
        expect(entryIngredients(entry({ kind: 'text' }))).toEqual([]);
    });
});

describe('snapshot size', () => {
    it('counts UTF-8 bytes like the server (umlauts twice, slashes unescaped)', () => {
        expect(snapshotBytes({ a: 'ä/' })).toBe('{"a":"ä/"}'.length + 1);
        // 20 000 umlauts are 40 000 bytes: over the limit although the string is shorter.
        const capped = capSnapshot({ source: 'ai', instructions: 'ü'.repeat(20_000), ingredients: [{ name: 'Rüebli' }] });
        expect(capped.instructions).toBeUndefined();
        expect(capped.ingredients).toEqual([{ name: 'Rüebli' }]);
        expect(snapshotBytes(capped)).toBeLessThanOrEqual(RECIPE_MAX_BYTES);
    });
});

describe('week window', () => {
    it('moves along to the new week, a browsed week stays', () => {
        // Saturday → Sunday: still the same week.
        expect(movedWindow({ today: '2026-12-12', start: '2026-12-07' }, '2026-12-13')).toEqual({ today: '2026-12-13', start: '2026-12-07' });
        // Sunday → Monday: the current week moves along.
        expect(movedWindow({ today: '2026-12-13', start: '2026-12-07' }, '2026-12-14')).toEqual({ today: '2026-12-14', start: '2026-12-14' });
        // Several days later (app in the background over the weekend).
        expect(movedWindow({ today: '2026-12-11', start: '2026-12-07' }, '2026-12-15')).toEqual({ today: '2026-12-15', start: '2026-12-14' });
        // A week the user browsed to stays.
        expect(movedWindow({ today: '2026-12-13', start: '2026-12-21' }, '2026-12-14')).toEqual({ today: '2026-12-14', start: '2026-12-21' });
    });

    it('shows last week\'s entries once, in the history, after the week changed', () => {
        const { today, start } = movedWindow({ today: '2026-12-13', start: '2026-12-07' }, '2026-12-14');
        const sunday = entry({ id: 'y', state: 'scheduled', date: '2026-12-13', meal: 'dinner' });
        const groups = groupEntries([sunday], { today, start });
        expect(groups.history.map((each) => each.id)).toEqual(['y']);
        expect(groups.days.flatMap((day) => Object.values(day.meals).flat()).map((each) => each.id)).toEqual([]);
    });
});

describe('plans', () => {
    it('knows plans the server never confirmed', () => {
        expect(localOnly({ id: 'a', updated_at: null })).toBe(true);
        expect(localOnly({ id: 'a' })).toBe(true);
        expect(localOnly({ id: 'a', updated_at: '2026-12-12 10:00:00.000' })).toBe(false);
    });

    it('sorts by position and name and keeps the last chosen one', () => {
        const plans = sortPlans([{ id: 'b', name: 'Ferien', position: null }, { id: 'a', name: 'Wochenplan', position: 1 }, { id: 'c', name: 'Arbeit', position: null }]);
        expect(plans.map((plan) => plan.id)).toEqual(['a', 'c', 'b']);
        expect(activePlan(plans, 'b').id).toBe('b');
        expect(activePlan(plans, 'gone').id).toBe('a');
        expect(activePlan([], 'x')).toBe(null);
    });
});

describe('slots (several entries per meal)', () => {
    const entries = [
        entry({ id: 'saved-b', position: 4 }),
        entry({ id: 'saved-a', position: 1 }),
        entry({ id: 'dinner-2', state: 'scheduled', date: '2026-12-14', meal: 'dinner', position: 3 }),
        entry({ id: 'dinner-1', state: 'scheduled', date: '2026-12-14', meal: 'dinner', position: 2 }),
        entry({ id: 'done', state: 'done', date: '2026-12-14', meal: 'dinner', position: 5 }),
        entry({ id: 'odd-meal', state: 'scheduled', date: '2026-12-14', meal: 'snack', position: 6 }),
        entry({ id: 'lunch', state: 'scheduled', date: '2026-12-14', meal: 'lunch', position: 7 }),
        entry({ id: 'done-no-day', state: 'done', date: null }),
    ];

    it('knows the slot of an entry: «Vorgemerkt», a meal of a day, none for a done entry without a day', () => {
        expect(slotOf(entry({ state: 'saved', date: '2026-12-14', meal: 'lunch' }))).toEqual({ date: null, meal: null });
        expect(slotOf(entry({ state: 'scheduled', date: '2026-12-14', meal: 'lunch' }))).toEqual({ date: '2026-12-14', meal: 'lunch' });
        expect(slotOf(entry({ state: 'scheduled', date: '2026-12-14', meal: 'snack' }))).toEqual({ date: '2026-12-14', meal: 'dinner' });
        expect(slotOf(entry({ state: 'done', date: null }))).toBe(null);
        expect(sameSlot({ date: null, meal: null }, { date: null, meal: 'lunch' })).toBe(true);
        expect(sameSlot({ date: '2026-12-14', meal: 'lunch' }, { date: '2026-12-14', meal: 'dinner' })).toBe(false);
        expect(sameSlot(null, { date: null, meal: null })).toBe(false);
    });

    it('lists the entries of a slot in their order, like the groups of the tab', () => {
        expect(slotEntries(entries, { date: null, meal: null }).map((each) => each.id)).toEqual(['saved-a', 'saved-b']);
        expect(slotEntries(entries, { date: '2026-12-14', meal: 'dinner' }).map((each) => each.id)).toEqual(['dinner-1', 'dinner-2', 'done', 'odd-meal']);
        expect(slotEntries(entries, { date: '2026-12-14', meal: 'lunch' }).map((each) => each.id)).toEqual(['lunch']);
        expect(slotEntries(entries, { date: '2026-12-15', meal: 'lunch' })).toEqual([]);
        // The groups of the tab show the same order.
        const day = groupEntries(entries, { today: '2026-12-14' }).days[0];
        expect(day.meals.dinner.map((each) => each.id)).toEqual(['dinner-1', 'dinner-2', 'done', 'odd-meal']);
    });

    it('appends an entry moved in from another slot by writing only that entry', () => {
        const slot = [entry({ id: 'a', position: 2 }), entry({ id: 'b', position: 3 }), entry({ id: 'moved', position: 1 })];
        expect(orderChanges(slot, ['a', 'b', 'moved'], 8, ['moved'])).toEqual([{ id: 'moved', position: 8 }]);
        // In front: the slot's positions are handed out in the new order, the last one gets a new one.
        expect(orderChanges(slot, ['moved', 'a', 'b'], 8, ['moved'])).toEqual([{ id: 'moved', position: 2 }, { id: 'a', position: 3 }, { id: 'b', position: 8 }]);
        // Into an empty slot.
        expect(orderChanges([entry({ id: 'moved', position: 1 })], ['moved'], 8, ['moved'])).toEqual([{ id: 'moved', position: 8 }]);
    });

    it('reorders within a slot with the positions it has (only changed ones)', () => {
        const slot = [entry({ id: 'a', position: 2 }), entry({ id: 'b', position: 5 }), entry({ id: 'c', position: 9 })];
        expect(orderChanges(slot, ['b', 'a', 'c'], 12)).toEqual([{ id: 'b', position: 2 }, { id: 'a', position: 5 }]);
        expect(orderChanges(slot, ['a', 'b', 'c'], 12)).toEqual([]);
        // Older entries without a position, and equal positions, get new ones after the plan's last.
        expect(orderChanges([entry({ id: 'a', position: null }), entry({ id: 'b', position: 3 })], ['a', 'b'], 12)).toEqual([{ id: 'a', position: 3 }, { id: 'b', position: 12 }]);
        expect(orderChanges([entry({ id: 'a', position: 3 }), entry({ id: 'b', position: 3 })], ['b', 'a'], 12)).toEqual([{ id: 'b', position: 12 }, { id: 'a', position: 13 }]);
        expect(nextEntryPosition([entry({ position: 4 }), entry({ position: null })])).toBe(5);
    });

    it('moves an id up or down, not past the edges', () => {
        expect(shiftedOrder(['a', 'b', 'c'], 'b', -1)).toEqual(['b', 'a', 'c']);
        expect(shiftedOrder(['a', 'b', 'c'], 'b', 1)).toEqual(['a', 'c', 'b']);
        expect(shiftedOrder(['a', 'b', 'c'], 'a', -1)).toBe(null);
        expect(shiftedOrder(['a', 'b', 'c'], 'c', 1)).toBe(null);
        expect(shiftedOrder(['a', 'b', 'c'], 'x', 1)).toBe(null);
        // Dragging a row from index 0 to 2.
        expect(shiftedOrder(['a', 'b', 'c'], 'a', 2)).toEqual(['b', 'c', 'a']);
    });
});
