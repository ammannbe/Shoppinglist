import { describe, expect, it } from 'vitest';
import {
    legacyOptions, linkImportedSuggestions, migrateState, needsDishDetails, newSuggestions, OPTION_DEFAULTS, plannerOptions, plannerSelection, recipePayload,
    rejectSuggestion, REJECTED_LIMIT, remoteIsNewer, scaledIngredients, sheetDays, sheetItems, sheetListItems, sheetOutcome, sheetTarget, suggestionExclude, WISHES, withPersons,
    sheetBlocked, sheetHasDay, sheetSaveDisabled, SHEET_BOOKMARK, SETTINGS_POPUP, settingsInPopup, settingsSummary,
    changedOptions, nextOffersPage, OFFERS_PAGE_RESET_OPTIONS, offersPage, offersPageAfter, suggestionRequest, SYNCED_KEYS, syncedState, wishesText, withoutPlanned, foundRows,
} from '../../resources/js/planner-state.js';
import { addDays, plannedOfPlan } from '../../resources/js/meal-plan.js';

describe('syncedState', () => {
    it('keeps only the suggestions, the rejected ones and the name search, as plain values', () => {
        const state = { suggestions: [{ key: 'idea-1', name: 'Omelette' }], rejected: [], query: 'Lasagne', found: [], offers_page: 2, busy: 'Loading', error: 'x', persons: 4, sheet: { recipe: {} }, offersNotice: 'x' };

        expect(SYNCED_KEYS).toEqual(['suggestions', 'rejected', 'query', 'found', 'offers_page']);
        expect(syncedState(state)).toEqual({ suggestions: [{ key: 'idea-1', name: 'Omelette' }], rejected: [], query: 'Lasagne', found: [], offers_page: 2 });
    });

    it('drops data URLs', () => {
        expect(syncedState({ suggestions: [{ key: 'idea-1', image: 'data:image/jpeg;base64,AAAA' }] })).toEqual({ suggestions: [{ key: 'idea-1', image: null }] });
    });
});

describe('migrateState', () => {
    it('keeps the suggestions (without their selection), the rejected ones and the search of an older state', () => {
        const old = {
            offerIds: ['a'], offers: [{ id: 'b', selected: true }], pantry: [{ name: 'Reis', selected: true }], servings: 3, count: 4, ideas: false, wishes: 'schnell',
            suggestions: [
                { key: 'recipe-5', name: 'Lasagne', url: 'https://recipes.test/5', selected: true, saved: true, planned_id: 'r1' },
                { key: 'idea-1', name: 'Omelette', selected: false, saved: false },
                { name: 'without key' },
            ],
            rejected: [{ key: 'idea-2', name: 'Tacos', recipe_id: null }],
            items: [{ name: 'Hackfleisch', recipes: ['Lasagne'] }], builtRecipes: [{ name: 'Lasagne', key: 'r1' }], target: 'l1', listName: 'Woche',
        };

        expect(migrateState(old)).toEqual({
            suggestions: [{ key: 'recipe-5', name: 'Lasagne', url: 'https://recipes.test/5' }, { key: 'idea-1', name: 'Omelette' }],
            rejected: [{ key: 'idea-2', name: 'Tacos', recipe_id: null }],
        });
    });

    it('keeps the current shape and tolerates anything else', () => {
        const current = { suggestions: [{ key: 'idea-1', name: 'Omelette' }], rejected: [], query: 'Risotto', found: [{ key: 'recipe-7', name: 'Risotto' }], offers_page: 3 };

        expect(migrateState(current)).toEqual(current);
        expect(migrateState({ offers_page: -2 })).toEqual({ offers_page: 0 });
        expect(migrateState({ offers_page: 'x' })).toEqual({ offers_page: 0 });
        expect(migrateState({ query: 'x'.repeat(150), found: 'broken' })).toEqual({ query: 'x'.repeat(100) });
        expect(migrateState(null)).toEqual({});
        expect(migrateState([])).toEqual({});
    });
});

