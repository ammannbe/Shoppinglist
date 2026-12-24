{{--
    Menüplan tab (#/recipes, resources/js/recipe-history.js) = the shared recipe week plan («Rezepte-Wochenplan»):
    plan switcher and «…» (rename, share, delete or leave) on top, then the week first (the main content: the calendar
    week Monday–Sunday, ‹ › by a week, one card per day with zMorge / zMittag / zNacht side by side, several entries per
    meal, every meal with its «+»; in the current week the days before today are folded into «Vergangene Tage (n)»),
    «Vorgemerkt» below it (saved entries: a quick entry bookmarks a dish as free text, the magnifier opens the add dialog
    for own recipes and earlier dishes, users with the assistant get «Im Planer suchen») and «Verlauf (n)» (done, or
    scheduled before this week's Monday; greyed with a check; collapsed like the done items of the lists). Same components and look as the lists and the
    Vorrat (quick entry, swipe rows, SVG chevrons, stone cards, 44 px targets; the app has no dark mode). Entries live in RxDB (offline, synced, shared with the plan's members). Tap opens the details
    (recipe dialog, centered) with day, meal, order within the meal, persons and the actions; «+» adds a free text, a
    bookmarked or earlier entry or an own recipe. «Verschieben» (dialog) and «Einplanen …» (rows of «Vorgemerkt») turn
    the meals into targets: a tap moves the entry there (undo in the toast), the bar at the bottom cancels.
    `#/recipes/<key>` (recipe links of items) opens the dialog of that key.
--}}
<section x-show="route.view === 'recipes'" class="space-y-5" :class="moving && 'pb-16'"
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

    {{-- Plan switcher (<x-view-switcher>, same as the lists and the Vorrat; default: the last chosen plan on this device),
         «Neuer Menüplan …» as last option, «…» with rename, share (owner, like lists), delete or leave --}}
    <x-view-switcher x-show="accountReady" label="$t('Week plan')" value="plan?.id ?? ''"
        views="plans.map((each) => ({ value: each.id, label: each.is_owner === false ? `${each.name} (${each.owner_email})` : each.name }))"
        actions="[{ id: 'new', label: $t('New week plan …'), run: () => newPlan() }]" choose="choosePlan(view)"
        menu="planMenu" shared="planShared" />
    <x-planner-error key="leave" />

    {{-- Only built while shown: the history grows and would slow down the app start --}}
    <template x-if="accountReady && plan && route.view === 'recipes'">
        <div class="space-y-5">
            {{-- The week (main content, first): the calendar week Monday–Sunday under the sticky week bar (‹ › by whole weeks).
                 Each day is a card with zMorge / zMittag / zNacht side by side (three equal columns, also at 390 px, Benjamin
                 2026-12-12): a meal shows its dishes in one box (several per meal, in their order; tap opens the entry) and
                 its «+»: an empty meal is a dashed 44 px «+» box (a free slot), below dishes a calm «+» without a box (36 px,
                 44 px hit area). While an entry is moved, the other meals show «Hierhin» instead. Today's card has the emerald
                 accent and a «Heute» badge, tomorrow a «Morgen» badge. In the current week the days before today are folded
                 into «Vergangene Tage (n)» (n = their entries, collapsed), so the week starts at today; a browsed week shows
                 all days. Swiping sideways on the week (bar and days; touch and pen) changes the week like ‹ ›, so do ← →
                 (resources/js/week-swipe.js: `touch-action: pan-y pinch-zoom` keeps scrolling and zooming the browser's,
                 direction lock, screen edges left to the back gestures, no swipe with a dialog, a menu or while moving). --}}
            <section data-week x-init="bindSwipe($el)" class="touch-pan-y touch-pinch-zoom scroll-mt-[calc(3rem+1px+env(safe-area-inset-top))]" :aria-label="weekTitle">
                {{-- Week bar: sticks below the app header while the days scroll (a hairline once it covers them, `weekStuck`;
                     the sentinel above it tells). The week relative to today («Diese Woche», «Nächste Woche», «In 3 Wochen» …)
                     with the calendar week and its dates below (announced when it changes); «Heute» (only in another week)
                     goes back to the current week; ‹ › by a week (SVG chevrons like the sections of «Alle Listen»). --}}
                <div x-init="watchStuck($el)" class="h-px" aria-hidden="true"></div>
                <div class="sticky top-[calc(3rem+1px+env(safe-area-inset-top))] z-[5] -mx-3 flex items-center gap-1 border-b bg-stone-50/95 px-3 py-1 backdrop-blur"
                    :class="weekStuck ? 'border-stone-200' : 'border-transparent'">
                    <div class="min-w-0 flex-1" aria-live="polite">
                        <h2 class="truncate text-base font-semibold text-stone-900" x-text="weekTitle"></h2>
                        <p class="truncate text-xs text-stone-500" x-text="weekSubtitle"></p>
                    </div>
                    <button type="button" x-show="!thisWeek" class="pill mr-1 border-stone-300 bg-white font-medium text-stone-700 hover:bg-stone-50" @click="goToToday()"
                        :title="$t('Back to this week')" x-text="$t('Today')"></button>
                    <button type="button" class="icon-button" @click="changeWeek(-1)" aria-keyshortcuts="ArrowLeft" :aria-label="$t('Previous week')" :title="`${$t('Previous week')} (←)`">
                        <svg viewBox="0 0 24 24" class="size-5" aria-hidden="true"><path d="M15 6l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
                    </button>
                    <button type="button" class="icon-button" @click="changeWeek(1)" aria-keyshortcuts="ArrowRight" :aria-label="$t('Next week')" :title="`${$t('Next week')} (→)`">
                        <svg viewBox="0 0 24 24" class="size-5" aria-hidden="true"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
                    </button>
                </div>
                {{-- The days (swiped and sliding in: `slideStyle`); clipped sideways so a swipe never scrolls the page --}}
                <div class="mt-2 overflow-x-clip">
                    <div class="space-y-2" :style="slideStyle">
                        {{-- Folded like the done items of the lists: «Vergangene Tage (n) ▸» (n = their entries) --}}
                        <button type="button" x-show="weekDays.past.length" class="min-h-11 text-sm font-medium text-stone-600" @click="pastShown = !pastShown"
                            :aria-expanded="pastShown ? 'true' : 'false'" x-text="`${$t('Past days')} (${weekDays.pastEntries}) ${pastShown ? '▾' : '▸'}`"></button>
                        {{-- Nothing planned in the shown week: how to start (the «+» boxes stay below) and how to change the week --}}
                        <p x-show="weekEmpty && !moving" class="px-0.5 text-sm text-stone-500">
                            <span x-text="$t('Nothing planned yet. Tap + at a meal to add a dish.')"></span>
                            <span class="pointer-fine:hidden" x-text="$t('Swipe sideways for another week.')"></span>
                            <span class="pointer-coarse:hidden" x-text="$t('The arrow keys ← → change the week.')"></span>
                        </p>
                        <ol class="space-y-2">
                            <template x-for="day in [...(pastShown ? weekDays.past : []), ...weekDays.shown]" :key="day.date">
                                {{-- Cards like the lists' (rounded-lg, stone border, white); today with the app's emerald accent. Title: the
                                     weekday and the date («Mittwoch 23.12.»), muted for the past days of the current week --}}
                                <li class="rounded-lg border p-2.5" :class="day.today ? 'border-emerald-300 bg-emerald-50/50' : 'border-stone-200 bg-white'"
                                    :aria-current="day.today ? 'date' : null">
                                    <div class="mb-1.5 flex items-center gap-2 px-0.5">
                                        <h3 class="min-w-0 flex-1 truncate text-sm">
                                            <span class="font-medium" :class="day.today ? 'text-emerald-900' : day.date < today ? 'text-stone-500' : 'text-stone-800'" x-text="weekdayLong(day.date)"></span>
                                            <span class="text-stone-500" x-text="shortDay(day.date)"></span>
                                        </h3>
                                        <span x-show="day.today" class="shrink-0 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800" x-text="$t('Today')"></span>
                                        <span x-show="day.date === tomorrow" class="shrink-0 rounded-full bg-stone-100 px-2 py-0.5 text-xs text-stone-600" x-text="$t('Tomorrow')"></span>
                                    </div>
                                    <div class="grid grid-cols-3 gap-1.5">
                                        <template x-for="meal in meals" :key="meal">
                                            <div class="flex min-w-0 flex-col gap-1" role="group" :aria-label="`${dayDate(day.date)} · ${mealLabel(meal)}`">
                                                <span class="truncate px-0.5 text-xs text-stone-500" x-text="mealLabel(meal)"></span>
                                                {{-- The dishes of a meal in one box (one meal of several dishes), divided like list rows --}}
                                                <ul x-show="mealEntries(day, meal).length" class="divide-y divide-stone-200 overflow-hidden rounded-lg border border-stone-200 bg-white">
                                                    <template x-for="entry in mealEntries(day, meal)" :key="entry.id">
                                                        <li>
                                                            <button type="button" class="block min-h-11 w-full min-w-0 px-2 py-1.5 text-left text-sm leading-snug focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-600 enabled:hover:bg-stone-50"
                                                                :class="[
                                                                    entry.state === 'done' && 'bg-stone-50 text-stone-500',
                                                                    moving?.id === entry.id ? 'bg-emerald-50 ring-2 ring-inset ring-emerald-600' : moving && 'opacity-60',
                                                                ]"
                                                                :disabled="Boolean(moving)" @click="openEntry(entry)" :title="entryMeta(entry)">
                                                                {{-- Done: greyed with a check (no strikethrough) --}}
                                                                <span class="line-clamp-3 break-words hyphens-auto">
                                                                    <x-done-check x-show="entry.state === 'done'" class="mr-0.5 inline-block align-[-0.15em]" />
                                                                    <span x-text="entry.title"></span>
                                                                </span>
                                                                {{-- Persons and, once on a shopping list, a cart (an icon with a text, not a colour only) --}}
                                                                <span x-show="entry.persons || entry.list_added_at" class="mt-0.5 flex min-w-0 items-center gap-1 text-xs text-stone-500">
                                                                    <svg x-show="entry.list_added_at" viewBox="0 0 24 24" class="size-3.5 shrink-0 text-emerald-700" fill="none" stroke="currentColor" stroke-width="2"
                                                                        stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4h2l2.4 11h10.2L20 7H6.2"/><circle cx="9" cy="19" r="1.5"/><circle cx="17" cy="19" r="1.5"/></svg>
                                                                    <span x-show="entry.list_added_at" class="sr-only" x-text="$t('On a list')"></span>
                                                                    <span class="truncate" x-text="personsText(entry.recipe, entry.persons)"></span>
                                                                </span>
                                                            </button>
                                                        </li>
                                                    </template>
                                                </ul>
                                                {{-- «+» of every meal: an empty meal is a dashed 44 px box (a free slot); below dishes a calm «+» without a box,
                                                     36 px with a 44 px hit area (.touch-target, the 4 px gap above) --}}
                                                <button type="button" x-show="!moving"
                                                    class="grid w-full place-items-center rounded-lg text-stone-500 hover:bg-emerald-50 hover:text-emerald-800"
                                                    :class="mealEntries(day, meal).length ? 'touch-target h-9' : 'min-h-11 border border-dashed border-stone-300 hover:border-emerald-600 focus-visible:border-emerald-600'"
                                                    @click="openAdd(day.date, meal)" :aria-label="$t('Add to :day :meal', { day: dayDate(day.date), meal: mealLabel(meal) })"
                                                    :title="$t('Add to :day :meal', { day: dayDate(day.date), meal: mealLabel(meal) })">
                                                    <svg viewBox="0 0 24 24" :class="mealEntries(day, meal).length ? 'size-4' : 'size-5'" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
                                                </button>
                                                {{-- Moving an entry: every other meal is a target (at its end) --}}
                                                <button type="button" x-show="isMoveTarget(day.date, meal)"
                                                    class="min-h-11 w-full rounded-lg border-2 border-dashed border-emerald-600 bg-emerald-50 px-1 text-sm font-medium text-emerald-800 hover:bg-emerald-100"
                                                    @click="moveHere(day.date, meal)" :aria-label="$t('Move to :day :meal', { day: dayDate(day.date), meal: mealLabel(meal) })" x-text="$t('Here')"></button>
                                            </div>
                                        </template>
                                    </div>
                                </li>
                            </template>
                        </ol>
                    </div>
                </div>
            </section>

            {{-- Vorgemerkt (below the week): recipes and texts without a day. Quick entry like the lists' sections (field +
                 «+», 44 px): the dish is bookmarked as free text (no planner needed, offline); the magnifier opens the add
                 dialog (own recipes of the recipe app, earlier dishes). Rows like list rows, one line each (the title, the
                 persons and source on the right): tap opens the entry; swipe, long press or «…»: «Einplanen …» (into a
                 meal), «Auf Liste …», «Entfernen»; hold and move (touch) or drag (mouse) orders them. --}}
            <section class="space-y-2" aria-labelledby="menu-bookmarked">
                <div class="flex min-h-11 items-center gap-2">
                    <h2 id="menu-bookmarked" class="section-title min-w-0 flex-1">
                        <span x-text="$t('Bookmarked')"></span>
                        <span x-show="groups.saved.length" class="section-count" x-text="groups.saved.length"></span>
                    </h2>
                    <a x-show="plannerAvailable" href="#/planner" class="touch-target shrink-0 text-sm font-medium text-emerald-800 underline underline-offset-2"
                        @click.prevent="openPlanner()" x-text="$t('Find in the planner')"></a>
                </div>
                <form x-show="!moving" @submit.prevent="bookmarkText()" class="flex items-start gap-2">
                    <input x-model="quickText" class="field h-11 min-w-0 flex-1" maxlength="255" autocomplete="off" enterkeyhint="enter"
                        :placeholder="$t('Bookmark a dish')" :aria-label="$t('Bookmark a dish')">
                    <button class="button-secondary size-11 shrink-0 px-0 py-0" :aria-label="$t('Bookmark')" :title="$t('Bookmark')">
                        <svg viewBox="0 0 24 24" class="size-5" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>
                    </button>
                    <button type="button" x-show="recipeApp?.connected || groups.history.length" class="button-secondary size-11 shrink-0 px-0 py-0" @click="openAdd()"
                        :aria-label="$t('Search recipes and earlier dishes')" :title="$t('Search recipes and earlier dishes')">
                        <svg viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/></svg>
                    </button>
                </form>
                {{-- Moving an entry of the week: «Vorgemerkt» is a target too --}}
                <button type="button" x-show="isMoveTarget(null)" class="flex min-h-11 w-full items-center justify-center rounded-lg border-2 border-dashed border-emerald-600 bg-emerald-50 px-3 text-sm font-medium text-emerald-800 hover:bg-emerald-100"
                    @click="moveHere()" x-text="$t('Move here (no day)')"></button>
                <p x-show="!groups.saved.length && !moving" class="py-2 text-sm text-stone-500" x-text="`${$t('Nothing bookmarked.')} ${$t('Collect dishes here that have no day yet.')}`"></p>
                <ul x-show="groups.saved.length" class="divide-y divide-stone-200 overflow-hidden rounded-lg border border-stone-200 bg-white" @row-move="moveSaved($event.detail)">
                    <template x-for="entry in groups.saved" :key="entry.id">
                        <x-swipe-row actions="entryActions(entry)" x-bind:data-sort-id="entry.id">
                            <button type="button" class="flex min-h-11 min-w-0 flex-1 items-center gap-3 py-3 pl-4 text-left pointer-coarse:pr-4 pointer-fine:pr-3"
                                :class="moving?.id === entry.id ? 'bg-emerald-50 ring-2 ring-inset ring-emerald-600' : moving && 'opacity-60'" :disabled="Boolean(moving)" @click="openEntry(entry)">
                                <span class="min-w-0 flex-1 truncate" x-text="entry.title"></span>
                                <span x-show="entryMeta(entry)" class="max-w-[45%] shrink-0 truncate text-xs text-stone-500" x-text="entryMeta(entry)"></span>
                            </button>
                        </x-swipe-row>
                    </template>
                </ul>
            </section>

            {{-- Verlauf: done, or scheduled before this week's Monday (derived); greyed with a check. Collapsed like the
                 done items of the lists («Verlauf (n) ▸», device only); the rows are only built while shown (x-if): the
                 history keeps growing. --}}
            <section x-show="groups.history.length">
                <button type="button" class="min-h-11 text-sm font-medium text-stone-600" @click="historyShown = !historyShown" :aria-expanded="historyShown ? 'true' : 'false'"
                    x-text="`${$t('History')} (${groups.history.length}) ${historyShown ? '▾' : '▸'}`"></button>
                <template x-if="historyShown">
                    <ul class="mt-1 divide-y divide-stone-200 overflow-hidden rounded-lg border border-stone-200 bg-white">
                        <template x-for="entry in groups.history" :key="entry.id">
                            <li x-show="!$store.undo.hidden(entry.id)">
                                <button type="button" class="flex min-h-11 w-full items-center gap-3 py-2.5 pr-3 pl-4 text-left text-stone-500 hover:bg-stone-50" @click="openEntry(entry)">
                                    <x-done-check />
                                    <span class="min-w-0 flex-1">
                                        <span class="block truncate" x-text="entry.title"></span>
                                        <span class="block truncate text-xs text-stone-500" x-text="entryMeta(entry, { withDate: true })"></span>
                                    </span>
                                    <span x-show="progress(entryRecipeOf(entry)).total" class="shrink-0 rounded-full px-2 py-0.5 text-xs tabular-nums"
                                        :class="progress(entryRecipeOf(entry)).done === progress(entryRecipeOf(entry)).total ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'"
                                        x-text="$t(':done/:total done', progress(entryRecipeOf(entry)))"></span>
                                </button>
                            </li>
                        </template>
                    </ul>
                </template>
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
            {{-- Like the plan sheet: no box, rows with a medium label, the persons stepper of the sheet (64 × 40 field) --}}
            <template x-if="detailEntry">
                <section class="space-y-3">
                    {{-- Stacked on phones (like the plan sheet): the day («Morgen · Fr., 25.12.») is not cut --}}
                    <div class="grid gap-2 sm:grid-cols-2">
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
                    {{-- Several entries in the meal (or in «Vorgemerkt»): ↑ / ↓ within it --}}
                    <div x-show="detailSiblings.length > 1" class="flex items-center gap-2">
                        <span class="flex-1 font-medium" x-text="$t('Order')"></span>
                        <button type="button" class="icon-button border border-stone-300 disabled:opacity-40" :disabled="detailSiblings[0]?.id === detailEntry.id" @click="shift(detailEntry, -1)"
                            :aria-label="$t('Move :name up', { name: detailEntry.title })" :title="$t('Move :name up', { name: detailEntry.title })">
                            <svg viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>
                        </button>
                        <button type="button" class="icon-button border border-stone-300 disabled:opacity-40" :disabled="detailSiblings.at(-1)?.id === detailEntry.id" @click="shift(detailEntry, 1)"
                            :aria-label="$t('Move :name down', { name: detailEntry.title })" :title="$t('Move :name down', { name: detailEntry.title })">
                            <svg viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M6 13l6 6 6-6"/></svg>
                        </button>
                    </div>
                    {{-- Persons (= the wanted servings; own recipes scale from the base confirmed in the servings check below) --}}
                    <div class="flex items-center gap-2">
                        <span class="flex-1 font-medium" x-text="wantedLabel(detail, $t('Persons'))"></span>
                        <button type="button" class="icon-button border border-stone-300 disabled:opacity-40" @click="setPersons(detailEntry, (detailEntry.persons ?? 1) - 1)" :disabled="(detailEntry.persons ?? 1) <= wantedLimits(detail).min" :aria-label="$t('Fewer')">−</button>
                        <input type="number" :min="wantedLimits(detail).min" :max="wantedLimits(detail).max" inputmode="numeric" class="field h-10 w-16 px-2 py-1 text-center" :value="detailEntry.persons ?? ''" @change="setPersons(detailEntry, $event.target.value)" :aria-label="$t('Persons')">
                        <button type="button" class="icon-button border border-stone-300 disabled:opacity-40" @click="setPersons(detailEntry, (detailEntry.persons ?? 0) + 1)" :disabled="(detailEntry.persons ?? 0) >= wantedLimits(detail).max" :aria-label="$t('More')">+</button>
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

        {{-- Text actions above the footer: «Entfernen» and «Wieder planen» (history) of an entry, an AI idea's import
             into the recipe app; the footer itself is «Schliessen» + the primary action (.dialog-footer) --}}
        <x-slot:extra x-show="detailEntry || (ownRecipe(detail) && detail.source === 'ai' && $store.sync.user?.recipes?.connected) || (error && errorKey === `idea:${detail.id}`)">
            <template x-if="detailEntry">
                <span class="contents">
                    {{-- Into another meal (or «Vorgemerkt»): the meals of the week become targets --}}
                    <button type="button" x-show="detailEntry.state !== 'done'" class="min-h-11 text-stone-600 underline" @click="startMove(detailEntry)" x-text="$t('Move')"></button>
                    <button type="button" class="min-h-11 text-stone-600 underline" @click="remove(detailEntry)" x-text="$t('Remove')"></button>
                    <button type="button" x-show="detailEntry.state === 'done'" class="min-h-11 text-stone-600 underline" @click="again(detail)" x-text="$t('Plan again')"></button>
                </span>
            </template>
            <template x-if="ownRecipe(detail) && detail.source === 'ai' && $store.sync.user?.recipes?.connected">
                <span class="contents">
                    <a x-show="draftUrl(detail)" :href="draftUrl(detail)" target="_blank" rel="noopener" class="inline-flex min-h-11 items-center text-stone-600 underline"
                        x-text="$t('Check and import in :name', { name: $store.sync.user.recipes.name }) + ' ↗'"></a>
                    <button x-show="!draftUrl(detail)" type="button" class="inline-flex min-h-11 items-center gap-2 text-stone-600 underline" :disabled="busy" @click="importIdea(detail)">
                        <x-spinner x-show="busyKey === `idea:${detail.id}`" />
                        <span x-text="label(`idea:${detail.id}`, $t('Import into :name', { name: $store.sync.user.recipes.name }))"></span>
                    </button>
                </span>
            </template>
            <p x-show="error && [`idea:${detail.id}`].includes(errorKey)" class="w-full rounded-lg bg-red-50 px-3 py-2 text-red-800" role="alert" x-text="error"></p>
        </x-slot:extra>
        <button type="button" class="button-secondary" @click="$refs.recipeDialog.close()" x-text="$t('Close')"></button>
        {{-- Entry of the plan: onto a list; a saved recipe outside the plans (item link): bookmark it again --}}
        <template x-if="detailEntry">
            <button type="button" class="button" @click="openList(detailEntry)" x-text="$t('Onto a list …')"></button>
        </template>
        <template x-if="!detailEntry && !detail.unavailable && accountReady">
            <button type="button" class="button" @click="again(detail)" x-text="$t('Plan again')"></button>
        </template>
    </x-recipe-dialog>

    {{-- Add into a slot (or «Vorgemerkt»): free text, a bookmarked entry (moved), an earlier one (copied), an own recipe;
         fields and rows 44 px like the rest of the app. Typing into «Gericht oder Text» filters «Aus «Vorgemerkt»» and
         «Aus dem Verlauf» (meal-plan-search.js, matches marked); the body keeps its opening height (`lockAddHeight`),
         so nothing jumps while rows disappear. --}}
    <dialog x-ref="addDialog" class="dialog" @close="adding = null">
        <template x-if="adding">
            <div x-ref="addBody" class="flex flex-col space-y-4">
                <x-dialog-header close="$refs.addDialog.close()" x-text="adding.date ? `${dayLabel(adding.date)} · ${mealLabel(adding.meal)}` : $t('Bookmark')" />
                <form @submit.prevent="addText()" class="space-y-2">
                    <label class="block">
                        <span class="label" x-text="$t('Dish or text')"></span>
                        {{-- Also filters the rows below: the ✕ of the search fields (a text field, it adds too) --}}
                        <x-search-field type="text" model="adding.text" x-ref="addText" class="h-11" maxlength="255" autocomplete="off" x-bind:placeholder="$t('e.g. Müesli')" />
                    </label>
                    <div class="flex items-center gap-2">
                        <label class="flex flex-1 items-center gap-2">
                            <span class="label mb-0" x-text="$t('Persons')"></span>
                            <input type="number" min="1" max="100" inputmode="numeric" class="field h-11 w-16 px-2 text-center" x-model.number="adding.persons">
                        </label>
                        <button class="button" :disabled="!adding.text.trim()" x-text="$t('Add')"></button>
                    </div>
                </form>

                <p class="sr-only" aria-live="polite" x-text="addSearchStatus"></p>
                {{-- A search hides every row: say so; «Hinzufügen» still adds the typed text --}}
                <template x-if="addCandidates.empty">
                    <p class="rounded-lg border border-dashed border-stone-300 px-3 py-2.5 text-sm text-stone-600" role="status" data-add-empty>
                        <span class="block font-medium text-stone-700" x-text="adding.date ? $t('Nothing found in bookmarked or the history.') : $t('Nothing found in the history.')"></span>
                        <span class="block" x-text="$t('“Add” puts “:text” in as text.', { text: adding.text.trim() })"></span>
                    </p>
                </template>

                <template x-if="addCandidates.saved.length">
                    <section>
                        <h3 class="label" x-text="$t('From bookmarked')"></h3>
                        <ul class="divide-y divide-stone-100 overflow-hidden rounded-lg border border-stone-200" data-add-saved>
                            <template x-for="row in addCandidates.saved" :key="row.entry.id">
                                <li><x-meal-add-row /></li>
                            </template>
                        </ul>
                    </section>
                </template>

                {{-- Own recipes of the recipe app by name (online, no AI) --}}
                <section x-show="recipeApp?.connected" class="space-y-2">
                    <h3 class="label" x-text="$t('Own recipe from :name', { name: recipeApp?.name ?? '' })"></h3>
                    {{-- Needs a connection: offline greyed out, a tap shows the tooltip (like the planner's search) --}}
                    <form @submit.prevent="searchOwn()" class="flex gap-2">
                        <x-search-field model="adding.query" wrapper="min-w-0 flex-1" class="h-11" autocomplete="off" x-bind:placeholder="$t('Recipe name')" x-bind:aria-label="$t('Recipe name')" />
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
                            <li><button type="button" class="block min-h-11 w-full truncate px-3 py-2.5 text-left hover:bg-stone-50" @click="addOwn(recipe)" x-text="recipe.name"></button></li>
                        </template>
                    </ul>
                </section>

                <template x-if="addCandidates.history.length">
                    <section>
                        <h3 class="label" x-text="$t('From the history')"></h3>
                        <ul class="max-h-48 divide-y divide-stone-100 overflow-y-auto rounded-lg border border-stone-200" data-add-history>
                            <template x-for="row in addCandidates.history" :key="row.entry.id">
                                <li><x-meal-add-row /></li>
                            </template>
                        </ul>
                    </section>
                </template>

                <div class="dialog-footer mt-auto">
                    <button type="button" class="button-secondary" @click="$refs.addDialog.close()" x-text="$t('Close')"></button>
                </div>
            </div>
        </template>
    </dialog>

    {{-- Moving an entry («Verschieben», «Einplanen …»): what is moved and «Abbrechen», above the tab bar like the undo toast
         (z-30: below the toasts); the meals of the week and «Vorgemerkt» show «Hierhin». Esc and leaving the tab cancel too. --}}
    <div x-show="moving" x-transition.opacity role="status" aria-live="polite" data-move-bar
        class="fixed inset-x-3 bottom-[calc(0.75rem+var(--tab-bar-space)+env(safe-area-inset-bottom))] z-30 mx-auto flex max-w-xl items-center gap-3 rounded-lg bg-stone-900 px-4 py-1 text-sm text-white shadow-lg">
        <span class="min-w-0 flex-1 py-2 break-words line-clamp-2" x-text="$t('Move “:name”: tap where it goes.', { name: moving?.title ?? '' })"></span>
        <button type="button" class="-mx-1 min-h-11 shrink-0 px-1 font-semibold text-emerald-300 uppercase" @click="cancelMove()" x-text="$t('Cancel')"></button>
    </div>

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
                    <div class="dialog-footer">
                        <button type="button" class="button-secondary" @click="addToList(false)" x-text="$t('Add anyway')"></button>
                        <button type="button" class="button" @click="addToList(true)" x-text="$t('Merge')"></button>
                    </div>
                </div>
                <div x-show="!listing.mergeCount" class="dialog-footer">
                    <button type="button" class="button-secondary" @click="$refs.listDialog.close()" x-text="$t('Cancel')"></button>
                    <button class="button" :disabled="!listing.items.some((item) => item.selected)" x-text="$t('Add to list')"></button>
                </div>
            </form>
        </template>
    </dialog>
</section>
