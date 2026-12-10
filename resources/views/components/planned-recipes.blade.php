{{-- Planned recipes in the week planner (steps 3 and 4): tap opens the details, ✕ takes one out of the plan; marked once items were built from it (step 4).
    Typed dishes show the progress of creating their ingredients and preparation, and a retry after a failure. --}}
<section x-show="planned.length" class="overflow-hidden rounded-lg border border-emerald-200 bg-emerald-50/50">
    <div class="px-3 py-2">
        <h3 class="text-sm font-medium text-emerald-900" x-text="`${$t('Planned')} (${planned.length})`"></h3>
        <p class="text-xs text-emerald-900/80" x-text="$t('The shopping list is built from these recipes.')"></p>
    </div>
    <ul class="divide-y divide-emerald-100 border-t border-emerald-100">
        <template x-for="recipe in planned" :key="recipe.id">
            <li class="flex flex-wrap items-center gap-x-1 pl-3">
                <button type="button" class="min-h-11 min-w-0 flex-1 py-2 text-left" @click="openDetail(recipe)" :aria-label="$t('Show “:name”', { name: recipe.name })">
                    <span class="block truncate font-medium" x-text="recipe.name"></span>
                    <span class="block truncate text-xs text-stone-500"
                        x-text="[$recipeSource(recipe.source).label, recipe.servings ? $t(':count servings', { count: recipe.servings }) : null, isBuilt(recipe) ? $t('Ingredients created') : null, needsDetails(recipe) && busyKey !== `details:${recipe.id}` ? $t('No ingredients yet') : null].filter(Boolean).join(' · ')"></span>
                </button>
                <x-spinner x-show="busyKey === `unplan:${recipe.id}`" />
                <button type="button" class="icon-button shrink-0 text-stone-400" :disabled="busy" @click="unplan(recipe)"
                    :aria-label="$t('Unplan “:name”', { name: recipe.name })" :title="$t('Unplan')">✕</button>
                <div x-show="busyKey === `details:${recipe.id}` || (error && errorKey === `details:${recipe.id}` && !detail)" class="basis-full space-y-1 pb-2 pr-3 text-sm">
                    <p x-show="busyKey === `details:${recipe.id}`" class="flex items-center gap-2 text-stone-600"><x-spinner /><span x-text="busy"></span></p>
                    <x-planner-wait expression="`details:${recipe.id}`" />
                    <div x-show="error && errorKey === `details:${recipe.id}`" class="flex flex-wrap items-center gap-2 rounded-lg bg-red-50 px-3 py-2 text-red-800" role="alert">
                        <span class="min-w-0 flex-1" x-text="error"></span>
                        <button type="button" class="font-medium underline underline-offset-2" :disabled="busy" @click="createDetails(recipe)" x-text="$t('Try again')"></button>
                    </div>
                </div>
            </li>
        </template>
    </ul>
    <p x-show="error && planned.some((recipe) => errorKey === `unplan:${recipe.id}`) && !detail" class="border-t border-emerald-100 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert" x-text="error"></p>
</section>