describe('plannerOptions', () => {
    it('gives the defaults without stored options and drops invalid values', () => {
        expect(plannerOptions(null)).toEqual(OPTION_DEFAULTS);
        expect(plannerOptions({ persons: 0, count: 50, ideas: 'yes', wishes: ['quick', 'spicy', 'quick'], wish_text: 7, use_offers: null })).toEqual({
            ...OPTION_DEFAULTS, count: 10, wishes: ['quick'],
        });
    });

    it('drops the retired wish chips (vegan, no pork, light)', () => {
        expect(WISHES.map((wish) => wish.key)).toEqual(['vegetarian', 'quick', 'no_fish', 'child_friendly']);
        expect(plannerOptions({ wishes: ['vegan', 'quick', 'no_pork', 'light', 'child_friendly'] }).wishes).toEqual(['quick', 'child_friendly']);
    });

    it('keeps the last set options', () => {
        const stored = { persons: 2, count: 5, ideas: false, wishes: ['vegetarian'], wish_text: 'mit Reis', use_offers: false, use_pantry: false, household_size: null };

        expect(plannerOptions(stored)).toEqual(stored);
    });

    it('starts with the household size of a plan shared with a household, until the persons are set for it', () => {
        // Set before the plan was shared with a household of 3: the household wins.
        expect(plannerOptions({ persons: 2, household_size: null }, { householdSize: 3 }).persons).toBe(3);
        // Set with the household of 3 (overridden in place): the set value stays.
        expect(plannerOptions({ persons: 5, household_size: 3 }, { householdSize: 3 }).persons).toBe(5);
        // Another household size: its size again.
        expect(plannerOptions({ persons: 5, household_size: 3 }, { householdSize: 4 })).toMatchObject({ persons: 4, household_size: 4 });
        // No stored persons: the household size, else the default.
        expect(plannerOptions({}, { householdSize: 6 }).persons).toBe(6);
        expect(plannerOptions({ persons: 2 }).persons).toBe(2);
    });
});

describe('legacyOptions', () => {
    it('takes the options of the former wizard once', () => {
        expect(legacyOptions({ servings: 3, count: 4, ideas: false, wishes: 'schnell' })).toEqual({
            persons: 3, count: 4, ideas: false, wishes: [], wish_text: 'schnell', use_offers: true, use_pantry: true, household_size: null,
        });
        expect(legacyOptions({ suggestions: [] })).toBeNull();
        expect(legacyOptions(null)).toBeNull();
    });
});

describe('withPersons', () => {
    it('sets the planner persons as wanted servings of the shown recipes, batches keep their units', () => {
        const idea = { key: 'idea-1', source: 'ai', servings: 4, ingredients_servings: 4 };
        const own = { key: 'recipe-1', source: 'recipes', recipe_servings: 4, serving_type: 'Personen', servings: 4 };
        const cake = { key: 'recipe-2', source: 'recipes', recipe_servings: 1, serving_type: 'Blech', servings: 1 };
        const result = withPersons([idea, own, cake], 2);

        expect(result.map((recipe) => recipe.servings)).toEqual([2, 2, 1]);
        // The base the ingredients of an idea are written for stays.
        expect(result[0].ingredients_servings).toBe(4);
        expect(result[2]).toBe(cake);
        // Nothing to change: the same array (no state change, nothing synced).
        expect(withPersons(result, 2)).toBe(result);
        expect(withPersons([idea], 0)[0]).toBe(idea);
    });
});

describe('wishesText', () => {
    it('joins the labels of the chosen chips and the free text', () => {
        const label = (key) => ({ vegetarian: 'vegetarisch', quick: 'schnell' })[key] ?? key;

        expect(wishesText(['quick', 'vegetarian'], ' mit Reis ', label)).toBe('vegetarisch, schnell, mit Reis');
        expect(wishesText([], '', label)).toBeNull();
        expect(wishesText(['unknown'], '', label)).toBeNull();
        expect(wishesText([], 'x'.repeat(600))).toHaveLength(500);
    });
});

describe('plannerSelection', () => {
    it('matches a recipe planned again with the offers and the Vorrat unless switched off', () => {
        expect(plannerSelection(null, ['Reis', 'Milch', 'Reis'])).toEqual({ use_offers: true, pantry: ['Reis', 'Milch'] });
        expect(plannerSelection({ use_offers: false, use_pantry: false }, ['Reis'])).toEqual({ use_offers: false, pantry: [] });
    });
});

