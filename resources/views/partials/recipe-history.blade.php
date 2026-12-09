{{--
    Recipes tab (#/recipes, resources/js/recipe-history.js): planner suggestions planned by the user
    ("Planned") or put on a shopping list ("On a list / earlier"). Tap opens the details (ingredients
    and preparation of AI ideas), there it can be planned again or taken out of the plan, imported
    into the recipe app or removed, and the items linked
    to it are listed (from the local database). Loading needs a connection, the last loaded
    recipes stay on the device. `#/recipes/<id>` (recipe links of items) opens the dialog.
--}}
<section x-show="route.view === 'recipes'" class="space-y-4" x-data="recipeHistory({ open: (hash) => openTab(hash), replace: (hash) => navigate(hash, { replace: true }) })">
    <p class="sr-only" role="status" x-text="busy ?? ''"></p>

    <div class="flex items-center gap-2">
        <p class="min-w-0 flex-1 text-sm text-stone-500" x-text="$t('Recipes planned in the week planner, newest first.')"></p>
        <button type="button" class="icon-button" :disabled="busy" @click="load()" :aria-label="$t('Reload')" :title="$t('Reload')">
            <x-spinner x-show="busyKey === 'load'" />
            <svg x-show="busyKey !== 'load'" viewBox="0 0 24 24" class="size-5"><path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
    </div>
    <x-planner-error key="load" />

    <div x-show="loaded && !recipes.length" class="space-y-3 py-6 text-center">
        <p class="text-stone-500" x-text="$t('No recipes yet. Plan suggestions in the week planner, they are kept here.')"></p>
        <button type="button" class="button" @click="openPlanner()" x-text="$t('Open the week planner')"></button>
    </div>

    {{-- Planned (the planner builds the next list from them), then the ones on a list or saved earlier --}}
    <template x-for="group in [{ key: 'planned', title: $t('Planned'), recipes: plannedRecipes }, { key: 'earlier', title: $t('On a list / earlier'), recipes: earlierRecipes }]" :key="group.key">
        <section x-show="group.recipes.length" class="space-y-2">
            <h2 class="text-sm font-semibold text-stone-600" x-text="`${group.title} (${group.recipes.length})`"></h2>
            <ul class="divide-y divide-stone-200 overflow-hidden rounded-lg border bg-white" :class="group.key === 'planned' ? 'border-emerald-200' : 'border-stone-200'">
                <template x-for="recipe in group.recipes" :key="recipe.id">
                    <li>
                        <button type="button" class="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-stone-50" @click="openDetail(recipe)">
                            <span class="min-w-0 flex-1">
                                <span class="flex flex-wrap items-center gap-2">
                                    <span class="font-medium" x-text="recipe.name"></span>
                                    <span class="rounded-full px-2 py-0.5 text-xs"
                                        :class="$recipeSource(recipe.source).badge"
                                        x-text="$recipeSource(recipe.source).label"></span>
                                    <span x-show="!recipe.planned && recipe.used_at" class="rounded-full bg-stone-100 px-2 py-0.5 text-xs text-stone-600"
                                        x-text="$t('On a list :date', { date: date(recipe.used_at) })"></span>
                                    {{-- Items linked to the recipe (on this device) --}}
                                    <span x-show="progress(recipe).total" class="rounded-full px-2 py-0.5 text-xs tabular-nums"
                                        :class="progress(recipe).done === progress(recipe).total ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'"
                                        x-text="$t(':done/:total done', progress(recipe))"></span>
                                </span>
                                <span class="mt-0.5 block truncate text-sm text-stone-500" x-text="[date(recipe.updated_at), recipe.servings ? $t(':count servings', { count: recipe.servings }) : null, recipe.reason].filter(Boolean).join(' · ')"></span>
                            </span>
                            <span class="shrink-0 text-stone-400" aria-hidden="true">›</span>
                        </button>
                    </li>
                </template>
            </ul>
        </section>
    </template>

    <button type="button" x-show="recipes.length" class="inline-flex items-center gap-2 text-sm text-stone-500 underline" :disabled="busy" @click="clear()">
        <x-spinner x-show="busyKey === 'clear'" />
        <span x-text="$t('Clear history')"></span>
    </button>
    <x-planner-error key="clear" />

    {{-- Details: linked items; own recipes can be planned again, imported (AI ideas) or removed --}}
    <x-recipe-dialog>
        <x-slot:meta>
            <p x-show="detail.updated_at" class="text-xs text-stone-500" x-text="[detail.planned ? $t('Planned') : null, $t('Saved :date', { date: date(detail.updated_at) }), detail.used_at ? $t('On a list :date', { date: date(detail.used_at) }) : null].filter(Boolean).join(' · ')"></p>
            <p x-show="detail.shared" class="text-xs text-stone-500" x-text="$t('Saved by another member of the list.')"></p>
            <p x-show="detail.unavailable" class="text-xs text-stone-500" x-text="$t('The details of this recipe are not available (removed, or saved by somebody else).')"></p>
        </x-slot:meta>
        <x-slot:linked>
            <template x-if="linked(detail).length">
                <section>
                    <h3 class="mb-1 font-semibold" x-text="`${$t('On your lists')} (${$t(':done/:total done', progress(detail))})`"></h3>
                    <ul class="divide-y divide-stone-100 overflow-hidden rounded-lg border border-stone-200">
                        <template x-for="entry in linked(detail)" :key="entry.item.id">
                            <li>
                                <a :href="`#/list/${entry.list.id}`" @click.prevent="openList(entry.list.id)" class="flex items-center gap-2 px-3 py-2 hover:bg-stone-50">
                                    <span class="min-w-0 flex-1">
                                        <span class="block truncate" :class="entry.item.done && 'text-stone-400 line-through'" x-text="[amount(entry.item), entry.item.name].filter(Boolean).join(' ')"></span>
                                        <span class="block truncate text-xs text-stone-500" x-text="entry.list.name"></span>
                                    </span>
                                    <span class="shrink-0 rounded-full px-2 py-0.5 text-xs" :class="entry.item.done ? 'bg-emerald-100 text-emerald-800' : 'bg-stone-100 text-stone-600'"
                                        x-text="entry.item.done ? $t('Done') : $t('Open')"></span>
                                </a>
                            </li>
                        </template>
                    </ul>
                </section>
            </template>
        </x-slot:linked>
        <template x-if="!detail.shared && !detail.unavailable">
            <span class="contents">
                <button type="button" class="mr-auto inline-flex items-center gap-2 text-stone-600 underline" :disabled="busy" @click="remove(detail)">
                    <x-spinner x-show="busyKey === `remove:${detail.id}`" />
                    <span x-text="$t('Remove')"></span>
                </button>
                <template x-if="detail.source === 'ai' && $store.sync.user?.recipes?.connected">
                    <span>
                        <a x-show="detail.draft_url" :href="detail.draft_url" target="_blank" rel="noopener" class="button-secondary inline-flex"
                            x-text="$t('Check and import in :name', { name: $store.sync.user.recipes.name })"></a>
                        <button x-show="!detail.draft_url" type="button" class="button-secondary inline-flex items-center gap-2" :disabled="busy" @click="importIdea(detail)">
                            <x-spinner x-show="busyKey === `idea:${detail.id}`" />
                            <span x-text="label(`idea:${detail.id}`, $t('Import into :name', { name: $store.sync.user.recipes.name }))"></span>
                        </button>
                    </span>
                </template>
                <button type="button" x-show="detail.planned" class="button-secondary inline-flex items-center gap-2" :disabled="busy" @click="unplan(detail)">
                    <x-spinner x-show="busyKey === `unplan:${detail.id}`" />
                    <span x-text="label(`unplan:${detail.id}`, $t('Unplan'))"></span>
                </button>
                <button type="button" x-show="!detail.planned" class="button inline-flex items-center gap-2" :disabled="busy" @click="plan(detail)">
                    <x-spinner x-show="busyKey === `plan:${detail.id}`" />
                    <span x-text="label(`plan:${detail.id}`, $t('Plan again'))"></span>
                </button>
            </span>
        </template>
        <button x-show="detail.shared || detail.unavailable" type="button" class="button ml-auto" @click="$refs.recipeDialog.close()" x-text="$t('Close')"></button>
        <p x-show="error && [`idea:${detail.id}`, `remove:${detail.id}`, `plan:${detail.id}`, `unplan:${detail.id}`].includes(errorKey)" class="w-full rounded-lg bg-red-50 px-3 py-2 text-red-800" role="alert" x-text="error"></p>
    </x-recipe-dialog>
</section>
