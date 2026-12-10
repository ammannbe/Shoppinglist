import { describe, expect, it } from 'vitest';
import {
    defaultWanted, formatServings, isBatchUnit, isPieceUnit, isPortionUnit, normalizeBase, normalizeWanted, requestServings, servingsFactor, servingsInfo, servingsSuspicion,
} from '../../resources/js/servings.js';
import { recipePayload } from '../../resources/js/planner-state.js';

const own = (fields) => ({ source: 'recipes', recipe_id: 5, name: 'Kürbissuppe', ...fields });

describe('isBatchUnit', () => {
    it('detects fixed batch units, case-insensitive, also in compounds', () => {
        for (const type of ['Blech (18 x 27cm)', 'blech', 'Backblech', 'Springform (26 cm)', 'Form', 'Gugelhopf', 'Cakeform', 'Laib', 'Kuchen', 'Zopf', 'Brot', 'Brote']) {
            expect(isBatchUnit(type), type).toBe(true);
        }
    });

    it('keeps portions and pieces scalable', () => {
        for (const type of [null, '', 'Personen', 'Portionen', 'Stück', 'stk', 'Fläschli', 'Säckli', 'Kuchenstücke', 'Pfannkuchen', 'Brötchen']) {
            expect(isBatchUnit(type), String(type)).toBe(false);
        }
    });
});

describe('unit types', () => {
    it('knows explicit portions and piece-like types', () => {
        expect(isPortionUnit('Person')).toBe(true);
        expect(isPortionUnit('Portion(en)')).toBe(true);
        expect(isPortionUnit('Stück')).toBe(false);
        expect(isPieceUnit('Stück')).toBe(true);
        expect(isPieceUnit('stk.')).toBe(true);
        expect(isPieceUnit('Fläschli')).toBe(true);
        expect(isPieceUnit('Säckli')).toBe(true);
        expect(isPieceUnit('Personen')).toBe(false);
    });
});

describe('servingsInfo', () => {
    it('is null for other recipes and own ones saved without the recipe app servings', () => {
        expect(servingsInfo(null)).toBeNull();
        expect(servingsInfo({ source: 'ai', recipe_servings: 2 })).toBeNull();
        expect(servingsInfo(own({ servings: 4 }))).toBeNull();
    });

    it('takes the confirmed base, else the recipe servings, and the kind of the recipe app', () => {
        expect(servingsInfo(own({ recipe_servings: 1, serving_type: 'Portion' }))).toEqual({ recipeServings: 1, unit: 'Portion', kind: 'portions', perBatch: null, base: 1, checked: false });
        expect(servingsInfo(own({ recipe_servings: 1, base_servings: 4, servings_checked: true }))).toMatchObject({ base: 4, checked: true });
        expect(servingsInfo(own({ recipe_servings: 1, serving_type: 'Blech (18 x 27cm)' }))).toMatchObject({ kind: 'batch', unit: 'Blech (18 x 27cm)' });
        // servings_unit and servings_kind of newer recipe apps win.
        expect(servingsInfo(own({ recipe_servings: 2, serving_type: 'Kuchen', servings_unit: 'Stück', servings_kind: 'portions' }))).toMatchObject({ kind: 'portions', unit: 'Stück' });
        expect(servingsInfo(own({ recipe_servings: 1, servings_kind: 'batch', servings_unit: 'Blech', portions_per_batch: 24 }))).toMatchObject({ kind: 'batch', perBatch: 24 });
        expect(servingsInfo(own({ recipe_servings: null }))).toMatchObject({ recipeServings: null, base: null });
    });
});