describe('sheetOutcome', () => {
    const at = 1_765_000_000_000;
    const today = '2026-12-12';

    it('list + day: scheduled and on a list', () => {
        expect(sheetOutcome({ toList: true, toPlan: true, when: '2026-12-14', meal: 'lunch', at, today }))
            .toEqual({ state: 'scheduled', date: '2026-12-14', meal: 'lunch', list_added_at: at });
    });

    it('list only: done today', () => {
        expect(sheetOutcome({ toList: true, toPlan: false, when: '2026-12-14', meal: 'lunch', at, today })).toEqual({ state: 'done', date: today, meal: null, list_added_at: at });
        expect(sheetOutcome({ toList: true, at, today })).toEqual({ state: 'done', date: today, meal: null, list_added_at: at });
    });

    it('Menüplan day only: scheduled without list', () => {
        expect(sheetOutcome({ toList: false, toPlan: true, when: '2026-12-13', meal: 'breakfast', at, today }))
            .toEqual({ state: 'scheduled', date: '2026-12-13', meal: 'breakfast', list_added_at: null });
    });

    it('Menüplan «Vormerken» only: saved; with the list: saved and on a list', () => {
        expect(sheetOutcome({ toList: false, toPlan: true, when: SHEET_BOOKMARK, meal: '', at, today })).toEqual({ state: 'saved', date: null, meal: null, list_added_at: null });
        expect(sheetOutcome({ toList: true, toPlan: true, when: SHEET_BOOKMARK, meal: '', at, today })).toEqual({ state: 'saved', date: null, meal: null, list_added_at: at });
    });

    it('nothing chosen: no entry', () => {
        expect(sheetOutcome({ toList: false, toPlan: false, at, today })).toBeNull();
        expect(sheetOutcome({ toList: false, toPlan: true, when: '', at, today })).toBeNull();
    });
});

describe('sheetBlocked', () => {
    const base = { toList: true, toPlan: false, when: '', meal: '', target: 'l1', listName: '', loading: false, saving: false };

    it('needs at least one of both checkboxes', () => {
        expect(sheetBlocked({ ...base, toList: false }, 3)).toBe('Tick the shopping list or the meal plan.');
        expect(sheetBlocked(base, 3)).toBeNull();
    });

    it('the list needs a ticked ingredient and a chosen or named list', () => {
        expect(sheetBlocked(base, 0)).toBe('Tick at least one ingredient.');
        expect(sheetBlocked({ ...base, target: null }, 2)).toBe('Choose a list.');
        expect(sheetBlocked({ ...base, target: '', listName: '  ' }, 2)).toBe('Name the new list.');
        expect(sheetBlocked({ ...base, target: '', listName: 'Woche' }, 2)).toBeNull();
        // Unticked list: its fields do not matter.
        expect(sheetBlocked({ ...base, toList: false, toPlan: true, when: SHEET_BOOKMARK, target: null }, 0)).toBeNull();
    });

    it('the Menüplan needs an explicit «Wann?» and, for a day, a meal', () => {
        expect(sheetBlocked({ ...base, toPlan: true }, 2)).toBe('Choose a day or “Bookmark”.');
        expect(sheetBlocked({ ...base, toPlan: true, when: '2026-12-14' }, 2)).toBe('Choose a meal.');
        expect(sheetBlocked({ ...base, toPlan: true, when: '2026-12-14', meal: 'dinner' }, 2)).toBeNull();
        expect(sheetBlocked({ ...base, toPlan: true, when: SHEET_BOOKMARK }, 2)).toBeNull();
        expect(sheetHasDay('2026-12-14')).toBe(true);
        expect(sheetHasDay(SHEET_BOOKMARK)).toBe(false);
        expect(sheetHasDay('')).toBe(false);
    });

    it('«Speichern» is also disabled while saving and while the list ingredients load', () => {
        expect(sheetSaveDisabled(base, 2)).toBe(false);
        expect(sheetSaveDisabled({ ...base, saving: true }, 2)).toBe(true);
        expect(sheetSaveDisabled({ ...base, loading: true }, 0)).toBe(true);
        // Menüplan only: the ingredients may still load.
        expect(sheetSaveDisabled({ ...base, toList: false, toPlan: true, when: SHEET_BOOKMARK, loading: true }, 0)).toBe(false);
        expect(sheetSaveDisabled(null, 0)).toBe(true);
    });
});

