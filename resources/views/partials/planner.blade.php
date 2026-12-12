{{--
    Week planner (#/planner, resources/js/planner.js): one static page. «Berücksichtigen» (the user's offers,
    managed in the settings, and the open items of the Vorrat), the options (persons, number, own recipes or
    also AI ideas, wishes; preferences.planner), one search field + «Suchen» (empty: suggestions; a name: the
    recipe app + own dish), the results with details, «Ablehnen» and «Auf Liste …» (plan sheet: ingredients,
    list, optionally a day of the recipe week plan). Needs a connection for the searches.
--}}
<section x-show="route.view === 'planner'" class="space-y-5"
    x-data="planner({ addItems: (target, name, items, merge) => addPlannedItems(target, name, items, merge), merges: (target, items) => plannedMerges(target, items).size,
        lists: () => shoppingLists, navigate: (hash, options) => navigate(hash, options) })">
    {{-- Opened without the feature (e.g. an old link): the requests would be refused (EnsureAiFeature) --}}
    <p x-show="$store.sync.user?.assistant_locked" class="notice" role="alert" x-text="$t('The AI features are not enabled for your account.')"></p>

    <div x-show="recipes && !recipes.connected" class="notice flex flex-wrap items-center justify-between gap-3">
        <span x-text="recipes?.expired
            ? $t('The connection to :name has expired. Please connect again.', { name: recipes?.name })
            : $t('Connect your recipe app :name to get your own recipes suggested and to save new ones there.', { name: recipes?.name })"></span>
        <a href="/recipes/connect?from=planner" data-online class="button-secondary shrink-0 text-sm" x-text="recipes?.expired ? $t('Connect again') : $t('Connect')"></a>
    </div>

    {{-- Progress and errors are shown at the button that started the request; screen readers get the progress here --}}
    <p class="sr-only" role="status" x-text="busy ?? ''"></p>

    {{-- What the suggestions consider: the offers (all of the shops switched on, settings «Aktionen») and the Vorrat --}}
    <section class="space-y-2" aria-labelledby="planner-consider">
        <h2 id="planner-consider" class="text-sm font-medium text-stone-600" x-text="$t('Consider')"></h2>
        <div class="flex flex-wrap items-center gap-2">
            <button type="button" class="chip" :aria-pressed="use_offers ? 'true' : 'false'" @click="use_offers = !use_offers">
                <span aria-hidden="true" x-text="use_offers ? '✓' : '○'"></span>
                <span x-text="$t('Offers')"></span>
                <span x-show="offerCount !== null" class="tabular-nums opacity-80" x-text="offerCount"></span>
            </button>
            <button type="button" class="chip" :aria-pressed="use_pantry ? 'true' : 'false'" @click="use_pantry = !use_pantry">
                <span aria-hidden="true" x-text="use_pantry ? '✓' : '○'"></span>
                <span x-text="$t('Pantry')"></span>
                <span class="tabular-nums opacity-80" x-text="pantryCount"></span>
            </button>
            {{-- Season calendar of the recipe app (the suggestions prefer foods in season) --}}
            <a x-show="recipes?.url" :href="`${recipes?.url}/season`" target="_blank" rel="noopener"
                class="ml-auto inline-flex min-h-11 items-center gap-1 text-sm text-lime-800 underline underline-offset-2">
                <svg viewBox="0 0 24 24" fill="none" class="size-4 shrink-0" aria-hidden="true">
                    <path d="M11 20A7 7 0 0 1 4 13c0-5 4-9 16-9 0 12-4 16-9 16Z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
                    <path d="M4 20c4-4 7-7 11-10" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
                </svg>
                <span x-text="$t('Season')"></span>
                <span aria-hidden="true">↗&#xFE0E;</span>
            </a>
        </div>
        <div class="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <a href="#/offer-settings" class="inline-flex min-h-9 items-center text-emerald-800 underline underline-offset-2" x-text="$t('Manage offers') + ' →'"></a>
            <a href="#/pantry" class="inline-flex min-h-9 items-center text-emerald-800 underline underline-offset-2" x-text="$t('Open pantry') + ' →'"></a>
        </div>
        <p x-show="use_offers && needsRegion.length" class="text-sm text-amber-800">
            <span x-text="$t('Choose your region for :shops to get their regional offers.', { shops: needsRegion.map((tag) => storeLabel(tag)).join(', ') })"></span>
            <a href="#/offer-settings" class="font-medium underline underline-offset-2" x-text="$t('Choose region')"></a>
        </p>
    </section>

    {{-- Options: all visible, overriding one keeps it as the default (preferences.planner) --}}
    <section class="space-y-3 rounded-xl border border-stone-200 bg-white p-4" :aria-label="$t('Options')">
        <label class="flex items-center justify-between gap-3">
            <span class="text-sm font-medium" x-text="$t('For how many people?')"></span>
            <input x-model.number="persons" type="number" min="1" max="20" inputmode="numeric" class="field w-20 text-center">
        </label>
        <label class="flex items-center justify-between gap-3">
            <span class="text-sm font-medium" x-text="$t('How many suggestions?')"></span>
            <input x-model.number="count" type="number" min="1" max="10" inputmode="numeric" class="field w-20 text-center">
        </label>
        {{-- Own recipes only or also AI ideas: only with a connected recipe app (without one the suggestions are AI ideas) --}}
        <div x-show="chooseSource" class="space-y-1">
            <span class="block text-sm font-medium" id="planner-source" x-text="$t('Recipes')"></span>
            <div class="grid grid-cols-2 gap-1 rounded-lg bg-stone-100 p-1 text-sm" role="radiogroup" aria-labelledby="planner-source">
                <button type="button" role="radio" class="min-h-10 rounded-md px-2" :class="!ideas ? 'bg-white font-medium shadow-sm' : 'text-stone-600'" :aria-checked="!ideas ? 'true' : 'false'"
                    @click="ideas = false" x-text="$t('Only my recipes')"></button>
                <button type="button" role="radio" class="min-h-10 rounded-md px-2" :class="ideas ? 'bg-white font-medium shadow-sm' : 'text-stone-600'" :aria-checked="ideas ? 'true' : 'false'"
                    @click="ideas = true" x-text="$t('Also new AI ideas')"></button>
            </div>
        </div>
        <div class="space-y-2">
            <span class="block text-sm font-medium" x-text="$t('Wishes')"></span>
            <div class="flex flex-wrap gap-2">
                <template x-for="wish in wishLabels" :key="wish.key">
                    <button type="button" class="chip" :aria-pressed="wishes.includes(wish.key) ? 'true' : 'false'" @click="toggleWish(wish.key)" x-text="$t(wish.label)"></button>
                </template>
            </div>
            <input x-model="wish_text" class="field w-full" maxlength="500" :placeholder="$t('Other wishes, e.g. with rice')" :aria-label="$t('Other wishes')">
        </div>
    </section>

    {{-- One search: empty = suggestions from offers, Vorrat and season; a name = the recipe app + own dish --}}
    {{-- Field and main button spaced apart (space-y-4), the hints below the button stay close --}}
    <form class="space-y-4" @submit.prevent="search()">
        <label class="block">
            <span class="label" x-text="$t('Dish or recipe (optional)')"></span>
            <span class="relative block">
                <input x-model="query" type="search" class="field w-full pr-10 [&::-webkit-search-cancel-button]:hidden" maxlength="100" autocomplete="off" enterkeyhint="search"
                    :placeholder="recipes?.connected ? $t('e.g. Spaghetti, or empty for suggestions') : $t('e.g. Spaghetti Bolognese')" @keydown.escape="clearQuery()">
                <button type="button" x-show="query" class="absolute inset-y-0 right-0 grid w-10 place-items-center text-stone-400 hover:text-stone-700"
                    @click="clearQuery(); $el.previousElementSibling.focus()" :aria-label="$t('Clear search')" :title="$t('Clear search')">✕</button>
            </span>
        </label>
        <button class="button flex w-full items-center justify-center gap-2 py-3 text-lg" :disabled="busy">
            <x-spinner x-show="busyKey === 'search'" />
            <span x-text="label('search', searchLabel)"></span>
        </button>
        <x-planner-wait key="search" />
        <x-planner-error key="search" />
        <p x-show="warning && !searched" class="notice" x-text="warning"></p>
    </form>

    {{-- Name search: recipes of the recipe app, and the typed name as own dish (the AI writes its ingredients) --}}
    <section x-show="searched && searched === query.trim()" class="space-y-2" :aria-label="$t('Search results')">
        <ul class="divide-y divide-stone-100 overflow-hidden rounded-lg border border-stone-200 bg-white">
            <template x-for="recipe in ownFound" :key="recipe.key">
                <li class="flex items-center gap-2 py-1.5 pl-3 pr-1.5">
                    <button type="button" class="min-h-11 min-w-0 flex-1 text-left" @click="openDetail(recipe)" :aria-label="$t('Show “:name”', { name: recipe.name })">
                        <span class="block truncate text-sm font-medium" x-text="recipe.name"></span>
                        <span class="block text-xs text-stone-500" x-text="recipes?.name"></span>
                    </button>
                    <button type="button" class="button-secondary shrink-0 px-3 py-1.5 text-sm" @click="openSheet(recipe)"
                        :aria-label="$t('“:name” onto a list', { name: recipe.name })" x-text="$t('Onto list …')"></button>
                </li>
            </template>
            <li x-show="recipes?.connected && busyKey !== 'search' && !ownFound.length" class="px-3 py-2 text-sm text-stone-500"
                x-text="$t('No recipe in :name matches.', { name: recipes?.name })"></li>
            <li class="flex items-center gap-2 py-1.5 pl-3 pr-1.5">
                <span class="min-w-0 flex-1">
                    <span class="block truncate text-sm font-medium" x-text="$t('Own dish: :name', { name: query.trim() })"></span>
                    <span class="block text-xs text-stone-500" x-text="$t('The AI writes the ingredients')"></span>
                </span>
                <button type="button" class="button-secondary shrink-0 px-3 py-1.5 text-sm" @click="openSheet(customDish())"
                    :aria-label="$t('“:name” onto a list', { name: query.trim() })" x-text="$t('Onto list …')"></button>
            </li>
        </ul>
    </section>

    {{-- Suggestions: tap opens the details; «Auf Liste …» the plan sheet --}}
    <div x-show="suggestions.length" class="space-y-3">
        <template x-for="suggestion in suggestions" :key="suggestion.key">
            <div class="rounded-lg border border-stone-200 bg-white p-4">
                <button type="button" class="w-full min-w-0 space-y-1 text-left" @click="openDetail(suggestion)" :aria-label="$t('Show “:name”', { name: suggestion.name })">
                    <span class="flex flex-wrap items-center gap-2">
                        <span class="font-medium underline decoration-stone-300 underline-offset-2" x-text="suggestion.name"></span>
                        <span class="rounded-full px-2 py-0.5 text-xs" :class="$recipeSource(suggestion.source).badge" x-text="$recipeSource(suggestion.source).label"></span>
                    </span>
                    <span class="block text-sm text-stone-600" x-text="suggestion.reason"></span>
                    <span x-show="suggestion.uses_offers?.length" class="block text-xs text-orange-800" x-text="$t('Offers') + ': ' + (suggestion.uses_offers ?? []).join(', ')"></span>
                    <span x-show="suggestion.uses_pantry?.length" class="block text-xs text-emerald-800" x-text="$t('Pantry') + ': ' + (suggestion.uses_pantry ?? []).join(', ')"></span>
                    <span x-show="suggestion.uses_season?.length" class="block text-xs text-lime-800" x-text="$t('In season') + ': ' + (suggestion.uses_season ?? []).join(', ')"></span>
                </button>
                {{-- Own recipes with the recipe app's servings: checked here (x-servings-check) --}}
                <div class="mt-3"><x-servings-check recipe="suggestion" /></div>
                <div class="mt-3 flex justify-end gap-2">
                    <button type="button" class="button-secondary min-h-11 px-3 py-1.5 text-sm text-stone-600" @click="reject(suggestion)"
                        :aria-label="$t('Reject “:name”', { name: suggestion.name })" x-text="$t('Reject')"></button>
                    <button type="button" class="button min-h-11 px-3 py-1.5 text-sm" @click="openSheet(suggestion)"
                        :aria-label="$t('“:name” onto a list', { name: suggestion.name })" x-text="$t('Onto list …')"></button>
                </div>
            </div>
        </template>
    </div>
    <p x-show="warning && suggestions.length" class="notice" x-text="warning"></p>
    {{-- Removes the found and the rejected recipes (the next search starts afresh) --}}
    <div x-show="suggestions.length || rejected.length" class="flex flex-wrap items-center justify-between gap-2 text-sm text-stone-500">
        <span x-text="rejected.length ? $t(':count rejected', { count: rejected.length }) : ''"></span>
        <button type="button" class="min-h-11 underline underline-offset-2 hover:text-stone-700" :disabled="busy" @click="clearFound()" x-text="$t('Remove found recipes')"></button>
    </div>

    {{-- Details of a suggestion or a found recipe: onto a list, reject, import an AI idea into the recipe app --}}
    <x-recipe-dialog>
        <template x-if="detail.source === 'ai' && recipes?.connected">
            <span class="mr-auto">
                <a x-show="detail.savedUrl || detail.draft_url" :href="detail.savedUrl || detail.draft_url" target="_blank" rel="noopener" class="button-secondary inline-flex" x-text="$t('Check and import in :name', { name: recipes.name })"></a>
                <button x-show="!detail.savedUrl && !detail.draft_url" type="button" class="button-secondary inline-flex items-center gap-2" :disabled="busy" @click="saveIdea(detail)">
                    <x-spinner x-show="busyKey === `idea:${detail.key}`" />
                    <span x-text="label(`idea:${detail.key}`, $t('Import into :name', { name: recipes.name }))"></span>
                </button>
            </span>
        </template>
        <button type="button" x-show="isSuggestion(detail)" class="button-secondary ml-auto" @click="reject(detail)" x-text="$t('Reject')"></button>
        <button type="button" class="button" :class="isSuggestion(detail) ? '' : 'ml-auto'" @click="openSheet(detail)" x-text="$t('Onto list …')"></button>
        <p x-show="error && errorKey === `idea:${detail.key}`" class="w-full rounded-lg bg-red-50 px-3 py-2 text-red-800" role="alert" x-text="error"></p>
    </x-recipe-dialog>

    {{-- Plan sheet: persons (servings check of own recipes), ingredients (in the Vorrat: not ticked), list, merge
         question, and optionally a day + meal of the recipe week plan; «Nur vormerken» without a list --}}
    <dialog x-ref="planSheet" class="dialog p-0" @close="sheet = null" aria-labelledby="plan-sheet-title">
        <template x-if="sheet">
            <form class="flex flex-col" @submit.prevent="sheetToList()">
                <div class="sticky top-0 z-10 flex items-start gap-2 border-b border-stone-200 bg-white px-5 py-3">
                    <div class="min-w-0 flex-1">
                        <h2 id="plan-sheet-title" class="text-lg font-semibold leading-snug" x-text="sheet.recipe.name"></h2>
                        <span class="text-xs text-stone-500" x-text="$recipeSource(sheet.recipe.source).label"></span>
                    </div>
                    <button type="button" class="icon-button -mr-2 shrink-0 text-stone-500" @click="$refs.planSheet.close()" :aria-label="$t('Close')" :title="$t('Close')">✕</button>
                </div>

                <div class="space-y-4 px-5 py-4 text-sm">
                    {{-- Persons; own recipes with servings data: the servings check («Du brauchst …») sets them --}}
                    <label x-show="!servingsInfo(sheet.recipe)" class="flex items-center justify-between gap-3">
                        <span class="font-medium" x-text="$t('For how many people?')"></span>
                        <input type="number" min="1" max="100" inputmode="numeric" class="field w-20 text-center" :value="sheet.persons" @input="setSheetPersons($event.target.value)">
                    </label>
                    <x-servings-check recipe="sheet.recipe" />

                    <section class="space-y-2">
                        <h3 class="font-medium" x-text="$t('Ingredients')"></h3>
                        <p x-show="sheet.loading" class="flex items-center gap-2 text-stone-600">
                            <x-spinner />
                            <span x-text="sheet.recipe.source === 'custom' && !sheet.recipe.ingredients?.length ? $t('The AI writes the ingredients …') : $t('Loading ingredients …')"></span>
                        </p>
                        <div x-show="sheet.error" class="flex flex-wrap items-center gap-2 rounded-lg bg-red-50 px-3 py-2 text-red-800" role="alert">
                            <span class="min-w-0 flex-1" x-text="sheet.error"></span>
                            <button type="button" class="font-medium underline underline-offset-2" @click="loadSheetItems()" x-text="$t('Try again')"></button>
                        </div>
                        <p x-show="sheet.offline" class="text-xs text-stone-500" x-text="$t('Offline: without offers.')"></p>
                        <p x-show="sheet.items.some((item) => item.at_home)" class="text-xs text-stone-500" x-text="$t('Items in the pantry are not ticked.')"></p>
                        <ul x-show="sheet.items.length" class="divide-y divide-stone-100 overflow-hidden rounded-lg border border-stone-200">
                            <template x-for="(item, index) in sheet.items" :key="index">
                                <li><label class="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2" :class="item.selected || 'text-stone-400'">
                                    <input type="checkbox" class="size-5 shrink-0 accent-emerald-700" x-model="item.selected" @change="sheet.mergeCount = null" :aria-label="sheetItemText(item)">
                                    <template x-if="item.store"><x-store-badge tag="item.store" /></template>
                                    <span class="min-w-0 flex-1">
                                        <span class="block" x-text="sheetItemText(item)"></span>
                                        <span x-show="item.at_home || item.note" class="block text-xs" :class="item.at_home ? 'text-emerald-800' : 'text-orange-800'"
                                            x-text="[item.at_home ? $t('In the pantry') : null, item.note].filter(Boolean).join(' · ')"></span>
                                    </span>
                                </label></li>
                            </template>
                        </ul>
                    </section>

                    <label class="block">
                        <span class="label" x-text="$t('List')"></span>
                        <select class="field w-full" x-model="sheet.target" @change="sheet.mergeCount = null">
                            <option value="__choose" disabled :selected="sheet.target === null" x-text="$t('Choose a list …')"></option>
                            <template x-for="list in sheetLists" :key="list.id">
                                <option :value="list.id" :selected="list.id === sheet.target" x-text="list.name"></option>
                            </template>
                            <option value="" :selected="sheet.target === ''" x-text="$t('New list')"></option>
                        </select>
                    </label>
                    <label x-show="sheet.target === ''" class="block">
                        <span class="label" x-text="$t('Name of the new list')"></span>
                        <input x-model="sheet.listName" class="field w-full" maxlength="255" :placeholder="$t('e.g. Weekly shopping')">
                    </label>

                    {{-- Recipe week plan (optional): a day and a meal; without a day the recipe is done once it is on the list --}}
                    <fieldset class="space-y-2 rounded-lg border border-stone-200 p-3">
                        <legend class="px-1 font-medium" x-text="$t('Into the week plan')"></legend>
                        <div class="grid grid-cols-2 gap-2">
                            <select class="field w-full" x-model="sheet.date" :aria-label="$t('Day')">
                                <option value="" x-text="$t('No day')"></option>
                                <template x-for="day in sheetDays" :key="day.date">
                                    <option :value="day.date" :selected="day.date === sheet.date" x-text="day.label"></option>
                                </template>
                            </select>
                            <select class="field w-full" x-model="sheet.meal" :disabled="!sheet.date" :aria-label="$t('Meal')">
                                <template x-for="each in sheetMeals" :key="each.meal">
                                    <option :value="each.meal" :selected="each.meal === sheet.meal" x-text="each.label"></option>
                                </template>
                            </select>
                        </div>
                    </fieldset>

                    {{-- Some ingredients are already open on the chosen list: merge or add them anyway --}}
                    <div x-show="sheet.mergeCount" class="notice space-y-2" role="alertdialog" aria-live="polite">
                        <p x-text="$t('Already on the list: :count. Merge them (amounts added, recipes kept)?', { count: sheet.mergeCount })"></p>
                        <div class="flex flex-wrap gap-2">
                            <button type="button" class="button" @click="sheetToList(true)" x-text="$t('Merge')"></button>
                            <button type="button" class="button-secondary" @click="sheetToList(false)" x-text="$t('Add separately')"></button>
                        </div>
                    </div>
                </div>

                <div x-show="!sheet.mergeCount" class="sticky bottom-0 space-y-2 border-t border-stone-200 bg-white px-5 py-3 text-sm">
                    <p x-show="sheetBlocked" class="text-xs text-stone-500" x-text="sheetBlocked"></p>
                    <div class="flex flex-wrap items-center justify-end gap-2">
                        <button type="button" class="button-secondary mr-auto" :disabled="sheet.saving" @click="sheetBookmark()"
                            x-text="sheet.date ? $t('Only plan') : $t('Only bookmark')"></button>
                        <button class="button" :disabled="Boolean(sheetBlocked) || sheet.loading || sheet.saving" x-text="$t('Onto the list')"></button>
                    </div>
                </div>
            </form>
        </template>
    </dialog>
</section>