describe('servingsSuspicion', () => {
    const check = (fields) => servingsSuspicion(servingsInfo(own(fields)));

    it('flags missing, one, many and batch servings', () => {
        expect(check({ recipe_servings: null })).toBe('missing');
        expect(check({ recipe_servings: 1, serving_type: null })).toBe('one');
        expect(check({ recipe_servings: 1, serving_type: 'Stück' })).toBe('one');
        expect(check({ recipe_servings: 0.5 })).toBe('one');
        expect(check({ recipe_servings: 100, serving_type: 'Personen' })).toBe('many');
        expect(check({ recipe_servings: 20 })).toBe('many');
        expect(check({ recipe_servings: 1, serving_type: 'Blech (18 x 27cm)' })).toBe('batch');
    });

    it('accepts plausible servings', () => {
        expect(check({ recipe_servings: 1, serving_type: 'Person' })).toBeNull();
        expect(check({ recipe_servings: 1, serving_type: 'Portion' })).toBeNull();
        expect(check({ recipe_servings: 4, serving_type: 'Personen' })).toBeNull();
        expect(check({ recipe_servings: 24, serving_type: 'Stück' })).toBeNull();
        expect(check({ recipe_servings: 30, serving_type: 'stk' })).toBeNull();
        expect(servingsSuspicion(null)).toBeNull();
    });
});

describe('defaultWanted', () => {
    it('starts batches with their base (factor 1), never the planner servings', () => {
        expect(defaultWanted(servingsInfo(own({ recipe_servings: 1, serving_type: 'Blech' })), 4)).toBe(1);
        expect(defaultWanted(servingsInfo(own({ recipe_servings: 2, serving_type: 'Zopf' })), 4)).toBe(2);
        expect(defaultWanted(servingsInfo(own({ recipe_servings: 1, serving_type: 'Personen' })), 4)).toBe(4);
        expect(defaultWanted(null, 3)).toBe(3);
        expect(defaultWanted(null, '')).toBe(4);
    });
});

describe('scaling math', () => {
    it('uses wanted ÷ confirmed base as factor', () => {
        expect(servingsFactor(4, 4)).toBe(1);
        expect(servingsFactor(2, 4)).toBe(0.5);
        expect(servingsFactor(4, null)).toBe(1);
    });

    it('asks the recipe app for wanted × recipe servings ÷ base (like RecipeServings::requestServings)', () => {
        // Recipe says 1, really for 4, 4 wanted: factor 1 → servings=1.
        expect(requestServings(4, 4, 1)).toBe(1);
        expect(requestServings(3, 4, 1)).toBe(0.75);
        expect(requestServings(6, 4, 1)).toBe(1.5);
        expect(requestServings(4, 2, 4)).toBe(8);
        expect(requestServings(2, 1, 1)).toBe(2);
        // No base (older behaviour): the wanted ones.
        expect(requestServings(4, null, 1)).toBe(4);
        // Unknown recipe servings or outside 0.5–100: unscaled, scaled by the server.
        expect(requestServings(4, 2, null)).toBeNull();
        expect(requestServings(1, 4, 1)).toBeNull();
        expect(requestServings(100, 1, 100)).toBeNull();
    });

    it('normalizes the inputs', () => {
        expect(normalizeBase('4')).toBe(4);
        expect(normalizeBase('2.3')).toBe(2.5);
        expect(normalizeBase('0.1')).toBe(0.5);
        expect(normalizeBase('')).toBeNull();
        expect(normalizeBase('5000')).toBe(1000);
        expect(normalizeWanted('2.6')).toBe(3);
        expect(normalizeWanted('0.2')).toBe(1);
        expect(normalizeWanted('x')).toBeNull();
        expect(formatServings(0.25)).toBe('0.25');
        expect(formatServings(4)).toBe('4');
    });
});

describe('recipePayload', () => {
    it('sends the servings check with an own recipe', () => {
        expect(recipePayload(own({ servings: 4, recipe_servings: 1, serving_type: 'Portion', base_servings: 4, servings_checked: true, savedUrl: null }))).toEqual({
            source: 'recipes', recipe_id: 5, name: 'Kürbissuppe', servings: 4, recipe_servings: 1, serving_type: 'Portion', base_servings: 4, servings_checked: true,
        });
    });
});