describe('planner settings', () => {
    it('are in the popup once results are shown (SETTINGS_POPUP with-results)', () => {
        expect(SETTINGS_POPUP).toBe('with-results');
        expect(settingsInPopup({ suggestions: [], searched: null })).toBe(false);
        expect(settingsInPopup({ suggestions: [{ key: 'idea-1' }] })).toBe(true);
        expect(settingsInPopup({ suggestions: [], searched: 'Risotto' })).toBe(true);
        expect(settingsInPopup({})).toBe(false);
    });

    it('can be flipped with one value', () => {
        expect(settingsInPopup({ suggestions: [] }, 'without-results')).toBe(true);
        expect(settingsInPopup({ suggestions: [{ key: 'idea-1' }] }, 'without-results')).toBe(false);
        expect(settingsInPopup({ suggestions: [] }, 'always')).toBe(true);
        expect(settingsInPopup({ suggestions: [{ key: 'idea-1' }] }, 'never')).toBe(false);
    });

    it('summarise the options in one line', () => {
        const t = (key, replace = {}) => ({ Offers: 'Aktionen', Pantry: 'Vorrat', '1 person': '1 Person', ':count people': ':count Personen', ':count suggestions': ':count Vorschläge', '1 suggestion': '1 Vorschlag', ':count wishes': ':count Wünsche', '1 wish': '1 Wunsch' })[key].replace(':count', replace.count);

        expect(settingsSummary({ persons: 4, count: 3, use_offers: true, use_pantry: true }, 0, t)).toBe('4 Personen · 3 Vorschläge · Aktionen · Vorrat');
        expect(settingsSummary({ persons: 1, count: 1, use_offers: false, use_pantry: true }, 2, t)).toBe('1 Person · 1 Vorschlag · Vorrat · 2 Wünsche');
        expect(settingsSummary({ persons: 2, count: 5, use_offers: true, use_pantry: false }, 1, t)).toBe('2 Personen · 5 Vorschläge · Aktionen · 1 Wunsch');
    });
});

describe('sheetItems', () => {
    const items = [{ name: 'Kürbis', at_home: false }, { name: 'Zwiebeln', at_home: true }, { name: 'Bouillon', at_home: false }];

    it('leaves the items of the Vorrat unticked', () => {
        expect(sheetItems(items).map((item) => item.selected)).toEqual([true, false, true]);
    });

    it('keeps what the user changed when the items are loaded again', () => {
        const shown = [{ name: 'Kürbis', at_home: false, selected: false }, { name: 'Zwiebeln', at_home: true, selected: false }, { name: 'Bouillon', at_home: false, selected: true }];
        const reloaded = sheetItems([{ name: 'kürbis', amount: 2, at_home: false }, { name: 'Zwiebeln', at_home: true }, { name: 'Salz', at_home: false }], shown);

        expect(reloaded.map((item) => [item.name, item.selected])).toEqual([['kürbis', false], ['Zwiebeln', false], ['Salz', true]]);
        expect(reloaded[0].amount).toBe(2);
    });
});

describe('sheetTarget', () => {
    const lists = [{ id: 'a' }, { id: 'b' }];

    it('takes the last used list, else the only one', () => {
        expect(sheetTarget(lists, 'b')).toEqual({ target: 'b', mode: 'add' });
        expect(sheetTarget([{ id: 'a' }], 'gone')).toEqual({ target: 'a', mode: 'add' });
    });

    it('asks to pick one of several or to name a new one, never silently', () => {
        expect(sheetTarget(lists, 'gone')).toEqual({ target: null, mode: 'pick' });
        expect(sheetTarget(lists, null)).toEqual({ target: null, mode: 'pick' });
        expect(sheetTarget([], 'a')).toEqual({ target: '', mode: 'create' });
    });
});

