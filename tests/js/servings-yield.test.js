import { describe, expect, it, vi } from 'vitest';
import {
    defaultWanted, scalesWithPersons, servingsInfo, servingsSuspicion, wantedLimits, wantedServings, yieldStep, YIELD_MAX,
} from '../../resources/js/servings.js';
import { withPersons } from '../../resources/js/planner-state.js';
import { entryIngredients, entryServingsChanges } from '../../resources/js/meal-plan.js';

// The mixin only needs Alpine for its requests; the texts and the math are plain methods.
vi.mock('alpinejs', () => ({ default: { store: () => ({}) } }));

const { rebasedYield, servingsCheck } = await import('../../resources/js/servings-check.js');

// Yields of the recipe app (`servings_kind: yield`, since 2026-12): 46 Stück, 4 Gläser, 1 Liter … what one
// batch makes; never scaled by persons, only as a multiple of the recipe.
const own = (fields) => ({ source: 'recipes', recipe_id: 7, name: 'Mailänderli', ...fields });
const guetzli = (fields = {}) => own({ recipe_servings: 46, servings_unit: 'Stück', servings_kind: 'yield', ...fields });
const info = (fields) => servingsInfo(guetzli(fields));

describe('servingsInfo with yields', () => {
    it('takes the recipe app\'s yield kind', () => {
        expect(info()).toMatchObject({ kind: 'yield', unit: 'Stück', base: 46, recipeServings: 46 });
        expect(servingsInfo(own({ recipe_servings: 4, servings_unit: 'Gläser', servings_kind: 'yield', base_servings: 5 }))).toMatchObject({ kind: 'yield', base: 5 });
    });

    it('treats an unknown kind of a newer recipe app like a batch, a missing one by the type as before', () => {
        expect(servingsInfo(own({ recipe_servings: 2, servings_unit: 'Tafeln', servings_kind: 'something-new' })).kind).toBe('batch');
        expect(servingsInfo(own({ recipe_servings: 24, serving_type: 'Stück' })).kind).toBe('portions');
        expect(servingsInfo(own({ recipe_servings: 1, serving_type: 'Blech' })).kind).toBe('batch');
    });

    it('never scales batches and yields by persons', () => {
        expect(scalesWithPersons(info())).toBe(false);
        expect(scalesWithPersons(servingsInfo(own({ recipe_servings: 1, serving_type: 'Blech' })))).toBe(false);
        expect(scalesWithPersons(servingsInfo(own({ recipe_servings: 4, serving_type: 'Personen' })))).toBe(true);
        expect(scalesWithPersons(null)).toBe(true);
    });

    it('does not warn about many or one piece of a yield', () => {
        expect(servingsSuspicion(info({ recipe_servings: 46 }))).toBe('yield');
        expect(servingsSuspicion(info({ recipe_servings: 1, servings_unit: 'Liter' }))).toBe('yield');
        expect(servingsSuspicion(info({ recipe_servings: null }))).toBe('missing');
    });
});

describe('wanted servings of a yield', () => {
    it('starts with one recipe, never the planner\'s persons', () => {
        expect(defaultWanted(info(), 4)).toBe(46);
        expect(defaultWanted(info({ base_servings: 48 }), 4)).toBe(48);
        // A fractional yield (1.5 Liter): whole persons on the server, so steps of 1.
        expect(yieldStep(info({ recipe_servings: 1.5, servings_unit: 'Liter' }))).toBe(1);
        expect(defaultWanted(info({ recipe_servings: 1.5, servings_unit: 'Liter' }), 4)).toBe(1);
        expect(defaultWanted(info({ recipe_servings: null }), 4)).toBe(1);
    });

    it('steps by whole multiples of the recipe (the stepper passes current ± 1)', () => {
        const yieldInfo = info();
        expect(wantedServings(yieldInfo, 47, 46)).toBe(92);
        expect(wantedServings(yieldInfo, 93, 92)).toBe(138);
        expect(wantedServings(yieldInfo, 91, 92)).toBe(46);
        // Never fewer than one recipe.
        expect(wantedServings(yieldInfo, 45, 46)).toBe(46);
        // A value that is no multiple (older entry, changed base) moves to the next or previous multiple.
        expect(wantedServings(yieldInfo, 51, 50)).toBe(92);
        expect(wantedServings(yieldInfo, 49, 50)).toBe(46);
    });

    it('rounds typed values to the nearest multiple within the limits', () => {
        const yieldInfo = info();
        expect(wantedServings(yieldInfo, '100')).toBe(92);
        expect(wantedServings(yieldInfo, '120')).toBe(138);
        expect(wantedServings(yieldInfo, '5')).toBe(46);
        expect(wantedServings(yieldInfo, '99999')).toBe(966);
        expect(wantedServings(yieldInfo, 'x')).toBeNull();
        expect(wantedLimits(yieldInfo)).toEqual({ min: 46, max: 966 });
        expect(wantedLimits(info({ recipe_servings: 2000 }))).toEqual({ min: YIELD_MAX, max: YIELD_MAX });
    });

    it('keeps portions and batches at 1–100 whole numbers', () => {
        const portions = servingsInfo(own({ recipe_servings: 4, serving_type: 'Personen' }));
        expect(wantedServings(portions, 5, 4)).toBe(5);
        expect(wantedServings(portions, '250')).toBe(100);
        expect(wantedServings(null, '2.6')).toBe(3);
        expect(wantedServings(servingsInfo(own({ recipe_servings: 1, serving_type: 'Blech' })), 2, 1)).toBe(2);
        expect(wantedLimits(portions)).toEqual({ min: 1, max: 100 });
    });
});

