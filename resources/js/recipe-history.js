import Alpine from 'alpinejs';
import { createApi, HttpError } from './api.js';
import { formatAmount, shortDate, uuid7 } from './helpers.js';
import { closeDialogThen } from './layers.js';
import {
    againEntry, addDays, entryIngredients, entryOfKey, entryRecipe, entryServingsChanges, foldPastDays, groupEntries, isoWeek, linkKey, listAddedChanges,
    localDate, MEAL_LABELS, MEALS, movedWindow, normalizePersons, recipeSnapshot, relativeWeek, sameSlot, scheduleChanges, shiftedOrder, slotEntries, slotOf,
    unscheduleChanges, weekOffset, weekStart,
} from './meal-plan.js';
import {
    createPlan, currentPlan, defaultPersons, ensurePlan, entries, insertEntry, moveEntry, orderSlot, patchEntry, planEntries, plans, removeEntry, removePlan,
    renamePlan, restoreEntries, shiftEntry, updateRecipeEntries,
} from './meal-plan-store.js';
import { addCandidates, recipeRows, recipeSearcher, recipeSearchQuery } from './meal-plan-search.js';
import { currentSelection, sendUsedRecipes } from './planner.js';
import { needsDishDetails } from './planner-state.js';
import { linkedItems, recipeProgress, unavailableRecipe } from './recipe-links.js';
import { offlineTips } from './offline-tip.js';
import { requests } from './requests.js';
import { servingsCheck } from './servings-check.js';
import { bindWeekSwipe, keyDirection } from './week-swipe.js';

// Menüplan tab (#/recipes) = the shared recipe week plan («Rezepte-Wochenplan», meal-plan.js,
// meal-plan-store.js): plan switcher and sharing on top, then the week first (the calendar week Monday–Sunday
// under a sticky week bar, browsable by weeks with ‹ ›, ← → and a sideways swipe (week-swipe.js); per day a card
// with zMorge/zMittag/zNacht side by side, several entries per meal, each meal with its «+»), «Vorgemerkt» below it (saved entries; a quick entry bookmarks a dish as free text, no
// planner needed) and «Verlauf» (done, or scheduled before this week's Monday). Entries are read and written in
// RxDB (offline, synced, shared with the plan's members).
// A tap opens the details (recipe dialog): day and meal, order within the meal (↑/↓), persons, onto a shopping
// list, «Verschieben» (the meals become targets, a tap moves it), remove, plan again (no «Erledigt»: `done` comes
// from «Auf Liste …» without a day). Users with the assistant also find recipes in the planner (link).
// `#/recipes/<key>` (recipe links of items) opens the entry of that key, else the user's
// saved recipe (GET /planned-recipes, cached), else a stand-in from the items. Usable without the assistant.

const api = createApi();
// Days of the week at rest (no swipe, no slide).
const RESTING = { x: 0, fade: 0, animate: false };
const reducedMotion = () => Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
// The user's saved recipes as last loaded (GET /planned-recipes), removed with the local data.
const CACHE_KEY = 'shoppinglist.recipes';
// Shopping list entries were last put on (device only), shared with the planner's plan sheet.
const LIST_KEY = 'shoppinglist.planner-list';

export function clearRecipeCache() {
    localStorage.removeItem(CACHE_KEY);
}

function cachedRecipes() {
    try {
        return JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null');
    } catch {
        return null;
    }
}

/**
 * @param {object} options
 * @param {(hash: string) => void} options.open opens another tab or a list (shoppinglist.openTab)
 * @param {(hash: string) => void} options.replace replaces the current history entry
 * @param {(id: string) => void} [options.share] opens the share dialog of a plan
 * @param {(target: string, name: string, items: object[], merge: boolean) => Promise<string>} [options.addItems] adds items to a list (new without target)
 * @param {(target: string, items: object[]) => number} [options.merges] items that could be merged into open ones
 * @param {() => object[]} [options.lists] shopping lists to add to
 * @param {(item: object) => string} [options.amountText]
 */