describe('sheetListItems', () => {
    it('puts the ticked items with shop, note and the recipe link on the list', () => {
        const items = [
            { name: 'Kürbis', amount: 500, unit: 'g', store: 'C', note: 'Aktion −30 %', at_home: false, offer: 'Butternut', selected: true },
            { name: 'Zwiebeln', amount: 1, unit: null, store: null, note: null, at_home: true, selected: false },
            { name: 'Salz', amount: null, selected: true },
        ];

        expect(sheetListItems(items, { name: 'Kürbissuppe', url: 'https://recipes.test/5', key: 'e1' })).toEqual([
            { name: 'Kürbis', amount: 500, unit: 'g', note: 'Aktion −30 %', stores: ['C'], recipes: [{ name: 'Kürbissuppe', url: 'https://recipes.test/5', key: 'e1' }] },
            { name: 'Salz', amount: null, unit: null, note: null, stores: [], recipes: [{ name: 'Kürbissuppe', url: 'https://recipes.test/5', key: 'e1' }] },
        ]);
    });
});

describe('scaledIngredients', () => {
    it('scales an idea from the servings it was written for (offline)', () => {
        const idea = { servings: 4, ingredients_servings: 2, ingredients: [{ name: 'Eier', amount: 4, unit: 'Stk.' }, { name: 'Salz', amount: null }, { amount: 1 }] };

        expect(scaledIngredients(idea, 3)).toEqual([
            { name: 'Eier', amount: 6, unit: 'Stk.', store: null, note: null, at_home: false },
            { name: 'Salz', amount: null, unit: null, store: null, note: null, at_home: false },
        ]);
        expect(scaledIngredients({ servings: 2, ingredients: [{ name: 'Reis', amount: 150, unit: 'g' }] }, 3)[0].amount).toBe(225);
    });
});

describe('sheetDays', () => {
    it('offers today and the next six days', () => {
        expect(sheetDays('2026-12-30', addDays)).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04', '2027-01-05']);
    });
});

describe('remoteIsNewer', () => {
    it('takes the server state only if it is newer', () => {
        expect(remoteIsNewer({ updated_at: 10 }, { state: {}, updated_at: 20 })).toBe(true);
        expect(remoteIsNewer({ updated_at: 20 }, { state: {}, updated_at: 20 })).toBe(false);
        expect(remoteIsNewer({ updated_at: 30 }, { state: {}, updated_at: 20 })).toBe(false);
        expect(remoteIsNewer({ updated_at: 0 }, { state: null, updated_at: 0 })).toBe(false);
        expect(remoteIsNewer(null, { state: { offers: [] }, updated_at: 1 })).toBe(true);
    });
});

describe('foundRows', () => {
    // Benjamin 2026-12-27: «Lasagne» was bookmarked in the Menüplan, the planner's name search then said
    // «Kein Rezept in Ammanns Best gefunden.» because the hit was dropped like a planned suggestion.
    const found = [{ key: 'recipe-7', recipe_id: 7, name: 'Lasagne' }, { key: 'recipe-9', recipe_id: 9, name: 'Lasagne verde' }];

    it('keeps a found recipe that is bookmarked or scheduled already and marks it', () => {
        const planned = [{ key: 'recipe-7', state: 'saved', planned: true }, { key: 'recipe-9', state: 'scheduled', planned: true }];

        expect(foundRows(found, planned)).toEqual([
            { key: 'recipe-7', recipe_id: 7, name: 'Lasagne', plannedState: 'saved' },
            { key: 'recipe-9', recipe_id: 9, name: 'Lasagne verde', plannedState: 'scheduled' },
        ]);
    });

    it('keeps a recipe bookmarked in the Menüplan add dialog (suggestion_key recipe-<id>)', () => {
        const entry = { id: 'e1', meal_plan_id: 'p1', kind: 'recipe', title: 'Lasagne', state: 'saved', position: 1, recipe: { key: null, suggestion_key: 'recipe-7', source: 'recipes' } };
        const planned = plannedOfPlan([entry], 'p1', []);

        expect(withoutPlanned(found, planned).map((recipe) => recipe.name)).toEqual(['Lasagne verde']);
        expect(foundRows(found, planned).map((recipe) => [recipe.name, recipe.plannedState ?? null])).toEqual([['Lasagne', 'saved'], ['Lasagne verde', null]]);
    });

    it('leaves the other hits unchanged, in the order of the recipe app', () => {
        expect(foundRows(found, [{ key: 'idea-1', state: 'saved' }, { key: null, state: 'saved' }])).toEqual(found);
        expect(foundRows(found, undefined)).toEqual(found);
        expect(foundRows(undefined, [])).toEqual([]);
    });
});

