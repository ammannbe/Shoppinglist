{{--
    Week planner (#/planner, resources/js/planner.js): one static page. «Berücksichtigen» (the user's offers,
    managed in the settings, and the open items of the Vorrat), the options (persons, number, switch «Auch neue
    Ideen (KI)», wishes as tags; preferences.planner; with results shown they move into the popup «Planer-Einstellungen»
    behind a summary row), the results under a heading with details and «Einplanen» (plan sheet: ingredients onto a
    list and/or the recipe week plan, «Abbrechen»/«Speichern»), and at the end of the page the search
    group: the field (empty: suggestions; a name: the recipe app + own dish), then «Suchen» (full width) or, with
    results, «Suche löschen» + «Weitere suchen»/«Suchen». New results appear above the group, so the button does
    not jump up. The searches need a connection: offline the button is greyed out and a tap shows a tooltip
    (<x-offline-tip>).
--}}
<section x-show="route.view === 'planner'" class="space-y-4"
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

    {{-- Settings («Berücksichtigen» + options, partials/planner-settings.blade.php): on the page while no results are
         shown; with results (suggestions or a name search) one summary row opens them in the popup «Planer-Einstellungen»
         (settingsInPopup, flipped with SETTINGS_POPUP in planner-state.js) --}}
    <template x-if="!settingsInPopup">
        <div class="space-y-4">
            @include('partials.planner-settings', ['popup' => false])
        </div>
    </template>
    <button type="button" x-show="settingsInPopup" class="flex min-h-11 w-full items-center gap-3 rounded-xl border border-stone-200 bg-white px-4 py-2.5 text-left hover:bg-stone-50"
        @click="openSettings()" aria-haspopup="dialog">
        <svg viewBox="0 0 24 24" fill="none" class="size-5 shrink-0 text-stone-500" aria-hidden="true">
            <path d="M4 7h10M18 7h2M4 17h4M12 17h8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
            <circle cx="16" cy="7" r="2" stroke="currentColor" stroke-width="2"/>
            <circle cx="10" cy="17" r="2" stroke="currentColor" stroke-width="2"/>
        </svg>
        <span class="min-w-0 flex-1">
            <span class="block text-sm font-medium" x-text="$t('Settings')"></span>
            <span class="block truncate text-xs text-stone-500" x-text="settingsSummary"></span>
        </span>
        <span aria-hidden="true" class="text-lg leading-none text-stone-400">›</span>
    </button>
    <dialog x-ref="settingsDialog" class="dialog" aria-labelledby="planner-settings-title">
        <template x-if="settingsInPopup">
            <div class="space-y-4">
                <x-dialog-header close="$refs.settingsDialog.close()" id="planner-settings-title" x-text="$t('Planner settings')" />
                @include('partials.planner-settings', ['popup' => true])
                <div class="dialog-footer pt-1">
                    <button type="button" class="button" @click="$refs.settingsDialog.close()" x-text="$t('Finished')"></button>
                </div>
            </div>
        </template>
    </dialog>

    {{-- Name search: recipes of the recipe app, and the typed name as own dish (the AI writes its ingredients) --}}
    <section x-show="searched && searched === query.trim()" class="scroll-mt-28 space-y-2 pt-2" aria-labelledby="planner-found" data-result="found">
        <h2 id="planner-found" class="section-title">
            <span x-text="$t('Search results')"></span>
            <span class="section-count" x-text="ownFound.length + 1"></span>
        </h2>
        <ul class="divide-y divide-stone-100 overflow-hidden rounded-lg border border-stone-200 bg-white">
            <template x-for="recipe in ownFound" :key="recipe.key">
                <li class="flex items-center gap-2 py-1.5 pl-3 pr-1.5">
                    <button type="button" class="min-h-11 min-w-0 flex-1 text-left" @click="openDetail(recipe)" :aria-label="$t('Show “:name”', { name: recipe.name })">
                        <span class="block truncate text-sm font-medium" x-text="recipe.name"></span>
                        <span class="block text-xs text-stone-500" x-text="recipes?.name"></span>
                    </button>
                    <button type="button" class="button-secondary shrink-0 px-3 py-1.5 text-sm" @click="openSheet(recipe)"
                        :aria-label="$t('Plan “:name”', { name: recipe.name })" x-text="$t('Plan')"></button>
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
                    :aria-label="$t('Plan “:name”', { name: query.trim() })" x-text="$t('Plan')"></button>
            </li>
        </ul>
    </section>

    {{-- Suggestions under a heading: tap opens the details; «Einplanen» the plan sheet --}}
    <section x-show="suggestions.length" class="space-y-3 pt-2" aria-labelledby="planner-suggestions">
        <h2 id="planner-suggestions" class="section-title">
            <span x-text="$t('Suggestions')"></span>
            <span class="section-count" x-text="suggestions.length"></span>
        </h2>
        <template x-for="suggestion in suggestions" :key="suggestion.key">
            <div class="scroll-mt-28 rounded-lg border border-stone-200 bg-white p-3.5" :data-result="suggestion.key">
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
                {{-- Own recipes with the recipe app's servings: the base is checked here (x-servings-check); the wanted
                     servings are the planner's persons --}}
                <div class="mt-3"><x-servings-check recipe="suggestion" /></div>
                <div class="mt-3 flex justify-end">
                    <button type="button" class="button" @click="openSheet(suggestion)"
                        :aria-label="$t('Plan “:name”', { name: suggestion.name })" x-text="$t('Plan')"></button>
                </div>
            </div>
        </template>
    </section>
    <p x-show="warning && suggestions.length" class="notice" x-text="warning"></p>
    {{-- «Weitere suchen» used every page of the offers once (OfferSelection::page): it starts at the top again --}}
    <p x-show="offersNotice && suggestions.length" class="notice" role="status" x-text="offersNotice"></p>

    {{-- The search at the end of the page, below the results (they appear above it, the button does not jump up):
         the field «Gericht oder Rezept (optional)» (empty = suggestions from offers, Vorrat and season; a name = the
         recipe app + own dish), then the buttons. Before any result one full-width «Suchen»; with results
         «Suche löschen» (secondary, left: the found and the rejected recipes, the next search starts afresh) and the
         primary button: «Weitere suchen» (more suggestions, appended) with an empty field, «Suchen» with a name.
         Standard button sizes (.button / .button-secondary). --}}
    <form class="space-y-3 pt-2" @submit.prevent="search()">
        <label class="block">
            <span class="label" x-text="$t('Dish or recipe (optional)')"></span>
            <span class="relative block">
                <input x-model="query" type="search" class="field w-full pr-10 [&::-webkit-search-cancel-button]:hidden" maxlength="100" autocomplete="off" enterkeyhint="search"
                    :placeholder="recipes?.connected ? $t('e.g. Spaghetti, or empty for suggestions') : $t('e.g. Spaghetti Bolognese')" @keydown.escape="clearQuery()">
                <button type="button" x-show="query" class="absolute inset-y-0 right-0 grid w-10 place-items-center text-stone-400 hover:text-stone-700"
                    @click="clearQuery(); $el.previousElementSibling.focus()" :aria-label="$t('Clear field')" :title="$t('Clear field')">✕</button>
            </span>
        </label>
        <div class="space-y-2">
            <div class="flex items-stretch gap-2">
                <button x-show="hasResults" type="button" class="button-secondary flex-1" :disabled="busy" @click="clearFound()" x-text="$t('Delete search')"></button>
                <div class="relative flex flex-[1.4]" data-offline-anchor>
                    <x-offline-tip key="search" />
                    <button class="button flex w-full items-center justify-center gap-2" :class="!$store.sync.online && 'opacity-50'"
                        :aria-disabled="$store.sync.online ? null : 'true'" :disabled="busy">
                        <x-spinner x-show="busyKey === 'search' || busyKey === 'more'" />
                        <span x-text="moreBelow ? label('more', $t('Search more')) : label('search', $t('Search'))"></span>
                    </button>
                </div>
            </div>
            <x-planner-wait key="search" />
            <x-planner-wait key="more" />
            <x-planner-error key="search" />
            <x-planner-error key="more" />
            <p x-show="warning && !suggestions.length" class="notice" x-text="warning"></p>
        </div>
    </form>

    {{-- Details of a suggestion or a found recipe (centered): footer «Schliessen» + «Einplanen» (.dialog-footer), an AI
         idea's import into the recipe app as text action above it --}}
    <x-recipe-dialog>
        <x-slot:extra x-show="(detail.source === 'ai' && recipes?.connected) || (error && errorKey === `idea:${detail.key}`)">
            <template x-if="detail.source === 'ai' && recipes?.connected">
                <span>
                    <a x-show="detail.savedUrl || detail.draft_url" :href="detail.savedUrl || detail.draft_url" target="_blank" rel="noopener" class="inline-flex min-h-11 items-center text-stone-600 underline" x-text="$t('Check and import in :name', { name: recipes.name }) + ' ↗'"></a>
                    <button x-show="!detail.savedUrl && !detail.draft_url" type="button" class="inline-flex min-h-11 items-center gap-2 text-stone-600 underline" :disabled="busy" @click="saveIdea(detail)">
                        <x-spinner x-show="busyKey === `idea:${detail.key}`" />
                        <span x-text="label(`idea:${detail.key}`, $t('Import into :name', { name: recipes.name }))"></span>
                    </button>
                </span>
            </template>
            <p x-show="error && errorKey === `idea:${detail.key}`" class="w-full rounded-lg bg-red-50 px-3 py-2 text-red-800" role="alert" x-text="error"></p>
        </x-slot:extra>
        <button type="button" class="button-secondary" @click="$refs.recipeDialog.close()" x-text="$t('Close')"></button>
        <button type="button" class="button" @click="openSheet(detail)" x-text="$t('Plan')"></button>
    </x-recipe-dialog>

    {{-- Plan sheet «Einplanen» (centered): persons (stepper; own recipes: the servings check confirms the base), then two
         checkboxes on the same level: «Zutaten auf eine Einkaufsliste» (default on: ingredients, in the Vorrat not
         ticked; the list; the merge question) and «Im Menüplan eintragen» (default off: «Wann?» = «Vormerken (ohne
         Tag)» or a day, then the meal; both «Bitte wählen» until chosen). Footer «Abbrechen» + «Speichern» (disabled
         until something is chosen completely, sheetBlocked in planner-state.js names why). --}}
    <dialog x-ref="planSheet" class="dialog p-0" @close="sheet = null" aria-labelledby="plan-sheet-title">
        <template x-if="sheet">
            <form class="flex flex-col" @submit.prevent="sheetSave()">
                <div class="sticky top-0 z-10 flex items-start gap-2 border-b border-stone-200 bg-white px-5 py-3">
                    <div class="min-w-0 flex-1">
                        <h2 id="plan-sheet-title" class="text-lg font-semibold leading-snug" x-text="$t('Plan')"></h2>
                        <p class="text-sm text-stone-600">
                            <span class="font-medium text-stone-800" x-text="sheet.recipe.name"></span>
                            <span class="text-xs text-stone-500" x-text="'· ' + $recipeSource(sheet.recipe.source).label"></span>
                        </p>
                    </div>
                    <button type="button" class="icon-button -mr-2 shrink-0 text-stone-500" @click="$refs.planSheet.close()" :aria-label="$t('Close')" :title="$t('Close')">✕</button>
                </div>

                <div class="space-y-4 px-5 py-4 text-sm">
                    {{-- Persons (batch recipes: whole units, e.g. Bleche; yields: multiples of the recipe, e.g. 46 → 92 Stück);
                         own recipes scale from the confirmed base below; also the persons of the Menüplan entry --}}
                    <div class="space-y-3">
                        <div class="flex items-center gap-2">
                            <span class="flex-1 font-medium" id="plan-sheet-persons"
                                x-text="wantedLabel(sheet.recipe, $t('For how many people?'))"></span>
                            <button type="button" class="icon-button border border-stone-300" @click="setSheetPersons(sheet.persons - 1)" :disabled="sheet.persons <= wantedLimits(sheet.recipe).min" :aria-label="$t('Fewer')">−</button>
                            {{-- Yields snap to a multiple when the field is left (not while typing «92») --}}
                            <input type="number" :min="wantedLimits(sheet.recipe).min" :max="wantedLimits(sheet.recipe).max" inputmode="numeric" class="field h-10 w-16 px-2 py-1 text-center" :value="sheet.persons"
                                @input="servingsInfo(sheet.recipe)?.kind === 'yield' || setSheetPersons($event.target.value)" @change="setSheetPersons($event.target.value); $event.target.value = sheet.persons" aria-labelledby="plan-sheet-persons">
                            <button type="button" class="icon-button border border-stone-300" @click="setSheetPersons(sheet.persons + 1)" :disabled="sheet.persons >= wantedLimits(sheet.recipe).max" :aria-label="$t('More')">+</button>
                        </div>
                        <x-servings-check recipe="sheet.recipe" />
                    </div>

                    {{-- Onto a shopping list --}}
                    <div class="space-y-3 border-t border-stone-200 pt-3">
                        <label class="flex min-h-11 cursor-pointer items-center gap-3 font-medium">
                            <input type="checkbox" class="size-5 shrink-0 accent-emerald-700" x-model="sheet.toList" @change="sheet.mergeCount = null">
                            <span x-text="$t('Ingredients onto a shopping list')"></span>
                        </label>
                        <div x-show="sheet.toList" class="space-y-3">
                            <p x-show="sheet.loading" class="flex items-center gap-2 text-stone-600">
                                <x-spinner />
                                <span x-text="sheet.recipe.source === 'custom' && !sheet.recipe.ingredients?.length ? $t('The AI writes the ingredients …') : $t('Loading ingredients …')"></span>
                            </p>
                            <div x-show="sheet.error" class="flex flex-wrap items-center gap-2 rounded-lg bg-red-50 px-3 py-2 text-red-800" role="alert">
                                <span class="min-w-0 flex-1" x-text="sheet.error"></span>
                                <button type="button" class="min-h-11 font-medium underline underline-offset-2" @click="loadSheetItems()" x-text="$t('Try again')"></button>
                            </div>
                            <p x-show="sheet.offline" class="text-xs text-stone-500" x-text="$t('Offline: without offers.')"></p>
                            <p x-show="sheet.items.some((item) => item.at_home)" class="text-xs text-stone-500" x-text="$t('Items in the pantry are not ticked.')"></p>
                            <ul x-show="sheet.items.length" class="divide-y divide-stone-100 overflow-hidden rounded-lg border border-stone-200" :aria-label="$t('Ingredients')">
                                <template x-for="(item, index) in sheet.items" :key="index">
                                    <li><label class="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-1.5" :class="item.selected || 'text-stone-400'">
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
                            <label class="block">
                                <span class="label" x-text="$t('List')"></span>
                                <select class="field h-11 w-full" x-model="sheet.target" @change="sheet.mergeCount = null">
                                    <option value="__choose" disabled :selected="sheet.target === null" x-text="$t('Choose a list …')"></option>
                                    <template x-for="list in sheetLists" :key="list.id">
                                        <option :value="list.id" :selected="list.id === sheet.target" x-text="list.name"></option>
                                    </template>
                                    <option value="" :selected="sheet.target === ''" x-text="$t('New list')"></option>
                                </select>
                            </label>
                            <label x-show="sheet.target === ''" class="block">
                                <span class="label" x-text="$t('Name of the new list')"></span>
                                <input x-model="sheet.listName" class="field h-11 w-full" maxlength="255" :placeholder="$t('e.g. Weekly shopping')">
                            </label>
                        </div>
                    </div>

                    {{-- Into the recipe week plan: same level, label style and edges as the list (no box); «Wann?» and, once a
                         day is chosen, the meal below it, both full width (side by side the day labels were cut at 390 px) --}}
                    <div class="space-y-3 border-t border-stone-200 pt-3">
                        <label class="flex min-h-11 cursor-pointer items-center gap-3 font-medium">
                            <input type="checkbox" class="size-5 shrink-0 accent-emerald-700" x-model="sheet.toPlan">
                            <span x-text="$t('Add to the meal plan')"></span>
                        </label>
                        <div x-show="sheet.toPlan" class="space-y-3">
                            <label class="block">
                                <span class="label" x-text="$t('When?')"></span>
                                <select class="field h-11 w-full" x-model="sheet.when">
                                    <option value="" disabled :selected="!sheet.when" x-text="$t('Please choose')"></option>
                                    <option :value="sheetBookmarkValue" :selected="sheet.when === sheetBookmarkValue" x-text="$t('Bookmark (no day)')"></option>
                                    <template x-for="day in sheetDays" :key="day.date">
                                        <option :value="day.date" :selected="day.date === sheet.when" x-text="day.label"></option>
                                    </template>
                                </select>
                            </label>
                            <label x-show="sheetHasDay" class="block">
                                <span class="label" x-text="$t('Meal')"></span>
                                <select class="field h-11 w-full" x-model="sheet.meal">
                                    <option value="" disabled :selected="!sheet.meal" x-text="$t('Please choose')"></option>
                                    <template x-for="each in sheetMeals" :key="each.meal">
                                        <option :value="each.meal" :selected="each.meal === sheet.meal" x-text="each.label"></option>
                                    </template>
                                </select>
                            </label>
                        </div>
                    </div>

                    {{-- Some ingredients are already open on the chosen list: merge or add them anyway --}}
                    <div x-show="sheet.mergeCount" class="notice space-y-2" role="alertdialog" aria-live="polite">
                        <p x-text="$t('Already on the list: :count. Merge them (amounts added, recipes kept)?', { count: sheet.mergeCount })"></p>
                        <div class="dialog-footer">
                            <button type="button" class="button-secondary" @click="sheetSave(false)" x-text="$t('Add separately')"></button>
                            <button type="button" class="button" @click="sheetSave(true)" x-text="$t('Merge')"></button>
                        </div>
                    </div>
                </div>

                <div x-show="!sheet.mergeCount" class="sticky bottom-0 space-y-2 border-t border-stone-200 bg-white px-5 py-3 text-sm">
                    <p x-show="sheetBlocked" class="text-xs text-stone-500" x-text="sheetBlocked"></p>
                    <div class="dialog-footer">
                        <button type="button" class="button-secondary" @click="$refs.planSheet.close()" x-text="$t('Cancel')"></button>
                        <button class="button" :disabled="sheetSaveDisabled" x-text="$t('Save')"></button>
                    </div>
                </div>
            </form>
        </template>
    </dialog>
</section>
