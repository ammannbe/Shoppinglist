{{--
    Menüplan tab (#/recipes, resources/js/recipe-history.js) = the shared recipe week plan («Rezepte-Wochenplan»):
    plan switcher and «…» (rename, share, delete or leave) on top, «Vorgemerkt» (saved entries), «Diese Woche» (the calendar week
    Monday–Sunday, ‹ › by a week, one card per day with zMorge / zMittag / zNacht side by side; in the current week the
    days before today are folded into «Vergangene Tage (n)») and «Verlauf» (done, or scheduled before this week's
    Monday; greyed with a check). Entries live
    in RxDB (offline, synced, shared with the plan's members). Tap opens the details (recipe dialog, centered) with day,
    meal, persons and the actions; «+» adds a free text, a bookmarked or earlier entry or an own recipe. «Hinzufügen»
    («Vorgemerkt») opens the planner (#/planner) for users with the assistant while online, otherwise (offline, or
    without the assistant) the same add dialog.
    `#/recipes/<key>` (recipe links of items) opens the dialog of that key.
--}}
<section x-show="route.view === 'recipes'" class="space-y-5"
    x-data="recipeHistory({
        open: (hash) => openTab(hash),
        replace: (hash) => navigate(hash, { replace: true }),
        share: (id) => openShare(id, 'mealplans'),
        addItems: (target, name, items, merge) => addPlannedItems(target, name, items, merge),
        merges: (target, items) => plannedMerges(target, items).size,
        lists: () => shownLists,
        amountText: (item) => amount(item),
    })">
    <p class="sr-only" role="status" x-text="busy ?? ''"></p>

    <p x-show="!accountReady" class="notice" x-text="$t('Log in to plan recipes for the week and share the plan.')"></p>

    {{-- Plan switcher (default: the last chosen one on this device) and «…» with sharing (owner, like lists) --}}
    <div x-show="accountReady" class="flex flex-wrap items-center gap-2">
        <label class="min-w-0 flex-1">
            <span class="sr-only" x-text="$t('Week plan')"></span>
            <select class="field w-full font-medium" :value="plan?.id ?? ''" @change="$event.target.value === '__new' ? ($event.target.value = plan?.id ?? '', newPlan()) : choosePlan($event.target.value)">
                <template x-for="each in plans" :key="each.id">
                    <option :value="each.id" :selected="each.id === plan?.id" x-text="each.is_owner === false ? `${each.name} (${each.owner_email})` : each.name"></option>
                </template>
                <option value="__new" x-text="$t('New week plan …')"></option>
            </select>
        </label>
        {{-- Members with access through a household leave the household, not the plan (like lists) --}}
        <button type="button" x-show="plan && (plan.is_owner !== false || !plan.households?.length)" class="icon-button text-stone-500" @click="openMenu($el, [
                ...(plan?.is_owner !== false ? [{ label: $t('Rename'), icon: 'edit', run: () => renamePlan() }, { label: $t('Share'), icon: 'share', online: true, run: () => sharePlan() }] : []),
                plan?.is_owner === false
                    ? { label: $t('Leave week plan'), icon: 'leave', danger: true, online: true, run: () => deletePlan() }
                    : { label: $t('Delete week plan'), icon: 'delete', danger: true, run: () => deletePlan() },
            ])" :aria-label="$t('More')" :title="$t('More')">
            <svg viewBox="0 0 24 24" class="size-5" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>
        </button>
    </div>
    <p x-show="plan && (plan.households?.length || plan.members?.length)" class="-mt-3 text-xs text-stone-500"
        x-text="$t('Shared with :names', { names: [...(plan?.households ?? []).map((household) => household.name), ...(plan?.members ?? [])].join(', ') })"></p>
    <x-planner-error key="leave" />

    <template x-if="accountReady && plan">
        <div class="space-y-5">
            {{-- Vorgemerkt: recipes and texts without a day --}}
            <section class="space-y-2">
                <div class="flex items-center gap-2">
                    <h2 class="section-title flex-1">
                        <span x-text="$t('Bookmarked')"></span>
                        <span x-show="groups.saved.length" class="section-count" x-text="groups.saved.length"></span>
                    </h2>
                    <a x-show="plannerAvailable" href="#/planner" class="inline-flex min-h-11 items-center text-sm font-medium text-emerald-800 underline underline-offset-2"
                        @click.prevent="openPlanner()" x-text="$t('Add')"></a>
                    <button type="button" x-show="!plannerAvailable" class="min-h-11 text-sm font-medium text-emerald-800 underline underline-offset-2" @click="openAdd()" x-text="$t('Add')"></button>
                </div>
                <p x-show="!groups.saved.length" class="text-sm text-stone-500" x-text="$t('Nothing bookmarked. Plan recipes in the week planner or add your own here.')"></p>
                <ul x-show="groups.saved.length" class="divide-y divide-stone-200 overflow-hidden rounded-lg border border-emerald-200 bg-white">
                    <template x-for="entry in groups.saved" :key="entry.id">
                        <li x-show="!$store.undo.hidden(entry.id)">
                            <button type="button" class="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-stone-50" @click="openEntry(entry)">
                                <span class="min-w-0 flex-1">
                                    <span class="block truncate font-medium" x-text="entry.title"></span>
                                    <span class="block truncate text-xs text-stone-500" x-text="entryMeta(entry)"></span>
                                </span>
                                <span class="shrink-0 text-stone-400" aria-hidden="true">›</span>
                            </button>
                        </li>
                    </template>
                </ul>
            </section>

            {{-- Diese Woche: the calendar week Monday–Sunday (‹ › by whole weeks). Each day is a card with zMorge /
                 zMittag / zNacht side by side (three equal columns, also at 390 px): an empty meal is a «+» (adds into
                 the slot), a filled one shows its entries (tap opens the entry). Today's card is highlighted. In the
                 current week the days before today are folded into «Vergangene Tage (n)» (n = their entries, collapsed),
                 so the week starts at today; a browsed week shows all days. --}}
            <section class="space-y-2" :aria-label="$t('This week')">
                <div class="flex items-center gap-1">
                    <h2 class="section-title min-w-0 flex-1 gap-1">
                        <span class="truncate" x-text="thisWeek ? $t('This week') : windowLabel"></span>
                        <span x-show="thisWeek" class="truncate font-normal text-stone-500" x-text="`· ${windowLabel}`"></span>
                    </h2>
                    <button type="button" x-show="!thisWeek" class="min-h-11 px-2 text-sm font-medium text-emerald-800 underline underline-offset-2" @click="moveWindow(0)" x-text="$t('This week')"></button>
                    <button type="button" class="icon-button" @click="moveWindow(-1)" :aria-label="$t('Previous week')" :title="$t('Previous week')">‹</button>
                    <button type="button" class="icon-button" @click="moveWindow(1)" :aria-label="$t('Next week')" :title="$t('Next week')">›</button>
                </div>
                <button type="button" x-show="weekDays.past.length" class="flex min-h-11 w-full items-center gap-2 rounded-lg px-1 text-left text-sm font-medium text-stone-600 hover:bg-stone-100"
                    @click="pastShown = !pastShown" :aria-expanded="pastShown ? 'true' : 'false'">
                    <span aria-hidden="true" class="w-3" x-text="pastShown ? '▾' : '▸'"></span>
                    <span x-text="$t('Past days')"></span>
                    <span class="section-count" x-text="weekDays.pastEntries" :aria-label="$t(':count entries', { count: weekDays.pastEntries })"></span>
                </button>
                <ol class="space-y-2">
                    <template x-for="day in [...(pastShown ? weekDays.past : []), ...weekDays.shown]" :key="day.date">
                        <li class="rounded-xl border p-2.5" :class="day.today ? 'border-emerald-300 bg-emerald-50/50 shadow-sm' : 'border-stone-200 bg-white'"
                            :aria-current="day.today ? 'date' : null">
                            <h3 class="mb-1.5 px-0.5 text-sm font-semibold" :class="day.today ? 'text-emerald-900' : weekend(day.date) ? 'text-stone-800' : 'text-stone-600'" x-text="dayLabel(day.date)"></h3>
                            <div class="grid grid-cols-3 gap-1.5">
                                <template x-for="meal in meals" :key="meal">
                                    <div class="flex min-w-0 flex-col gap-1" role="group" :aria-label="`${dayDate(day.date)} · ${mealLabel(meal)}`">
                                        <span class="truncate px-0.5 text-xs text-stone-500" x-text="mealLabel(meal)"></span>
                                        <template x-for="entry in mealEntries(day, meal)" :key="entry.id">
                                            <button type="button" class="min-h-11 w-full min-w-0 rounded-lg border px-2 py-1.5 text-left text-sm leading-snug"
                                                :class="entry.state === 'done' ? 'border-stone-200 bg-stone-50 text-stone-500' : entry.list_added_at ? 'border-emerald-200 bg-emerald-50 text-emerald-950' : 'border-stone-200 bg-white'"
                                                @click="openEntry(entry)" :title="entryMeta(entry)">
                                                {{-- Done: greyed with a check (no strikethrough) --}}
                                                <span class="line-clamp-3 break-words hyphens-auto">
                                                    <x-done-check x-show="entry.state === 'done'" class="mr-0.5 inline-block align-[-0.15em]" />
                                                    <span x-text="entry.title"></span>
                                                </span>
                                                <span x-show="entry.persons" class="mt-0.5 block truncate text-xs text-stone-500" x-text="$t(':count pers.', { count: entry.persons })"></span>
                                            </button>
                                        </template>
                                        <button type="button" x-show="!mealEntries(day, meal).length"
                                            class="grid min-h-11 w-full place-items-center rounded-lg border border-dashed border-stone-300 text-stone-500 hover:border-emerald-600 hover:bg-emerald-50 hover:text-emerald-800 focus-visible:border-emerald-600"
                                            @click="openAdd(day.date, meal)" :aria-label="$t('Add to :day :meal', { day: dayDate(day.date), meal: mealLabel(meal) })"
                                            :title="$t('Add to :day :meal', { day: dayDate(day.date), meal: mealLabel(meal) })">
                                            <svg viewBox="0 0 24 24" class="size-5" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
                                        </button>
                                    </div>
                                </template>
                            </div>
                        </li>
                    </template>
                </ol>
            </section>

            {{-- Verlauf: done, or scheduled before this week's Monday (derived); greyed with a check --}}
            <section x-show="groups.history.length" class="space-y-2">
                <h2 class="section-title">
                    <span x-text="$t('History')"></span>
                    <span class="section-count" x-text="groups.history.length"></span>
                </h2>
                <ul class="divide-y divide-stone-200 overflow-hidden rounded-lg border border-stone-200 bg-white">
                    <template x-for="entry in groups.history" :key="entry.id">
                        <li x-show="!$store.undo.hidden(entry.id)">
                            <button type="button" class="flex w-full items-center gap-3 px-4 py-2.5 text-left text-stone-500 hover:bg-stone-50" @click="openEntry(entry)">
                                <x-done-check />
                                <span class="min-w-0 flex-1">
                                    <span class="block truncate" x-text="entry.title"></span>
                                    <span class="block truncate text-xs text-stone-500" x-text="entryMeta(entry, { withDate: true })"></span>
                                </span>
                                <span x-show="progress(entryRecipeOf(entry)).total" class="shrink-0 rounded-full px-2 py-0.5 text-xs tabular-nums"
                                    :class="progress(entryRecipeOf(entry)).done === progress(entryRecipeOf(entry)).total ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'"
                                    x-text="$t(':done/:total done', progress(entryRecipeOf(entry)))"></span>
                                <span class="shrink-0 text-stone-400" aria-hidden="true">›</span>
                            </button>
                        </li>
                    </template>
                </ul>
            </section>
        </div>
    </template>

    {{-- Details of an entry (or of a saved recipe of an item link): day, meal, persons and actions --}}
    <x-recipe-dialog>
        <x-slot:meta>
            <p x-show="detail.list_added_at" class="text-xs text-emerald-800" x-text="$t('On a list :date', { date: date(detail.list_added_at) })"></p>
            <p x-show="detail.shared" class="text-xs text-stone-500" x-text="$t('Saved by another member of the list.')"></p>
            <p x-show="detail.unavailable" class="text-xs text-stone-500" x-text="$t('The details of this recipe are not available (removed, or saved by somebody else).')"></p>
        </x-slot:meta>
        <x-slot:linked>
            <template x-if="detailEntry">
                <section class="space-y-2 rounded-lg border border-stone-200 bg-stone-50 p-3">
                    <div class="grid grid-cols-2 gap-2">
                        <label class="block">
                            <span class="label" x-text="$t('Day')"></span>
                            <select class="field w-full" @change="scheduleDetail($event.target.value, detailEntry.meal)">
                                <option value="" :selected="!detailEntry.date || detailEntry.state === 'saved'" x-text="$t('Bookmarked (no day)')"></option>
                                <template x-for="day in dayOptions(detailEntry)" :key="day">
                                    <option :value="day" :selected="detailEntry.state !== 'saved' && detailEntry.date === day" x-text="dayLabel(day)"></option>
                                </template>
                            </select>
                        </label>
                        <label class="block">
                            <span class="label" x-text="$t('Meal')"></span>
                            <select class="field w-full" :disabled="detailEntry.state === 'saved'" @change="scheduleDetail(detailEntry.date ?? today, $event.target.value)">
                                <template x-for="meal in meals" :key="meal">
                                    <option :value="meal" :selected="(detailEntry.meal ?? 'dinner') === meal" x-text="mealLabel(meal)"></option>
                                </template>
                            </select>
                        </label>
                    </div>
                    {{-- Persons (= the wanted servings; own recipes scale from the base confirmed in the servings check below) --}}
                    <div class="flex items-center gap-2">
                        <span class="label mb-0 flex-1" x-text="$t('Persons')"></span>
                        <button type="button" class="icon-button border border-stone-300" @click="setPersons(detailEntry, (detailEntry.persons ?? 1) - 1)" :aria-label="$t('Fewer')">−</button>
                        <input type="number" min="1" max="100" inputmode="numeric" class="field w-16 text-center" :value="detailEntry.persons ?? ''" @change="setPersons(detailEntry, $event.target.value)" :aria-label="$t('Persons')">
                        <button type="button" class="icon-button border border-stone-300" @click="setPersons(detailEntry, (detailEntry.persons ?? 0) + 1)" :aria-label="$t('More')">+</button>
                    </div>
                    <p x-show="detailEntry.creator_email && detailEntry.creator_email !== $store.sync.user?.email" class="text-xs text-stone-500" x-text="$t('Added by :email', { email: detailEntry.creator_email })"></p>
                </section>
            </template>
            <template x-if="linked(detail).length">
                <section>
                    <h3 class="mb-1 font-semibold" x-text="`${$t('On your lists')} (${$t(':done/:total done', progress(detail))})`"></h3>
                    <ul class="divide-y divide-stone-100 overflow-hidden rounded-lg border border-stone-200">
                        <template x-for="entry in linked(detail)" :key="entry.item.id">
                            <li>
                                <a :href="`#/list/${entry.list.id}`" @click.prevent="openLinkedList(entry.list.id)" class="flex items-center gap-2 px-3 py-2 hover:bg-stone-50">
                                    <x-done-check x-show="entry.item.done" />
                                    <span class="min-w-0 flex-1">
                                        <span class="block truncate" :class="entry.item.done && 'text-stone-400'" x-text="[amount(entry.item), entry.item.name].filter(Boolean).join(' ')"></span>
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

        {{-- Entry of the plan --}}
        <template x-if="detailEntry">
            <span class="contents">
                <button type="button" class="mr-auto min-h-11 text-stone-600 underline" @click="remove(detailEntry)" x-text="$t('Remove')"></button>
                <button type="button" x-show="detailEntry.state === 'done'" class="button-secondary" @click="again(detail)" x-text="$t('Plan again')"></button>
                <button type="button" class="button max-sm:w-full" @click="openList(detailEntry)" x-text="$t('Onto a list …')"></button>
            </span>
        </template>
        {{-- A saved recipe outside the plans (item link): bookmark it again; AI ideas can be imported --}}
        <template x-if="!detailEntry">
            <span class="contents">
                <template x-if="ownRecipe(detail) && detail.source === 'ai' && $store.sync.user?.recipes?.connected">
                    <span class="mr-auto">
                        <a x-show="draftUrl(detail)" :href="draftUrl(detail)" target="_blank" rel="noopener" class="button-secondary inline-flex"
                            x-text="$t('Check and import in :name', { name: $store.sync.user.recipes.name })"></a>
                        <button x-show="!draftUrl(detail)" type="button" class="button-secondary inline-flex items-center gap-2" :disabled="busy" @click="importIdea(detail)">
                            <x-spinner x-show="busyKey === `idea:${detail.id}`" />
                            <span x-text="label(`idea:${detail.id}`, $t('Import into :name', { name: $store.sync.user.recipes.name }))"></span>
                        </button>
                    </span>
                </template>
                <button type="button" class="button-secondary" @click="$refs.recipeDialog.close()" x-text="$t('Close')"></button>
                <button type="button" x-show="!detail.unavailable && accountReady" class="button max-sm:w-full" @click="again(detail)" x-text="$t('Plan again')"></button>
            </span>
        </template>
        <template x-if="detailEntry && ownRecipe(detail) && detail.source === 'ai' && $store.sync.user?.recipes?.connected">
            <span class="w-full">
                <a x-show="draftUrl(detail)" :href="draftUrl(detail)" target="_blank" rel="noopener" class="inline-flex min-h-11 items-center text-stone-600 underline"
                    x-text="$t('Check and import in :name', { name: $store.sync.user.recipes.name })"></a>
                <button x-show="!draftUrl(detail)" type="button" class="inline-flex min-h-11 items-center gap-2 text-stone-600 underline" :disabled="busy" @click="importIdea(detail)">
                    <x-spinner x-show="busyKey === `idea:${detail.id}`" />
                    <span x-text="label(`idea:${detail.id}`, $t('Import into :name', { name: $store.sync.user.recipes.name }))"></span>
                </button>
            </span>
        </template>
        <p x-show="error && [`idea:${detail.id}`].includes(errorKey)" class="w-full rounded-lg bg-red-50 px-3 py-2 text-red-800" role="alert" x-text="error"></p>
    </x-recipe-dialog>

    {{-- Add into a slot (or «Vorgemerkt»): free text, a bookmarked entry (moved), an earlier one (copied), an own recipe --}}
    <dialog x-ref="addDialog" class="dialog" @close="adding = null">
        <template x-if="adding">
            <div class="space-y-4">
                <x-dialog-header close="$refs.addDialog.close()" x-text="adding.date ? `${dayLabel(adding.date)} · ${mealLabel(adding.meal)}` : $t('Bookmark')" />
                <form @submit.prevent="addText()" class="space-y-2">
                    <label class="block">
                        <span class="label" x-text="$t('Dish or text')"></span>
                        <input x-ref="addText" x-model="adding.text" class="field w-full" maxlength="255" :placeholder="$t('e.g. Müesli')">
                    </label>
                    <div class="flex items-center gap-2">
                        <label class="flex flex-1 items-center gap-2">
                            <span class="label mb-0" x-text="$t('Persons')"></span>
                            <input type="number" min="1" max="100" inputmode="numeric" class="field w-20 text-center" x-model.number="adding.persons">
                        </label>
                        <button class="button" :disabled="!adding.text.trim()" x-text="$t('Add')"></button>
                    </div>
                </form>

                <template x-if="addCandidates.saved.length">
                    <section>
                        <h3 class="label" x-text="$t('From bookmarked')"></h3>
                        <ul class="divide-y divide-stone-100 overflow-hidden rounded-lg border border-stone-200">
                            <template x-for="entry in addCandidates.saved" :key="entry.id">
                                <li><button type="button" class="block w-full truncate px-3 py-2 text-left hover:bg-stone-50" @click="addFrom(entry)" x-text="entry.title"></button></li>
                            </template>
                        </ul>
                    </section>
                </template>

                {{-- Own recipes of the recipe app by name (online, no AI) --}}
                <section x-show="recipeApp?.connected" class="space-y-2">
                    <h3 class="label" x-text="$t('Own recipe from :name', { name: recipeApp?.name ?? '' })"></h3>
                    {{-- Needs a connection: offline greyed out, a tap shows the tooltip (like the planner's search) --}}
                    <form @submit.prevent="searchOwn()" class="flex gap-2">
                        <input x-model="adding.query" class="field min-w-0 flex-1" :placeholder="$t('Recipe name')">
                        <div class="relative flex shrink-0" data-offline-anchor>
                            <x-offline-tip key="own" align="end" />
                            <button class="button-secondary inline-flex items-center gap-2" :class="!$store.sync.online && 'opacity-50'" :aria-disabled="$store.sync.online ? null : 'true'"
                                :disabled="adding.searching || ($store.sync.online && adding.query.trim().length < 2)">
                                <x-spinner x-show="adding.searching" />
                                <span x-text="$t('Search')"></span>
                            </button>
                        </div>
                    </form>
                    <p x-show="adding.searchError" class="text-sm text-red-700" x-text="adding.searchError"></p>
                    <ul x-show="adding.results.length" class="divide-y divide-stone-100 overflow-hidden rounded-lg border border-stone-200">
                        <template x-for="recipe in adding.results" :key="recipe.key ?? recipe.recipe_id">
                            <li><button type="button" class="block w-full truncate px-3 py-2 text-left hover:bg-stone-50" @click="addOwn(recipe)" x-text="recipe.name"></button></li>
                        </template>
                    </ul>
                </section>

                <template x-if="addCandidates.history.length">
                    <section>
                        <h3 class="label" x-text="$t('From the history')"></h3>
                        <ul class="max-h-48 divide-y divide-stone-100 overflow-y-auto rounded-lg border border-stone-200">
                            <template x-for="entry in addCandidates.history" :key="entry.id">
                                <li><button type="button" class="block w-full truncate px-3 py-2 text-left hover:bg-stone-50" @click="addFrom(entry)" x-text="entry.title"></button></li>
                            </template>
                        </ul>
                    </section>
                </template>

                <div class="flex justify-end">
                    <button type="button" class="button-secondary" @click="$refs.addDialog.close()" x-text="$t('Close')"></button>
                </div>
            </div>
        </template>
    </dialog>

    {{-- Onto a shopping list: the ingredients scaled to the persons (or the title), merge question like the planner --}}
    <dialog x-ref="listDialog" class="dialog" @close="listing = null">
        <template x-if="listing">
            <form class="space-y-4" @submit.prevent="addToList()">
                <x-dialog-header close="$refs.listDialog.close()" x-text="$t('“:name” onto a list', { name: listing.title })" />
                <p x-show="!listing.withIngredients" class="text-sm text-stone-600" x-text="$t('No ingredients saved: the name goes onto the list.')"></p>
                <ul class="max-h-64 divide-y divide-stone-100 overflow-y-auto rounded-lg border border-stone-200">
                    <template x-for="(item, index) in listing.items" :key="index">
                        <li>
                            <label class="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2">
                                <input type="checkbox" class="size-5 shrink-0 accent-emerald-700" x-model="item.selected">
                                <span class="min-w-0 flex-1 truncate" x-text="listItemText(item)"></span>
                            </label>
                        </li>
                    </template>
                </ul>
                <label class="block">
                    <span class="label" x-text="$t('List')"></span>
                    <select class="field w-full" x-model="listing.target" @change="listing.mergeCount = null">
                        <template x-for="list in shoppingLists" :key="list.id">
                            <option :value="list.id" :selected="list.id === listing.target" x-text="list.name"></option>
                        </template>
                        <option value="" x-text="$t('New list')"></option>
                    </select>
                </label>
                <label x-show="!listing.target" class="block">
                    <span class="label" x-text="$t('Name of the new list')"></span>
                    <input x-model="listing.listName" class="field w-full" maxlength="255">
                </label>
                <div x-show="listing.mergeCount" class="notice space-y-2">
                    <p x-text="$t(':count of them are already open on this list. Merge them?', { count: listing.mergeCount })"></p>
                    <div class="flex flex-wrap gap-2">
                        <button type="button" class="button" @click="addToList(true)" x-text="$t('Merge')"></button>
                        <button type="button" class="button-secondary" @click="addToList(false)" x-text="$t('Add anyway')"></button>
                    </div>
                </div>
                <div x-show="!listing.mergeCount" class="flex justify-end gap-2">
                    <button type="button" class="button-secondary" @click="$refs.listDialog.close()" x-text="$t('Cancel')"></button>
                    <button class="button" :disabled="!listing.items.some((item) => item.selected)" x-text="$t('Add to list')"></button>
                </div>
            </form>
        </template>
    </dialog>
</section>