describe('withoutPlanned', () => {
    it('leaves out suggestions planned already', () => {
        expect(withoutPlanned([{ key: 'recipe-5' }, { key: 'idea-1' }], [{ id: 'r1', key: 'recipe-5' }])).toEqual([{ key: 'idea-1' }]);
        expect(withoutPlanned([{ key: 'idea-1' }], undefined)).toEqual([{ key: 'idea-1' }]);
    });
});

describe('suggestionExclude', () => {
    it('lists recipe ids and names of the given suggestions', () => {
        expect(suggestionExclude([{ recipe_id: 5, name: 'Lasagne' }, { recipe_id: null, name: 'Omelette' }]))
            .toEqual({ recipe_ids: [5], names: ['Lasagne', 'Omelette'] });
    });
});

describe('rejected suggestions', () => {
    const suggestions = [
        { key: 'recipe-5', recipe_id: 5, name: 'Lasagne' },
        { key: 'idea-1', name: 'Omelette', ingredients: [] },
    ];

    it('removes a rejected suggestion and remembers it for the run', () => {
        const result = rejectSuggestion(suggestions, [], suggestions[1]);

        expect(result.suggestions).toEqual([suggestions[0]]);
        expect(result.rejected).toEqual([{ key: 'idea-1', name: 'Omelette', recipe_id: null }]);
        expect(rejectSuggestion(result.suggestions, result.rejected, suggestions[0]).rejected.map((each) => each.key)).toEqual(['idea-1', 'recipe-5']);
    });

    it('keeps the latest rejected ones only', () => {
        const rejected = Array.from({ length: REJECTED_LIMIT }, (_, index) => ({ key: `idea-${index}`, name: `Gericht ${index}`, recipe_id: null }));
        const result = rejectSuggestion([], rejected, { key: 'idea-new', name: 'Neu' });

        expect(result.rejected).toHaveLength(REJECTED_LIMIT);
        expect(result.rejected[0].key).toBe('idea-1');
        expect(result.rejected.at(-1).key).toBe('idea-new');
    });

    it('is part of the synced state and of older states', () => {
        expect(SYNCED_KEYS).toContain('rejected');
        expect(syncedState({ rejected: [{ key: 'idea-1', name: 'Omelette', recipe_id: null }] })).toEqual({ rejected: [{ key: 'idea-1', name: 'Omelette', recipe_id: null }] });
        expect(migrateState({ suggestions: [], rejected: 'broken' }).rejected).toEqual([]);
        expect(migrateState({ suggestions: [] })).not.toHaveProperty('rejected');
    });
});

describe('suggestionRequest', () => {
    it('sends the planned and shown recipes as exclude and the rejected ones separately', () => {
        expect(suggestionRequest({
            planned: [{ key: 'recipe-7', recipe_id: 7, name: 'Chili' }],
            suggestions: [{ key: 'idea-1', name: 'Omelette' }],
            rejected: [{ key: 'recipe-5', recipe_id: 5, name: 'Lasagne' }, { key: 'idea-2', name: 'Tacos', recipe_id: null }],
            offers_page: 2,
        })).toEqual({
            exclude: { recipe_ids: [7], names: ['Chili', 'Omelette'] },
            rejected: { recipe_ids: [5], names: ['Lasagne', 'Tacos'] },
            offers_page: 2,
        });
    });

    it('sends nothing but the first page for a fresh search', () => {
        expect(suggestionRequest({ planned: [], suggestions: [], rejected: [] })).toEqual({ exclude: undefined, rejected: undefined, offers_page: 0 });
    });
});

