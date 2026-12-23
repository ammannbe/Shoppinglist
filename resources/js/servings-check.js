import Alpine from 'alpinejs';
import { createApi } from './api.js';
import {
    formatServings, isPortionUnit, normalizeBase, servingsFactor, servingsInfo, servingsSuspicion,
} from './servings.js';

const api = createApi();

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

        /** Unit after a number: the batch or piece type of the recipe, else «Portionen». */
        servingsUnit(recipe) {
            const info = servingsInfo(recipe);
            if (info?.unit && (info.kind === 'batch' || !isPortionUnit(info.unit))) return info.unit;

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

        setServingsBase(recipe, value) {
            const base = normalizeBase(value);
            if (base === null) return;
            this.saveServings(recipe, { base_servings: base, servings_checked: true });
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
