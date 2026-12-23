import Alpine from 'alpinejs';
import { createApi } from './api.js';
import {
    defaultWanted, formatServings, isPortionUnit, normalizeBase, scalesWithPersons, servingsFactor, servingsInfo, servingsSuspicion, wantedLimits, wantedServings, yieldStep,
} from './servings.js';

const api = createApi();

/** A yield keeps its multiple when its base is corrected (46 → 48 Stück: 92 wanted become 96), else nothing. */
export function rebasedYield(recipe, base) {
    const info = servingsInfo(recipe);
    if (info?.kind !== 'yield' || !recipe.servings) return {};
    const multiple = Math.max(1, Math.round(Number(recipe.servings) / yieldStep(info)));
    const servings = wantedServings({ ...info, base }, multiple * yieldStep({ ...info, base }));

    return servings && servings !== Number(recipe.servings) ? { servings } : {};
}

/**
 * Servings check of own recipes (`<x-servings-check>`, planner and Menüplan tab; see servings.js):
 * the recipe's base, editable; a warning when the base looks wrong. The wanted servings (`recipe.servings`)
 * are the persons of the planner, the plan sheet or the week plan entry (no field here).
 * Suggestions change locally (sent when planned), saved recipes with PUT
 * /planned-recipes/{id}/servings (the planner and the tab get the `planned-recipe` event).
 * Needs `run()` (requests.js); `servingsLocked(recipe)` optional (planner: items built already).
 */
export function servingsCheck() {
    return {
        servingsInfo(recipe) {
            return servingsInfo(recipe);
        },

        /** Whether the servings can be changed here (not shared, not built into items yet). */
        servingsEditable(recipe) {
            return Boolean(servingsInfo(recipe) && !recipe.shared && !recipe.unavailable && !this.servingsLocked?.(recipe));
        },

        /** Unit after a number: the batch, yield or piece type of the recipe, else «Portionen» (a yield without type: «Stück»). */
        servingsUnit(recipe) {
            const info = servingsInfo(recipe);
            if (info?.unit && (info.kind !== 'portions' || !isPortionUnit(info.unit))) return info.unit;
            if (info?.kind === 'yield') return this.$t('pieces');

            return this.$t('servings');
        },

        /** «(ca. 24 Stücke)» of a batch whose portions per unit are known. */
        servingsPieces(recipe, count) {
            const info = servingsInfo(recipe);
            if (info?.kind !== 'batch' || !info.perBatch || !count) return '';

            return this.$t('(about :count pieces)', { count: formatServings(info.perBatch * count) });
        },

        /** Short text of the wanted servings (rows, dialog title): «4 Portionen», «1 Blech (ca. 24 Stücke)». */
        servingsText(recipe) {
            if (!recipe?.servings) return null;
            const info = servingsInfo(recipe);
            if (!info || (info.kind === 'portions' && this.servingsUnit(recipe) === this.$t('servings'))) {
                // «1 Person», «4 Personen» (formerly «1 Personen»)
                return Number(recipe.servings) === 1 ? this.$t('1 serving') : this.$t(':count servings', { count: formatServings(recipe.servings) });
            }

            return [formatServings(recipe.servings), this.servingsUnit(recipe), this.servingsPieces(recipe, recipe.servings)].filter(Boolean).join(' ');
        },

        /** Warning while the recipe's base looks wrong and is not confirmed (null: none). */
        servingsWarning(recipe) {
            const info = servingsInfo(recipe);
            if (!info || info.checked) return null;
            const count = formatServings(info.recipeServings ?? 0);
            switch (servingsSuspicion(info)) {
                case 'missing': return this.$t('Please check: the recipe gives no servings. How many is it for?');
                case 'one': return this.$t('Please check: the recipe says :count serving. Is that right?', { count });
                case 'many': return this.$t('Please check: the recipe says :count servings. Is that right?', { count });
                default: return null;
            }
        },

        /** «Zutaten × 0.25» when the amounts differ from the recipe's (factor wanted ÷ base). */
        servingsFactorText(recipe) {
            const info = servingsInfo(recipe);
            if (!info?.base || !recipe.servings) return '';
            const factor = servingsFactor(recipe.servings, info.base);

            return Math.abs(factor - 1) < 0.005 ? '' : this.$t('Ingredients × :factor', { factor: formatServings(factor) });
        },

        /** Batches and yields are planned as units (whole units, multiples of the yield), not by persons. */
        servingsFixed(recipe) {
            return !scalesWithPersons(servingsInfo(recipe));
        },

        /** Label of the wanted servings' stepper: «Wie viele? (Stück)» for batches and yields, else the persons. */
        wantedLabel(recipe, persons) {
            return this.servingsFixed(recipe) ? this.$t('How many? (:unit)', { unit: this.servingsUnit(recipe) }) : persons;
        },

        /**
         * Wanted servings of a new entry or suggestion of an own batch or yield recipe: one batch or one recipe
         * (46 Stück), never the persons of the household or the planner; null for recipes that follow the persons.
         */
        fixedWanted(recipe) {
            const info = servingsInfo(recipe);

            return scalesWithPersons(info) ? null : defaultWanted(info, null);
        },

        /** Short text of an entry's persons: «4 pers.», for batches and yields the unit («92 Stück», «2 Bleche»). */
        personsText(recipe, persons) {
            if (!persons) return null;

            return this.servingsFixed(recipe) ? `${formatServings(persons)} ${this.servingsUnit(recipe)}` : this.$t(':count pers.', { count: persons });
        },

        /** { min, max } of the wanted servings (yields: one recipe up to 1000, else 1–100). */
        wantedLimits(recipe) {
            return wantedLimits(servingsInfo(recipe));
        },

        /** A stepper's or field's wanted servings (yields: multiples of the recipe's yield), null when invalid. */
        wantedServings(recipe, value, current = null) {
            return wantedServings(servingsInfo(recipe), value, current);
        },

        setServingsBase(recipe, value) {
            const base = normalizeBase(value);
            if (base === null) return;
            this.saveServings(recipe, { base_servings: base, servings_checked: true, ...rebasedYield(recipe, base) });
        },

        /** «Stimmt so»: the recipe's base is right. */
        confirmServings(recipe) {
            const info = servingsInfo(recipe);
            if (!info?.base) return;
            this.saveServings(recipe, { base_servings: info.base, servings_checked: true });
        },

        async saveServings(recipe, changes) {
            if (!recipe.id) {
                // A suggestion: kept with it (synced planner state), sent when planned.
                Object.assign(recipe, changes);
                return;
            }
            const info = servingsInfo(recipe);
            await this.run(`servings:${recipe.id}`, this.$t('Saving …'), async () => {
                const { recipe: saved } = await api.put(`/planned-recipes/${recipe.id}/servings`, {
                    servings: recipe.servings || 1,
                    base_servings: info?.base ?? null,
                    servings_checked: info?.checked ?? false,
                    ...changes,
                });
                // The planner (planned recipes) and the Menüplan tab take the saved recipe.
                window.dispatchEvent(new CustomEvent('planned-recipe', { detail: saved }));
                if (this.detail?.id === saved.id) this.detail = saved;
            });
        },

        recipeAppName() {
            return Alpine.store('sync').user?.recipes?.name ?? this.$t('Recipe app');
        },
    };
}