export function recipeHistory({ open: openTab, replace, share = () => {}, addItems = null, merges = () => 0, lists = () => [], amountText = () => '' }) {
    const servingsBase = servingsCheck();
    // «Rezept aus …» of the add dialog (one per component, outside the reactive data).
    let ownSearch = null;

    return {
        ...requests(),
        ...servingsBase,
        // The user's saved recipes (details of own recipes, drafts), cached.
        recipes: cachedRecipes() ?? [],
        today: localDate(),
        // Monday of the shown week (‹ › move it by a week, «Diese Woche» back to the current one).
        start: weekStart(localDate()),
        // Timer of the next midnight (the week moves along while the tab stays open).
        midnightTimer: null,
        // Recipe shown in the dialog (an entry as recipe, entryRecipe(), or a saved recipe).
        detail: null,
        // Key to open once the tab is shown (#/recipes/<key>).
        pending: null,
        // Adding into a slot (dialog): { date, meal, text, persons, own: «Rezept aus …» ({ query, results, searching, error }) }; date null: «Vorgemerkt».
        adding: null,
        // Putting an entry on a shopping list (dialog): { entryId, title, items, target, listName, mergeCount }.
        listing: null,
        // Quick entry of «Vorgemerkt» (a dish as free text).
        quickText: '',
        // Entry being moved («Verschieben»): { id, title, slot }; the meals of the week (and «Vorgemerkt») are targets.
        moving: null,
        meals: MEALS,
        // «Vergangene Tage (n)» of the current week shown (folded by default, device only, not kept).
        pastShown: false,
        // «Verlauf (n)» shown (collapsed by default like the done items of the lists, device only, not kept).
        historyShown: false,
        // The week bar is stuck below the header (watchStuck): a hairline separates it from the days below.
        weekStuck: false,
        stuckObserver: null,
        // The days of the week while swiped or sliding in (`slideStyle`): offset (px), fading (0–1), animated.
        slide: RESTING,
        slideTimer: null,
        slideFrame: null,
        // Removes the swipe listeners of the week (bindSwipe).
        unbindSwipe: null,
        // Offline: «Suchen» of the add dialog is greyed out, a tap shows the tooltip (<x-offline-tip key="own">).
        ...offlineTips(),

        init() {
            this.watchOfflineTip();
            const opened = () => {
                const [, view, key] = location.hash.split('/');
                if (view !== 'recipes') {
                    this.moving = null;
                    return;
                }
                this.refreshToday();
                if (key) {
                    // The dialog gets its own history entry on #/recipes: back closes it, then leaves the tab.
                    this.pending = decodeURIComponent(key);
                    replace('#/recipes');
                    return;
                }
                this.load();
            };
            window.addEventListener('hashchange', opened);
            // Saved recipes the planner changed.
            window.addEventListener('planned-recipe', (event) => {
                const known = this.recipes.some((each) => each.id === event.detail.id);
                this.store(known ? this.recipes.map((each) => (each.id === event.detail.id ? event.detail : each)) : [...this.recipes, event.detail]);
            });
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'visible') this.refreshToday();
            });
            // Esc ends moving (a dialog on top closes first).
            window.addEventListener('keydown', (event) => {
                if (event.key === 'Escape' && this.moving && !document.querySelector('dialog[open]')) this.cancelMove();
            });
            // ← / → change the week like ‹ › (not while typing, in a select, a menu or a dialog; Alt+← stays the browser's back).
            window.addEventListener('keydown', (event) => {
                if (this.route?.view !== 'recipes' || !this.accountReady || !this.plan || this.menu || document.querySelector('dialog[open]')) return;
                const direction = keyDirection(event);
                if (!direction) return;
                event.preventDefault();
                this.changeWeek(direction);
            });
            this.scheduleMidnight();
            // The first plan is created once the device knows the account's plans (synced or offline).
            Alpine.effect(() => {
                const status = Alpine.store('sync').status;
                const ready = Alpine.store('sync').user?.verified && ['synced', 'offline'].includes(status);
                if (ready && location.hash.startsWith('#/recipes')) queueMicrotask(() => this.ensurePlan());
            });
            opened();
        },

        /** A new day (after midnight): today moves, the current week moves along to a new week (browsed weeks stay). */
        refreshToday() {
            const today = localDate();
            if (today !== this.today) Object.assign(this, movedWindow({ today: this.today, start: this.start }, today));
        },

        /** Checks the day again shortly after the next local midnight (also while the app stays in front). */
        scheduleMidnight() {
            clearTimeout(this.midnightTimer);
            const now = new Date();
            const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5);
            this.midnightTimer = setTimeout(() => {
                this.refreshToday();
                this.scheduleMidnight();
            }, Math.min(next - now, 2 ** 31 - 1));
        },

        /** Saved recipes of the server (own details); entries come from the local database. */
        async load() {
            this.ensurePlan();
            if (navigator.onLine && Alpine.store('sync').user?.verified) {
                await this.run('load', this.$t('Loading recipes …'), async () => {
                    await sendUsedRecipes();
                    this.store((await api.get('/planned-recipes')).recipes);
                }).catch(() => {});
            }
            if (this.pending) {
                const key = this.pending;
                this.pending = null;
                await this.openKey(key);
            }
        },

        /** Keeps the saved recipes for offline use (as far as there is space). */
        store(recipes) {
            this.recipes = recipes;
            try {
                localStorage.setItem(CACHE_KEY, JSON.stringify(recipes));
            } catch {
                localStorage.removeItem(CACHE_KEY);
            }
        },

        // ---- plans

        get accountReady() {
            return Boolean(Alpine.store('sync').user?.verified);
        },

        get plans() {
            return plans();
        },

        get plan() {
            return currentPlan();
        },

        async ensurePlan() {
            const sync = Alpine.store('sync');
            if (!sync.user?.verified || !['synced', 'offline'].includes(sync.status) || this.plans.length) return;
            await ensurePlan(this.$t('Week plan'));
        },

        choosePlan(id) {
            this.moving = null;
            Alpine.store('menu').choose(id);
        },

        /** «Neuer Menüplan …»: the name popup of the app shell (<x-name-dialog>); the new plan is selected. */
        newPlan() {
            this.askName({
                title: this.$t('New week plan'),
                label: this.$t('Name'),
                placeholder: this.$t('e.g. Holidays'),
                submitLabel: this.$t('Create'),
                submit: (name) => createPlan(name),
            });
        },

        async renamePlan() {
            const name = prompt(this.$t('Rename week plan'), this.plan?.name ?? '')?.trim();
            if (name && this.plan) await renamePlan(this.plan.id, name.slice(0, 255));
        },

        /** Owner: deletes the plan for all members; members leave it (needs a connection). */
        async deletePlan() {
            const plan = this.plan;
            if (!plan) return;
            if (plan.is_owner === false) {
                if (!navigator.onLine) {
                    Alpine.store('notice').show(this.$t('This needs an internet connection.'));
                    return;
                }
                if (!confirm(this.$t('Leave the week plan “:name”?', { name: plan.name }))) return;
                await this.run('leave', this.$t('Removing …'), async () => {
                    await api.delete(`/meal-plans/${plan.id}/members/${encodeURIComponent(Alpine.store('sync').user.email)}`);
                    Alpine.store('menu').choose(this.plans.find((each) => each.id !== plan.id)?.id ?? null);
                });
                return;
            }
            const others = plan.members?.length || plan.households?.length;
            if (!confirm(this.$t(others ? 'Delete the week plan “:name” for all members?' : 'Delete the week plan “:name”?', { name: plan.name }))) return;
            await removePlan(plan.id);
        },

        sharePlan() {
            if (this.plan) share(this.plan.id);
        },

        /** «…» of the switcher: rename and share (owner), delete or leave; members through a household leave the household (like lists). */
        get planMenu() {
            const plan = this.plan;
            if (!plan || (plan.is_owner === false && plan.households?.length)) return [];

            return [
                ...(plan.is_owner !== false ? [
                    { label: this.$t('Rename'), icon: 'edit', run: () => this.renamePlan() },
                    { label: this.$t('Share'), icon: 'share', online: true, run: () => this.sharePlan() },
                ] : []),
                plan.is_owner === false
                    ? { label: this.$t('Leave week plan'), icon: 'leave', danger: true, online: true, run: () => this.deletePlan() }
                    : { label: this.$t('Delete week plan'), icon: 'delete', danger: true, run: () => this.deletePlan() },
            ];
        },

        /** «Geteilt mit …» below the switcher. */
        get planShared() {
            const names = [...(this.plan?.households ?? []).map((household) => household.name), ...(this.plan?.members ?? [])];

            return names.length ? this.$t('Shared with :names', { names: names.join(', ') }) : '';
        },

        // ---- entries and groups

        get planEntries() {
            return this.plan ? planEntries(this.plan.id) : [];
        },

        get groups() {
            return groupEntries(this.planEntries, { today: this.today, start: this.start });
        },

        /** Current week: the days before today folded away («Vergangene Tage (n)»), the view starts at today. */
        get weekDays() {
            return foldPastDays(this.groups.days, this.today);
        },

        /** Nothing planned in the shown week (also not on its past days): the week shows how to start. */
        get weekEmpty() {
            return this.groups.days.every((day) => this.meals.every((meal) => !this.mealEntries(day, meal).length));
        },

        /** «7.12. – 13.12.» */
        get windowLabel() {
            const days = this.groups.days;

            return `${this.shortDay(days[0].date)} – ${this.shortDay(days.at(-1).date)}`;
        },

        /** The shown week is the current one. */
        get thisWeek() {
            return this.start === weekStart(this.today);
        },

        /** Title of the week bar: the shown week relative to the current one («Diese Woche», «Nächste Woche», «In 3 Wochen»). */
        get weekTitle() {
            const { key, count } = relativeWeek(weekOffset(this.start, this.today));

            return this.$t(key, count ? { count } : {});
        },

        /** «KW 52 · 21.12. – 27.12.»; a week of another year than today's names it («KW 2/2027»). */
        get weekSubtitle() {
            const { week, year } = isoWeek(this.start);
            const number = year === isoWeek(this.today).year ? week : `${week}/${year}`;

            return `${this.$t('Week :number', { number })} · ${this.windowLabel}`;
        },

        /** ‹ › by whole weeks; 0 = back to the current week. */
        moveWindow(weeks) {
            this.start = weeks === 0 ? weekStart(this.today) : addDays(weekStart(this.start), weeks * 7);
        },

        /**
         * Shows the week `weeks` away from the shown one (‹ ›, «Heute», ← →, a swipe): the same data as before, read
         * from RxDB (offline too). While scrolled into the days the new week is shown from its start; its days slide in
         * from the side they come from (not with reduced motion).
         */
        changeWeek(weeks) {
            if (!weeks) return;
            this.moveWindow(weeks);
            this.revealWeek();
            this.slideIn(weeks);
        },

        // ---- swiping between the weeks (resources/js/week-swipe.js): touch and pen on the week (bar and days)

        /** Binds the swipe to the week section (x-init; the section is built again when the tab is shown again). */
        bindSwipe(element) {
            this.unbindSwipe?.();
            this.unbindSwipe = bindWeekSwipe(element, {
                enabled: () => this.swipeEnabled,
                onDrag: (dx) => this.dragWeek(dx, element.getBoundingClientRect().width),
                onEnd: (direction) => (direction ? this.changeWeek(direction) : this.settleWeek()),
            });
        },

        /** No swipe while a dialog, a menu or moving an entry is open (‹ › still work while moving). */
        get swipeEnabled() {
            return this.route?.view === 'recipes' && !this.moving && !this.menu && !document.querySelector('dialog[open]');
        },

        /** The days follow the finger and fade a little; with reduced motion they only fade. */
        dragWeek(dx, width) {
            clearTimeout(this.slideTimer);
            cancelAnimationFrame(this.slideFrame);
            const fade = Math.min(Math.abs(dx) / (width || 1), 1) * 0.5;
            this.slide = { x: reducedMotion() ? 0 : dx, fade, animate: false };
        },

        /** A swipe too short for another week: back into place. */
        settleWeek() {
            clearTimeout(this.slideTimer);
            cancelAnimationFrame(this.slideFrame);
            if (reducedMotion()) {
                this.slide = RESTING;
                return;
            }
            this.slide = { x: 0, fade: 0, animate: true };
            this.slideTimer = setTimeout(() => { this.slide = RESTING; }, 220);
        },

        /** The new week's days come in from the right (later weeks) or the left (earlier ones). */
        slideIn(weeks) {
            clearTimeout(this.slideTimer);
            cancelAnimationFrame(this.slideFrame);
            if (reducedMotion()) {
                this.slide = RESTING;
                return;
            }
            this.slide = { x: weeks > 0 ? 48 : -48, fade: 0.6, animate: false };
            // Two frames: the start position is painted before the transition runs.
            this.slideFrame = requestAnimationFrame(() => {
                this.slideFrame = requestAnimationFrame(() => {
                    this.slide = { x: 0, fade: 0, animate: true };
                    this.slideTimer = setTimeout(() => { this.slide = RESTING; }, 220);
                });
            });
        },

        /** Style of the days: none at rest (no transform, no stacking context). */
        get slideStyle() {
            const { x, fade, animate } = this.slide;
            if (!x && !fade && !animate) return '';

            return `transform: translate3d(${x}px, 0, 0); opacity: ${1 - fade};${animate ? ' transition: transform 180ms ease-out, opacity 180ms ease-out;' : ''}`;
        },

        /** «Heute» of the week bar: back to the current week. */
        goToToday() {
            this.changeWeek(-weekOffset(this.start, this.today));
        },

        /**
         * The week bar is stuck below the header once the sentinel above it scrolled under the header: then it shows a
         * hairline. The header's height is measured (safe area on top).
         */
        watchStuck(sentinel) {
            this.stuckObserver?.disconnect();
            if (!('IntersectionObserver' in window)) return;
            const header = Math.ceil(document.querySelector('header')?.getBoundingClientRect().height ?? 0);
            this.stuckObserver = new IntersectionObserver(([entry]) => {
                this.weekStuck = !entry.isIntersecting && entry.boundingClientRect.top < header;
            }, { rootMargin: `-${header}px 0px 0px 0px` });
            this.stuckObserver.observe(sentinel);
        },

        /** «7.12.» */
        shortDay(ymd) {
            const [year, month, day] = ymd.split('-').map(Number);

            return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString(Alpine.store('i18n').locale.replace('_', '-'), { day: 'numeric', month: 'numeric', timeZone: 'UTC' });
        },

        /** «Samstag» (title of a day card, with shortDay) */
        weekdayLong(ymd) {
            const [year, month, day] = ymd.split('-').map(Number);

            return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString(Alpine.store('i18n').locale.replace('_', '-'), { weekday: 'long', timeZone: 'UTC' });
        },

        /** Y-m-d of tomorrow («Morgen» badge of its day card). */
        get tomorrow() {
            return addDays(this.today, 1);
        },

        /** Entries of a meal of a day card, without the ones waiting for their undo. */
        mealEntries(day, meal) {
            const undo = Alpine.store('undo');

            return day.meals[meal].filter((entry) => !undo.hidden(entry.id));
        },

        mealLabel(meal) {
            return this.$t(MEAL_LABELS[meal] ?? 'Dinner');
        },

        /** «Sa 13.12.» */
        dayDate(ymd) {
            const [year, month, day] = ymd.split('-').map(Number);

            return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString(Alpine.store('i18n').locale.replace('_', '-'), { weekday: 'short', day: 'numeric', month: 'numeric', timeZone: 'UTC' });
        },

        /** «Heute · Sa 13.12.», «Morgen · So 14.12.» */
        dayLabel(ymd) {
            const prefix = ymd === this.today ? this.$t('Today') : ymd === addDays(this.today, 1) ? this.$t('Tomorrow') : null;

            return [prefix, this.dayDate(ymd)].filter(Boolean).join(' · ');
        },

        /** Short line of an entry row: persons, day (history), on a list. */
        entryMeta(entry, { withDate = false } = {}) {
            return [
                withDate && entry.date ? [this.dayDate(entry.date), entry.meal ? this.mealLabel(entry.meal) : null].filter(Boolean).join(' ') : null,
                this.personsText(entry.recipe, entry.persons),
                entry.list_added_at ? this.$t('On a list') : null,
                entry.kind === 'recipe' ? this.$recipeSource(entry.recipe?.source ?? 'custom').label : null,
            ].filter(Boolean).join(' · ');
        },

        openEntry(entry) {
            this.openDetail(entryRecipe(entry));
        },

        entryRecipeOf(entry) {
            return entryRecipe(entry);
        },

        openDetail(recipe) {
            this.detail = recipe;
            this.$nextTick(() => this.$refs.recipeDialog.showModal());
        },

        /** The entry of the shown detail (current state from the local database). */
        get detailEntry() {
            return this.detail?.entryId ? entries().find((entry) => entry.id === this.detail.entryId) ?? null : null;
        },

        /** Reloads the detail after a change of its entry. */
        refreshDetail(id) {
            const entry = entries().find((each) => each.id === id);
            if (entry && this.detail?.entryId === id) this.detail = entryRecipe(entry);
        },

        async change(entry, changes) {
            await patchEntry(entry.id, changes);
            this.refreshDetail(entry.id);
        },

        /** Day and meal from the dialog's selects («Vorgemerkt»: no day); at the end of that meal. */
        async scheduleDetail(date, meal) {
            const entry = this.detailEntry;
            if (!entry) return;
            await moveEntry(entry.id, date ? { date, meal: meal || entry.meal || 'dinner' } : { date: null });
            this.refreshDetail(entry.id);
        },

        /** Entries of the meal (or «Vorgemerkt») the dialog's entry is in, in their order (↑/↓ when there are several). */
        get detailSiblings() {
            const slot = this.detailEntry ? slotOf(this.detailEntry) : null;

            return slot ? slotEntries(this.planEntries, slot) : [];
        },

        /** ↑ (−1) / ↓ (+1) within the meal. */
        async shift(entry, delta) {
            await shiftEntry(entry.id, delta);
        },

        /** Persons of an entry; of an own recipe they are its wanted servings (also saved on the server). */
        async setPersons(entry, value) {
            // Batches in whole units, yields as multiples of the recipe (the stepper's ± 1 moves by one recipe).
            const persons = this.wantedServings(this.detail?.entryId === entry.id ? this.detail : entry.recipe, value, entry.persons);
            if (!persons) return;
            if (this.detail?.entryId === entry.id && this.servingsInfo(this.detail)) await this.saveServings(this.detail, { servings: persons });
            else await this.change(entry, { persons });
        },

        /** Back from the history into «Vorgemerkt» … (state saved, keeps the recipe). */
        async reopen(entry) {
            await this.change(entry, { ...unscheduleChanges(), list_added_at: null });
        },

        /** Removed after the undo time (the shared entry goes for all members). */
        remove(entry) {
            const done = () => Alpine.store('undo').schedule(entry.id, this.$t('Entry removed'), () => removeEntry(entry.id));
            if (this.detail?.entryId === entry.id) closeDialogThen(this.$refs.recipeDialog, done);
            else done();
        },

        /**
         * «Wieder planen»: a new saved entry of the recipe (works offline); an own saved recipe is planned
         * again on the server too when online (offers, pantry and season matched as before).
         */
        async again(recipe) {
            const entry = this.detailEntry;
            const recipeDialog = this.$refs.recipeDialog;
            const plan = await ensurePlan(this.$t('Week plan'));
            const id = uuid7();
            const fields = entry
                ? againEntry(entry, { id, persons: this.fixedWanted(entry.recipe) ?? defaultPersons(plan) })
                : { id, kind: 'recipe', title: recipe.name, persons: this.fixedWanted(recipe) ?? defaultPersons(plan), recipe: recipeSnapshot(recipe, recipe.id ?? null) };
            await insertEntry(plan.id, { ...fields, meal_plan_id: plan.id });
            closeDialogThen(recipeDialog, () => Alpine.store('notice').show(this.$t('Bookmarked in “:name”', { name: plan.name })));
            const own = recipe.id && this.recipes.find((each) => each.id === recipe.id);
            if (own && navigator.onLine) {
                try {
                    const { recipe: planned } = await api.post(`/planned-recipes/${recipe.id}/plan`, { ...currentSelection(), meal_entry: false });
                    this.updated(planned);
                } catch {
                    // The entry is there; the offers it uses stay as they were.
                }
            }
        },

        /** Replaces a saved recipe with the server's answer (the entries of it and the planner take it). */
        updated(recipe) {
            this.store(this.recipes.map((each) => (each.id === recipe.id ? recipe : each)));
            updateRecipeEntries(recipe);
            window.dispatchEvent(new CustomEvent('planned-recipe', { detail: recipe }));
        },

        // ---- adding (free text, from «Vorgemerkt» or «Verlauf», an own recipe of the recipe app)

        /** «Im Planer suchen» next to «Vorgemerkt» (users with the assistant). */
        get plannerAvailable() {
            const user = Alpine.store('sync').user;

            return Boolean(user?.assistant && user?.verified);
        },

        openPlanner() {
            openTab('#/planner');
        },

        // ---- «Vorgemerkt»: quick entry, row actions, order

        /** Quick entry of «Vorgemerkt»: the dish as free text at the end (no planner needed, works offline). */
        async bookmarkText() {
            const title = this.quickText.trim().replace(/\s+/g, ' ').slice(0, 255);
            if (!title) return;
            this.quickText = '';
            const plan = await ensurePlan(this.$t('Week plan'));
            await insertEntry(plan.id, { kind: 'text', title, persons: defaultPersons(plan), ...unscheduleChanges() });
        },

        /** Row actions of a bookmarked entry (swipe, long press, «…»): into a meal of the week, onto a list, remove. */
        entryActions(entry) {
            return [
                { label: this.$t('Plan …'), icon: 'move', run: () => this.startMove(entry) },
                { label: this.$t('Onto a list …'), icon: 'restock', run: () => this.openList(entry) },
                { label: this.$t('Remove'), icon: 'delete', danger: true, run: () => this.remove(entry) },
            ];
        },

        /** A dragged row of «Vorgemerkt» (<x-swipe-row> `row-move`, indexes of the rows). */
        async moveSaved({ from, to }) {
            const ids = this.groups.saved.map((entry) => entry.id);
            const order = shiftedOrder(ids, ids[from], to - from);
            if (order && this.plan) await orderSlot(this.plan.id, { date: null, meal: null }, order);
        },

        // ---- moving an entry into another meal («Verschieben», «Einplanen …»): tap a target, works on touch and offline

        /**
         * The meals of the week (and «Vorgemerkt» for a planned entry) become targets; the bar at the bottom cancels.
         * Planning a bookmarked dish («Einplanen …» below the week) scrolls the week into view when its start is hidden.
         */
        startMove(entry) {
            const start = () => {
                this.moving = { id: entry.id, title: entry.title, slot: slotOf(entry) };
                if (entry.state === 'saved') this.$nextTick(() => this.revealWeek({ smooth: true }));
            };
            if (this.$refs.recipeDialog?.open) closeDialogThen(this.$refs.recipeDialog, start);
            else start();
        },

        cancelMove() {
            this.moving = null;
        },

        /**
         * Scrolls the week section to the top (below the header) unless its start is in view already: after a week
         * change while scrolled into the days, and when a bookmarked dish is planned from «Vorgemerkt».
         */
        revealWeek({ smooth = false } = {}) {
            const section = document.querySelector('[data-week]');
            if (!section) return;
            const header = document.querySelector('header')?.getBoundingClientRect().bottom ?? 0;
            // The floating tab bar covers the bottom of the window.
            const bar = document.querySelector('[data-tab-bar]');
            const bottom = bar && bar.getClientRects().length ? bar.getBoundingClientRect().top : window.innerHeight;
            const { top } = section.getBoundingClientRect();
            if (top >= header - 1 && top <= bottom - 160) return;
            const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
            section.scrollIntoView({ block: 'start', behavior: smooth && !reduce ? 'smooth' : 'auto' });
        },

        /** A meal of a day (`date` null: «Vorgemerkt») is a target of the move unless the entry is there already. */
        isMoveTarget(date = null, meal = null) {
            return Boolean(this.moving) && !sameSlot(this.moving.slot, date ? { date, meal } : { date: null, meal: null });
        },

        /** Moves the entry to the end of the meal (or «Vorgemerkt»); undoable. */
        async moveHere(date = null, meal = null) {
            const moving = this.moving;
            if (!moving) return;
            this.moving = null;
            const before = await moveEntry(moving.id, date ? { date, meal } : { date: null });
            if (!before.length) return;
            const slot = date ? `${this.dayDate(date)} · ${this.mealLabel(meal)}` : this.$t('Bookmarked');
            Alpine.store('undo').schedule([], this.$t('“:name” moved to :slot', { name: moving.title, slot }), async () => {}, () => restoreEntries(before));
        },

        openAdd(date = null, meal = null) {
            this.adding = { date, meal: meal ?? (date ? 'dinner' : null), text: '', persons: defaultPersons(this.plan), own: { query: null, results: [], searching: false, error: null } };
            this.$nextTick(() => {
                this.$refs.addDialog.showModal();
                this.lockAddHeight();
                this.$refs.addText?.focus();
            });
        },

        /**
         * Typing filters the lists below the field: the dialog keeps the height it opened with (the footer stays at
         * the bottom), so the centered dialog and its field do not jump while rows disappear.
         */
        lockAddHeight() {
            const body = this.$refs.addBody;
            if (body) body.style.minHeight = `${body.offsetHeight}px`;
        },

        /**
         * Entries offered for a slot: saved ones (moved there) and the history (copied, newest first, each title once),
         * filtered live by «Gericht oder Text» (meal-plan-search.js; rows `{ entry, parts }` with the matches marked).
         */
        get addCandidates() {
            return addCandidates({ saved: this.adding?.date ? this.groups.saved : [], history: this.groups.history }, this.adding?.text ?? '');
        },

        /** Screen readers hear how many rows a search leaves (the empty state has its own status). */
        get addSearchStatus() {
            const { searching, matches } = this.addCandidates;

            return searching && !this.addEmpty ? this.$t('Matches: :count', { count: matches + this.ownRows.length }) : '';
        },

        slotFields() {
            const { date, meal } = this.adding;

            return date ? scheduleChanges(date, meal) : unscheduleChanges();
        },

        async addText() {
            const title = this.adding.text.trim();
            if (!title) return;
            // Taken before awaiting: the element the handler runs on may be gone afterwards.
            const dialog = this.$refs.addDialog;
            const plan = await ensurePlan(this.$t('Week plan'));
            await insertEntry(plan.id, { kind: 'text', title: title.slice(0, 255), persons: normalizePersons(this.adding.persons), ...this.slotFields() });
            dialog.close();
        },

        /** A saved entry moves into the slot (at its end), an entry of the history is copied. */
        async addFrom(entry) {
            // The row (and its x-if) is gone once the entry moved: the dialog is taken before.
            const dialog = this.$refs.addDialog;
            if (entry.state === 'saved') {
                const { date, meal } = this.adding;
                if (!entry.persons) await patchEntry(entry.id, { persons: normalizePersons(this.adding.persons) });
                await moveEntry(entry.id, date ? { date, meal } : { date: null });
            } else {
                const plan = await ensurePlan(this.$t('Week plan'));
                await insertEntry(plan.id, { ...againEntry(entry, { id: uuid7(), persons: normalizePersons(this.adding.persons) }), ...this.slotFields() });
            }
            dialog.close();
        },

        get recipeApp() {
            return Alpine.store('sync').user?.recipes ?? null;
        },

        /**
         * «Gericht oder Text» also searches the own recipes of the recipe app by name (POST /planner/recipe-search,
         * no AI; online, connected, min. 2 characters, 400 ms after the last keystroke, an older request aborted).
         * Called by the dialog's x-effect whenever the text, the connection or the recipe app changes.
         */
        searchOwn(text, enabled) {
            ownSearch ??= recipeSearcher({
                request: async (query, signal) => (await api.post('/planner/recipe-search', { query }, { signal }))?.recipes ?? [],
                message: (error) => (error instanceof HttpError ? (error.body?.message ?? error.message) : this.$t('This needs an internet connection.')),
                onChange: (state) => {
                    if (this.adding) this.adding.own = state;
                },
            });
            ownSearch.run(text, enabled);
        },

        cancelOwnSearch() {
            ownSearch?.cancel();
        },

        /** Rows of «Rezept aus …» for the current text (matches marked like the local rows). */
        get ownRows() {
            const own = this.adding?.own;

            return own?.query ? recipeRows(own.results, own.query) : [];
        },

        /** Offline with a search the recipe app would get: «Rezept aus …» says it needs a connection. */
        get ownOffline() {
            return Boolean(this.recipeApp?.connected) && !Alpine.store('sync').online && recipeSearchQuery(this.adding?.text) !== null;
        },

        /** The local rows found nothing and the recipe app neither (or is not asked): «Nichts gefunden …». */
        get addEmpty() {
            const own = this.adding?.own;

            return this.addCandidates.empty && !own?.searching && !this.ownRows.length;
        },

        async addOwn(recipe) {
            const dialog = this.$refs.addDialog;
            const plan = await ensurePlan(this.$t('Week plan'));
            await insertEntry(plan.id, {
                kind: 'recipe', title: recipe.name, persons: this.fixedWanted(recipe) ?? normalizePersons(this.adding.persons),
                recipe: recipeSnapshot({ ...recipe, suggestion_key: recipe.key ?? `recipe-${recipe.recipe_id}` }, null), ...this.slotFields(),
            });
            dialog.close();
        },

        // ---- onto a shopping list (deterministic, no AI: the snapshot's ingredients scaled to the persons)

        openList(entry) {
            const items = entry.kind === 'recipe' ? entryIngredients(entry) : [];
            const stored = localStorage.getItem(LIST_KEY);
            const target = lists().some((list) => list.id === stored) ? stored : (lists()[0]?.id ?? '');
            this.listing = {
                entryId: entry.id,
                title: entry.title,
                // Without saved ingredients (own recipes, free texts) the title becomes the item.
                items: (items.length ? items : [{ name: entry.title, amount: null, unit: null }]).map((item) => ({ ...item, selected: true })),
                withIngredients: items.length > 0,
                target,
                listName: this.$t('Shopping list'),
                mergeCount: null,
            };
            const show = () => this.$nextTick(() => this.$refs.listDialog.showModal());
            if (this.$refs.recipeDialog.open) closeDialogThen(this.$refs.recipeDialog, show);
            else show();
        },

        listItemText(item) {
            return [item.amount != null ? formatAmount(item.amount, Alpine.store('i18n').locale) : null, item.unit, item.name].filter(Boolean).join(' ');
        },

        get shoppingLists() {
            return lists();
        },

        async addToList(merge = null) {
            const listing = this.listing;
            const dialog = this.$refs.listDialog;
            const entry = entries().find((each) => each.id === listing?.entryId);
            if (!entry || !addItems) return;
            const recipe = { name: entry.title, url: entry.recipe?.url ?? null, key: linkKey(entry) };
            const items = listing.items.filter((item) => item.selected).map(({ name, amount, unit }) => ({ name, amount, unit, note: null, stores: [], recipes: [recipe] }));
            if (!items.length) return;
            if (merge === null && listing.target) {
                const count = merges(listing.target, items);
                if (count) {
                    listing.mergeCount = count;
                    return;
                }
            }
            const listId = await addItems(listing.target, listing.listName.trim() || this.$t('Shopping list'), items, Boolean(merge));
            localStorage.setItem(LIST_KEY, listId);
            await patchEntry(entry.id, listAddedChanges(entry, Date.now(), this.today));
            dialog.close();
            Alpine.store('notice').show(this.$t(':count added to the list', { count: items.length }));
        },

        // ---- recipe dialog

        /**
         * Recipe of an item link: an entry of the week plans (also another member's recipe, offline), the
         * user's saved recipe, one of another member of a shared list (read only), otherwise the name and
         * link the items have (removed, or not available).
         */
        async openKey(key) {
            const entry = entryOfKey(entries(), key);
            if (entry) {
                this.openEntry(entry);
                return;
            }
            let recipe = this.recipes.find((each) => each.id === key);
            if (!recipe && navigator.onLine) {
                try {
                    recipe = (await api.get(`/planned-recipes/${encodeURIComponent(key)}`)).recipe;
                } catch {
                    // Removed or not shared: shown from the items below.
                }
            }
            recipe ??= unavailableRecipe(Alpine.store('data').items, key);
            if (recipe) this.openDetail(recipe);
            else Alpine.store('notice').show(this.$t('This recipe is not saved anymore.'));
        },

        /** Items on the device linked to the recipe (by the entry's link key), with their list (open ones first). */
        linked(recipe) {
            const undo = Alpine.store('undo');
            const items = Alpine.store('data').items.filter((item) => !undo.hidden(item.id));
            const shown = Alpine.store('data').lists.filter((list) => !undo.hidden(list.id));
            const keys = [recipe?.id, recipe?.entryId].filter(Boolean);

            return keys.flatMap((key) => linkedItems(items, shown, key)).filter((entry, index, all) => all.findIndex((each) => each.item.id === entry.item.id) === index);
        },

        progress(recipe) {
            return recipeProgress(this.linked(recipe));
        },

        /** A list of a linked item; the dialog's history entry has to be gone before navigating. */
        openLinkedList(listId) {
            closeDialogThen(this.$refs.recipeDialog, () => openTab(`#/list/${listId}`));
        },

        /** Own saved recipe (the user's planned_recipes): details can be created, ideas imported. */
        ownRecipe(recipe) {
            return Boolean(recipe?.id && this.recipes.some((each) => each.id === recipe.id));
        },

        /** Servings check of an entry: persons and the confirmed base on the device; an own saved recipe on the server too. */
        async saveServings(recipe, changes) {
            const entry = this.detailEntry;
            if (!entry || recipe.entryId !== entry.id) {
                await servingsBase.saveServings.call(this, recipe, changes);
                return;
            }
            await this.change(entry, entryServingsChanges(entry, changes));
            if (this.ownRecipe(recipe) && navigator.onLine) {
                const info = this.servingsInfo(recipe);
                api.put(`/planned-recipes/${recipe.id}/servings`, {
                    servings: changes.servings ?? recipe.servings ?? 1, base_servings: changes.base_servings ?? info?.base ?? null, servings_checked: changes.servings_checked ?? info?.checked ?? false,
                }).then(({ recipe: saved }) => this.store(this.recipes.map((each) => (each.id === saved.id ? saved : each)))).catch(() => {});
            }
        },

        /** Whether the dialog offers to create the ingredients and preparation of a typed dish (AI). */
        needsDetails(recipe) {
            return Boolean(Alpine.store('sync').user?.assistant) && this.ownRecipe(recipe) && needsDishDetails(recipe);
        },

        /** Like the planner: the AI creates the ingredients and preparation of a typed dish once (saved). */
        async createDetails(recipe) {
            await this.run(`details:${recipe.id}`, this.$t('Creating ingredients and preparation …'), async () => {
                const { recipe: saved } = await api.post(`/planner/dishes/${recipe.id}`);
                this.updated(saved);
                if (this.detail?.id === saved.id) this.detail = { ...this.detail, ingredients: saved.ingredients, instructions: saved.instructions };
            });
        },

        // Like the planner: hands the AI idea to the recipe app as a draft and opens its import.
        async importIdea(recipe) {
            const tab = navigator.onLine ? window.open('', '_blank') : null;
            let url = null;
            await this.run(`idea:${recipe.id}`, this.$t('Handing over …'), async () => {
                ({ url } = await api.post('/planner/recipes', {
                    key: recipe.key,
                    name: recipe.name,
                    servings: recipe.servings || 4,
                    category: recipe.category ?? null,
                    complexity: recipe.complexity ?? null,
                    instructions: recipe.instructions,
                    ingredients: recipe.ingredients,
                }));
                this.detail = { ...this.detail, draft_url: url };
            });
            if (tab && url) {
                tab.location.href = url;
            } else {
                tab?.close();
            }
        },

        draftUrl(recipe) {
            return recipe.draft_url ?? this.recipes.find((each) => each.id === recipe.id)?.draft_url ?? null;
        },

        amount(item) {
            return amountText(item);
        },

        /** Day options of the dialog: the window of the shown week, plus the entry's own day. */
        dayOptions(entry) {
            const days = this.groups.days.map((day) => day.date);
            if (entry?.date && !days.includes(entry.date)) days.unshift(entry.date);

            return days;
        },

        shortDate(value) {
            return shortDate(value, Alpine.store('i18n').locale);
        },

        date(value) {
            return value ? new Date(value).toLocaleDateString(Alpine.store('i18n').locale.replace('_', '-')) : '';
        },
    };
}