describe('offers paging', () => {
    it('counts the consecutive searches: the page after the one the server used', () => {
        expect(nextOffersPage({ offers_page: 0 }, 0)).toBe(1);
        expect(nextOffersPage({ offers_page: 1 }, 1)).toBe(2);
        // The server wrapped around (page 3 of 3 pages is the first again).
        expect(nextOffersPage({ offers_page: 0, offers_wrapped: true }, 3)).toBe(1);
        // No paging (offers off, older server): count on from the page sent.
        expect(nextOffersPage({ offers_page: null }, 2)).toBe(3);
        expect(nextOffersPage({}, 0)).toBe(1);
    });

    it('sends three consecutive searches with the pages 0, 1, 2', () => {
        const state = { planned: [], suggestions: [], rejected: [], offers_page: 0 };
        const sent = [];
        for (let search = 0; search < 3; search++) {
            const request = suggestionRequest(state);
            sent.push(request.offers_page);
            state.offers_page = nextOffersPage({ offers_page: request.offers_page % 5 }, request.offers_page);
        }

        expect(sent).toEqual([0, 1, 2]);
    });

    it('advances only on suggestion searches and resets only on «Suche löschen», Aktionen, wishes and ideas', () => {
        // Suggestion searches (empty field) count on.
        let page = offersPageAfter(0, { type: 'suggestions', result: { offers_page: 0 } });
        page = offersPageAfter(page, { type: 'suggestions', result: { offers_page: 1 } });
        expect(page).toBe(2);
        // Name searches, typing and clearing the search text never touch it.
        for (const type of ['name-search', 'query-edited', 'query-cleared']) expect(offersPageAfter(page, { type })).toBe(2);
        // Persons, count and the Vorrat chip keep it; so do options without a change.
        for (const key of ['persons', 'count', 'use_pantry', 'household_size']) expect(offersPageAfter(page, { type: 'options', changed: [key] })).toBe(2);
        expect(offersPageAfter(page, { type: 'options', changed: [] })).toBe(2);
        // Aktionen chip, wishes (chips and free text) and the ideas switch reset it.
        expect(OFFERS_PAGE_RESET_OPTIONS).toEqual(['use_offers', 'wishes', 'wish_text', 'ideas']);
        for (const key of OFFERS_PAGE_RESET_OPTIONS) expect(offersPageAfter(page, { type: 'options', changed: ['persons', key] })).toBe(0);
        // «Suche löschen».
        expect(offersPageAfter(page, { type: 'clear' })).toBe(0);
    });

    it('names the options a change touched', () => {
        const before = { persons: 4, count: 3, ideas: true, wishes: ['quick'], wish_text: '', use_offers: true, use_pantry: true };
        expect(changedOptions(before, { ...before })).toEqual([]);
        expect(changedOptions(before, { ...before, persons: 2, use_pantry: false })).toEqual(['persons', 'use_pantry']);
        expect(changedOptions(before, { ...before, wishes: ['quick', 'vegetarian'] })).toEqual(['wishes']);
        expect(offersPageAfter(3, { type: 'options', changed: changedOptions(before, { ...before, persons: 6 }) })).toBe(3);
        expect(offersPageAfter(3, { type: 'options', changed: changedOptions(before, { ...before, ideas: false }) })).toBe(0);
    });

    it('takes only whole numbers from 0', () => {
        expect([offersPage(3), offersPage(-1), offersPage(1.5), offersPage('2'), offersPage(null), offersPage(1e9)]).toEqual([3, 0, 0, 2, 0, 10000]);
    });
});

describe('newSuggestions', () => {
    it('leaves out planned, shown and rejected recipes', () => {
        const found = [
            { key: 'recipe-5', recipe_id: 5, name: 'Lasagne' },
            { key: 'recipe-6', recipe_id: 6, name: 'Chili' },
            { key: 'recipe-7', recipe_id: 7, name: 'Risotto' },
            { key: 'idea-9', name: ' omelette ' },
            { key: 'idea-10', name: 'Burger' },
            { key: 'idea-10', name: 'Burger' },
            { key: 'idea-11', name: 'Tacos' },
        ];

        expect(newSuggestions(found, {
            planned: [{ key: 'recipe-6', recipe_id: 6, name: 'Chili' }],
            suggestions: [{ key: 'idea-1', name: 'Omelette' }],
            rejected: [{ key: 'recipe-5', recipe_id: 5, name: 'Lasagne' }, { key: 'idea-2', name: 'Tacos', recipe_id: null }],
        }).map((each) => each.key)).toEqual(['recipe-7', 'idea-10']);
    });
});