describe('planner and Menüplan with yields', () => {
    it('keeps the multiple of a yield when the planner\'s persons change', () => {
        const recipes = [guetzli({ key: 'recipe-7', servings: 92 }), own({ key: 'recipe-8', recipe_servings: 4, serving_type: 'Personen', servings: 4 })];
        const next = withPersons(recipes, 6);
        expect(next[0]).toBe(recipes[0]);
        expect(next[1].servings).toBe(6);
    });

    it('stores more than 100 pieces as the persons of an entry, other recipes stay at 100', () => {
        const entry = { id: 'e1', persons: 46, recipe: guetzli({ servings: 46, ingredients: [{ name: 'Mehl', amount: 500, unit: 'g' }] }) };
        expect(entryServingsChanges(entry, { servings: 138 })).toEqual({ persons: 138 });
        expect(entryIngredients({ ...entry, persons: 138 })).toEqual([{ name: 'Mehl', amount: 1500, unit: 'g' }]);
        const soup = { id: 'e2', persons: 4, recipe: own({ recipe_servings: 4, serving_type: 'Personen', servings: 4 }) };
        expect(entryServingsChanges(soup, { servings: 138 })).toEqual({ persons: 100 });
    });

    it('keeps the multiple when the yield\'s base is corrected', () => {
        expect(rebasedYield(guetzli({ servings: 92 }), 48)).toEqual({ servings: 96 });
        expect(rebasedYield(guetzli({ servings: 46 }), 46)).toEqual({});
        expect(rebasedYield(own({ recipe_servings: 4, serving_type: 'Personen', servings: 4 }), 6)).toEqual({});
    });
});

describe('servings check texts of yields', () => {
    const check = { ...servingsCheck(), $t: (key, params = {}) => Object.entries(params).reduce((text, [name, value]) => text.replace(`:${name}`, value), key) };

    it('names the unit instead of persons', () => {
        expect(check.servingsUnit(guetzli())).toBe('Stück');
        expect(check.servingsUnit(own({ recipe_servings: 4, servings_kind: 'yield' }))).toBe('pieces');
        expect(check.servingsText(guetzli({ servings: 92 }))).toBe('92 Stück');
        expect(check.personsText(guetzli(), 92)).toBe('92 Stück');
        expect(check.personsText(own({ recipe_servings: 4, serving_type: 'Personen' }), 4)).toBe(':count pers.'.replace(':count', 4));
        expect(check.personsText(null, null)).toBeNull();
        expect(check.wantedLabel(guetzli(), 'Persons')).toBe('How many? (Stück)');
        expect(check.wantedLabel(own({ recipe_servings: 4, serving_type: 'Personen' }), 'Persons')).toBe('Persons');
        expect(check.servingsFactorText(guetzli({ servings: 92 }))).toBe('Ingredients × 2');
    });

    it('starts new entries of batches and yields with one unit or recipe', () => {
        expect(check.fixedWanted(guetzli())).toBe(46);
        expect(check.fixedWanted(own({ recipe_servings: 1, serving_type: 'Blech' }))).toBe(1);
        expect(check.fixedWanted(own({ recipe_servings: 4, serving_type: 'Personen' }))).toBeNull();
        expect(check.fixedWanted({ source: 'ai', name: 'Idee' })).toBeNull();
    });
});