describe('linkImportedSuggestions', () => {
    const suggestions = [
        { key: 'idea-1', source: 'ai', name: 'Omelette', ingredients: [{ name: 'Eier' }], instructions: '1.', category: 'Eier', complexity: 'simple', savedUrl: 'https://recipes.test/import?draft=a', servings: 3, reason: 'Eier' },
        { key: 'recipe-5', source: 'recipes', recipe_id: 5, name: 'Lasagne' },
    ];

    it('turns an imported idea into the own recipe', () => {
        const linked = linkImportedSuggestions(suggestions, [
            { id: 'p1', key: 'recipe-8', source: 'recipes', recipe_id: 8, name: 'Omelette mit Kräutern', url: 'https://recipes.test/recipes/8', idea_key: 'idea-1' },
        ]);

        expect(linked).toEqual([
            { key: 'recipe-8', source: 'recipes', recipe_id: 8, name: 'Omelette mit Kräutern', url: 'https://recipes.test/recipes/8', savedUrl: null, servings: 3, reason: 'Eier' },
            suggestions[1],
        ]);
    });

    it('keeps the suggestions when nothing was imported and drops a duplicate own recipe', () => {
        expect(linkImportedSuggestions(suggestions, [{ key: 'idea-1', source: 'ai' }])).toBe(suggestions);
        expect(linkImportedSuggestions(suggestions, [{ key: 'recipe-5', source: 'recipes', recipe_id: 5, name: 'Lasagne', idea_key: 'idea-1' }]).map((each) => each.key))
            .toEqual(['recipe-5']);
    });
});

describe('recipePayload', () => {
    it('keeps the saved fields only, as plain values', () => {
        const suggestion = {
            key: 'idea-1', source: 'ai', name: 'Omelette', servings: '3', selected: true, saved: false, savedUrl: null, url: null,
            reason: 'Eier', ingredients: [{ amount: 4, unit: 'Stk.', name: 'Eier' }], instructions: '1. Braten', uses_offers: [],
        };

        expect(recipePayload(suggestion)).toEqual({
            key: 'idea-1', source: 'ai', name: 'Omelette', servings: 3, reason: 'Eier',
            ingredients: [{ amount: 4, unit: 'Stk.', name: 'Eier' }], instructions: '1. Braten', uses_offers: [],
        });
        expect(recipePayload(suggestion).ingredients).not.toBe(suggestion.ingredients);
    });

    it('falls back to one serving for invalid numbers', () => {
        expect(recipePayload({ source: 'recipes', recipe_id: 5, name: 'Lasagne', servings: '' }).servings).toBe(1);
    });
});

describe('needsDishDetails', () => {
    const dish = { id: '0190a0b0-0000-7000-8000-000000000001', source: 'custom', name: 'Risotto' };
    const details = { ingredients: [{ amount: 300, unit: 'g', name: 'Risottoreis' }], instructions: '1. Kochen.' };

    it('offers to create the details of a saved typed dish without them', () => {
        expect(needsDishDetails(dish)).toBe(true);
        expect(needsDishDetails({ ...dish, ingredients: details.ingredients })).toBe(true);
        expect(needsDishDetails({ ...dish, instructions: '  ' })).toBe(true);
        expect(needsDishDetails({ ...dish, ...details })).toBe(false);
    });

    it('leaves other recipes, unsaved and read only ones alone', () => {
        expect(needsDishDetails({ ...dish, source: 'ai' })).toBe(false);
        expect(needsDishDetails({ ...dish, source: 'recipes' })).toBe(false);
        expect(needsDishDetails({ ...dish, id: undefined })).toBe(false);
        expect(needsDishDetails({ ...dish, shared: true })).toBe(false);
        expect(needsDishDetails({ ...dish, unavailable: true })).toBe(false);
        expect(needsDishDetails(null)).toBe(false);
    });
});
