import Alpine from 'alpinejs';
import { createApi, HttpError } from './api.js';
import { prepareForAi } from './image.js';
import { offerReader } from './offers.js';
import { closeDialogThen } from './layers.js';
import { offerMatches, shortDate, uuid7 } from './helpers.js';
import {
    allowedStep, builtRecipe, favouriteShops, favouritesFirst, linkImportedSuggestions, migrateState, needsDishDetails, newSuggestions, plannerSelection, queueUsed, recipePayload, rejectSuggestion, remoteIsNewer,
    selectedOfferIds, STEPS, stepAllowed, stepTrail, suggestionRequest, SYNCED_KEYS, syncedState, unbuiltRecipes, withoutPlanned,
} from './planner-state.js';
import { entryServingsChanges, plannedOfPlan } from './meal-plan.js';
import {
    currentPlan, entries as planEntries, linkSavedRecipes, markEntriesOnList, patchEntry, removeRecipeEntry, saveRecipeEntry, updateRecipeEntries,
} from './meal-plan-store.js';
import { mergePantry, pantryEntries } from './pantry.js';
import { currentPantryItems, requestPantrySave } from './pantry-area.js';
import { listRecipes } from './recipe-links.js';
import { requests } from './requests.js';
import { servingsCheck } from './servings-check.js';
import { defaultWanted, servingsInfo } from './servings.js';

// Week planner (#/planner/<step>): offers (screenshots, PDFs, text) and pantry photos are read
// by the AI on the server, recipes come from the connected recipe app and/or the AI; planning a
// suggestion saves it (planned_recipes) and bookmarks it in the active recipe week plan (a `saved`
// entry, meal-plan-store.js); the shopping list is built from the plan's recipes not on a list yet.
// Four steps (planner-state.js STEPS), each its own history entry.
// The state is kept in localStorage, so a reload (Android may kill the browser while the camera
// is open) does not lose the progress, and on the server (PlannerStateController) to continue
// on another device: last write wins by the time of the change.

const STORAGE_KEY = 'shoppinglist.planner';
// { updated_at: ms of the last change, pending: not sent to the server yet }
const SYNC_KEY = 'shoppinglist.planner-sync';
// Last step opened (device only), #/planner opens it.
const STEP_KEY = 'shoppinglist.planner-step';
const OWNER_KEY = 'shoppinglist.owner';
// The user's saved recipes as last loaded (GET /planned-recipes): details of the planned entries.
const PLANNED_KEY = 'shoppinglist.planned';
// Recipes whose items were added to a list, "used" not sent yet ([{ ids, added_at }], device only).
const USED_KEY = 'shoppinglist.planned-used';
// Shops the user took offers from (tags, most recent first, device only): listed first in step 1,
// "Select all of my shops" ticks their offers.
const SHOPS_KEY = 'shoppinglist.planner-shops';
// Short intro above the steps, dismissed once per device.
const INTRO_KEY = 'shoppinglist.planner-intro';
const PUSH_DELAY = 1000;
const api = createApi();

/** Logout or another account: the planner state of this device is removed with the local data. */
export function clearPlannerState() {
    [STORAGE_KEY, SYNC_KEY, STEP_KEY, PLANNED_KEY, USED_KEY, SHOPS_KEY].forEach((key) => localStorage.removeItem(key));
}

let sendingUsed = null;

/**
 * Marks the recipes of added items as on a list (POST /planned-recipes/used). Queued first, so
 * offline or after a failure it is sent again: when the planner or the Recipes tab is opened,
 * on foreground and when online again. The changed recipes go out as `planned-recipe` events.
 */
export function sendUsedRecipes() {
    sendingUsed ??= (async () => {
        while (navigator.onLine) {
            const [entry] = readJson(USED_KEY, []);
            if (!entry) break;
            try {
                const { recipes } = await api.post('/planned-recipes/used', entry);
                recipes.forEach((recipe) => window.dispatchEvent(new CustomEvent('planned-recipe', { detail: recipe })));
            } catch (error) {
                // Invalid (e.g. a recipe without saved id): retrying does not help. Otherwise later.
                if (!(error instanceof HttpError && error.status === 422)) break;
            }
            const rest = readJson(USED_KEY, []).filter((each) => JSON.stringify(each) !== JSON.stringify(entry));
            if (rest.length) localStorage.setItem(USED_KEY, JSON.stringify(rest));
            else localStorage.removeItem(USED_KEY);
        }
    })().finally(() => {
        // Asynchronous also when there was nothing to send (a `finally` block would run before the assignment).
        sendingUsed = null;
    });

    return sendingUsed;
}

function readJson(key, fallback) {
    try {
        return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback;
    } catch {
        return fallback;
    }
}

/** Selected offers and pantry items of the planner (a recipe planned again is matched with them). */
export function currentSelection() {
    return plannerSelection(readJson(STORAGE_KEY, {}));
}

function readSyncMeta(stored) {
    const meta = JSON.parse(localStorage.getItem(SYNC_KEY) ?? 'null');
    if (meta) return meta;
    // State of a version without server sync: sent once, unless the server has one already.
    const started = Boolean(stored.offerIds?.length || stored.pantry?.length || stored.suggestions?.length);

    return { updated_at: started ? 1 : 0, pending: started };
}
function initialState() {
    return {
        // Selected offers of the pool (ids); offers not in it are not selected.
        offerIds: [],
        pantry: [],
        servings: 4,
        count: 5,
        ideas: true,
        wishes: '',
        suggestions: [],
        // Suggestions rejected in this run ({ key, name, recipe_id }): never suggested again until
        // "Start over" or "Remove found recipes".
        rejected: [],
        warning: null,
        items: [],
        // Recipes the items were built from, { name, url, key } (key: saved recipe).
        builtRecipes: [],
        target: '',
        listName: '',
    };
}

/**
 * Offers grouped by shop tag, in order of the tag; offers without shop last.
 *
 * @returns {{ store: string, offers: object[] }[]}
 */
function groupByStore(offers) {
    const groups = new Map();
    for (const offer of offers) {
        const store = offer.store ?? '';
        if (!groups.has(store)) groups.set(store, []);
        groups.get(store).push(offer);
    }

    return [...groups.entries()]
        .sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)))
        .map(([store, list]) => ({ store, offers: list }));
}

/**
 * @param {object} options
 * @param {(target: string, name: string, items: object[], merge: boolean) => Promise<string>} options.addItems adds the items, returns the list id
 * @param {(target: string, items: object[]) => number} options.merges number of items that could be merged into open ones
 * @param {() => object[]} options.lists lists to add to
 * @param {(hash: string) => void} options.open opens a page next to the lists (shoppinglist.openFromLists)
 * @param {(hash: string, options: object) => void} options.navigate shoppinglist.navigate (history aware)
 * @param {(item: object) => string} options.amountText formatted amount and unit of an item
 * @param {() => object[]} options.pantryItems open items of all places of the Vorrat (step "At home")
 * @param {(entries: object[]) => void} options.savePantry saves entries into a place (the Vorrat area picks it)
 */
export function planner({ addItems, merges, lists, open, navigate, amountText = () => '', pantryItems = currentPantryItems, savePantry = requestPantrySave }) {
    const servingsBase = servingsCheck();
    const stored = migrateState(readJson(STORAGE_KEY, {}));
    // Synced state as last sent or received (JSON), to notice real changes.
    let syncedJson = null;
    let pushTimer = null;
    let pushing = false;
    let pulling = false;

    return {
        ...initialState(),
        ...stored,
        // Current step (route #/planner/<step>), null outside the planner.
        step: null,
        steps: STEPS,
        syncMeta: readSyncMeta(stored),
        offerText: '',
        newPantryItem: '',
        // Offers of the pool (GET /offers), null until loaded.
        savedOffers: null,
        // Search in step 1 (device only, not synced): filters the offers by name and brand.
        offerSearch: '',
        // Favourite shops (device only, SHOPS_KEY).
        favouriteShops: readJson(SHOPS_KEY, []),
        // Intro above the steps until dismissed (device only).
        intro: localStorage.getItem(INTRO_KEY) === null,
        // The user's saved recipes (GET /planned-recipes, cached): details merged into the planned ones.
        savedRecipes: readJson(PLANNED_KEY, []),
        // Ingredients already open on the target list, asked before adding (null: not asked).
        mergeCount: null,
        // Suggestion shown in the recipe dialog (all details and actions).
        detail: null,
        // Adding an own recipe in step 3 (device only, not synced): the typed name, the recipes
        // of the recipe app found for it (POST /planner/recipe-search) and the query they belong to.
        ownQuery: '',
        ownResults: [],
        ownSearched: '',
        ownBusy: false,
        ownError: null,
        ownTimer: null,
        ...requests(),
        ...offerReader(),
        ...servingsCheck(),

        /**
         * Servings check of a planned recipe: the user's own saved recipe on the server (PUT, servings-check.js),
         * an entry of another member's recipe on the device (persons and the confirmed base of the entry).
         */
        async saveServings(recipe, changes) {
            const entry = recipe.entryId && planEntries().find((each) => each.id === recipe.entryId);
            if (entry && !(recipe.id && this.savedRecipes.some((each) => each.id === recipe.id))) {
                await patchEntry(entry.id, entryServingsChanges(entry, changes));
                if (this.detail?.entryId === entry.id) this.detail = { ...this.detail, ...changes };
                return;
            }
            await servingsBase.saveServings.call(this, recipe, changes);
        },

        init() {
            syncedJson = JSON.stringify(syncedState(this));
            const save = () => {
                const state = Object.fromEntries(Object.keys(initialState()).map((key) => [key, this[key]]));
                localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
                this.stateChanged();
            };
            Object.keys(initialState()).forEach((key) => this.$watch(key, save));
            this.$watch('target', () => { this.mergeCount = null; });
            // A recipe of the Recipes tab planned again or taken out of the plan.
            window.addEventListener('planned-recipe', (event) => this.updatePlanned(event.detail));

            // Opened (not when changing the step): saved offers and the state of the server are loaded.
            const opened = ({ force = false } = {}) => {
                if (!location.hash.startsWith('#/planner')) {
                    this.step = null;
                    return;
                }
                const wasOpen = this.step !== null;
                if (!this.routeStep() || (wasOpen && !force)) return;
                // Before the offers: their request sets `busy`, which holds the pull back.
                this.pullState();
                if (Alpine.store('sync').user?.verified && navigator.onLine) this.loadPlanned();
                if (Alpine.store('sync').user?.verified && navigator.onLine && !this.busy) this.loadSavedOffers();
            };
            window.addEventListener('hashchange', () => opened());
            opened();
            // The account is known and the sync started (the device belongs to it): load once.
            // A microtask, so only the store is tracked by the effect.
            let ready = false;
            Alpine.effect(() => {
                const now = Boolean(Alpine.store('sync').user) && !['starting', 'unverified', 'expired', 'local'].includes(Alpine.store('sync').status);
                queueMicrotask(() => {
                    if (now && !ready) opened({ force: true });
                    ready = now;
                });
            });
            // Back in the app or online again: changes of other devices, own changes not sent yet.
            const resume = () => {
                if (document.visibilityState !== 'visible') {
                    this.pushState();
                    return;
                }
                if (this.step) this.pullState();
                else this.pushState();
                if (localStorage.getItem(USED_KEY)) sendUsedRecipes();
                // Back from the recipe app (an idea imported there becomes the own recipe).
                if (this.step && navigator.onLine && Alpine.store('sync').user?.verified) this.loadPlanned();
            };
            document.addEventListener('visibilitychange', resume);
            window.addEventListener('online', resume);
        },

        // ---- steps (#/planner/<step>, the back gesture goes back one step)

        /**
         * Takes the step of the route; #/planner, unknown steps and steps that cannot be
         * opened yet are replaced by the last step that can (#/planner: the last used one).
         *
         * @returns {boolean} whether the route was a valid step
         */
        routeStep() {
            const requested = location.hash.split('/')[2] ?? null;
            const step = allowedStep(requested ?? localStorage.getItem(STEP_KEY) ?? STEPS[0], this.gate);
            if (step !== requested) {
                navigate(`#/planner/${step}`, { replace: true });
                return false;
            }
            this.step = step;
            localStorage.setItem(STEP_KEY, step);

            return true;
        },

        canOpen(step) {
            return stepAllowed(step, this.gate);
        },

        /** What the steps depend on (planner-state.js stepAllowed). */
        get gate() {
            return { offerIds: this.selectedIds, pantry: this.pantry, planned: this.planned, items: this.items };
        },

        get stepIndex() {
            return STEPS.indexOf(this.step);
        },

        get nextStep() {
            return STEPS[this.stepIndex + 1] ?? null;
        },

        /** Why "Next" is disabled (shown next to it). */
        get nextBlocked() {
            if (!this.nextStep || this.canOpen(this.nextStep)) return null;

            return this.$t('Plan at least one recipe.');
        },

        /** Earlier steps go back in the history, later ones push the skipped steps first. */
        goStep(step) {
            if (!step || step === this.step || !this.canOpen(step)) return;
            const target = `#/planner/${step}`;
            if (STEPS.indexOf(step) < this.stepIndex) {
                navigate(target, { replace: true });
            } else {
                navigate(target, { trail: stepTrail(this.step, step).map((each) => `#/planner/${each}`) });
            }
        },

        dismissIntro() {
            this.intro = false;
            localStorage.setItem(INTRO_KEY, '1');
        },

        startOver() {
            // Planned recipes stay planned (they are saved, step 3 and 4 show them).
            if (!confirm(this.$t(this.planned.length ? 'Start over? The planned recipes stay planned.' : 'Start over?'))) return;
            this.reset();
            this.goStep(STEPS[0]);
        },

        // ---- state on the server (PUT/GET /planner/state)

        /** Synced only for the account this device belongs to (not before a switch is detected). */
        canSync() {
            const user = Alpine.store('sync').user;

            return Boolean(user?.verified && user.assistant && navigator.onLine && localStorage.getItem(OWNER_KEY) === user.email);
        },

        setSyncMeta(meta) {
            this.syncMeta = meta;
            localStorage.setItem(SYNC_KEY, JSON.stringify(meta));
        },

        /** A synced part changed: remember the time and send it a moment later. */
        stateChanged() {
            const json = JSON.stringify(syncedState(this));
            if (json === syncedJson) return;
            syncedJson = json;
            this.setSyncMeta({ updated_at: Math.max(Date.now(), this.syncMeta.updated_at + 1), pending: true });
            clearTimeout(pushTimer);
            pushTimer = setTimeout(() => this.pushState(), PUSH_DELAY);
        },

        /** Sends the state not sent yet; offline it stays pending until the next foreground or reconnect. */
        async pushState() {
            clearTimeout(pushTimer);
            if (!this.syncMeta.pending || !this.canSync()) return;
            if (pushing) {
                pushTimer = setTimeout(() => this.pushState(), PUSH_DELAY);
                return;
            }
            pushing = true;
            const sentAt = this.syncMeta.updated_at;
            try {
                const remote = await api.put('/planner/state', { state: JSON.parse(syncedJson), updated_at: sentAt });
                // Changed again meanwhile: that change is sent next.
                if (this.syncMeta.updated_at !== sentAt) return;
                if (remote.accepted) this.setSyncMeta({ updated_at: remote.updated_at, pending: false });
                else this.applyRemote(remote);
            } catch (error) {
                // Rejected (too large): retrying does not help.
                if (error instanceof HttpError && error.status === 422) this.setSyncMeta({ ...this.syncMeta, pending: false });
            } finally {
                pushing = false;
            }
            if (this.syncMeta.pending && this.syncMeta.updated_at !== sentAt) pushTimer = setTimeout(() => this.pushState(), PUSH_DELAY);
        },

        /** Takes the server's state if it is newer, then sends own changes not sent yet. */
        async pullState() {
            if (!this.canSync() || pulling || this.busy) return;
            pulling = true;
            try {
                const remote = await api.get('/planner/state');
                if (remoteIsNewer(this.syncMeta, remote)) this.applyRemote(remote);
            } catch {
                // Offline or server error: the local state stays, retried later.
            } finally {
                pulling = false;
            }
            await this.pushState();
        },

        applyRemote(remote) {
            const defaults = initialState();
            const values = remote.state && !Array.isArray(remote.state) ? remote.state : {};
            const migrated = migrateState(values);
            const state = Object.fromEntries(SYNCED_KEYS.map((key) => [key, migrated[key] ?? defaults[key]]));
            syncedJson = JSON.stringify(syncedState(state));
            Object.assign(this, state);
            this.mergeCount = null;
            this.setSyncMeta({ updated_at: remote.updated_at, pending: false });
            // The current step may not be possible anymore (e.g. the offers were removed there).
            if (this.step && !this.canOpen(this.step)) this.goStep(allowedStep(this.step, this.gate));
        },

        get recipes() {
            return Alpine.store('sync').user?.recipes ?? null;
        },

        /**
         * Planned recipes: the recipe entries of the active week plan not on a list yet (shared with the
         * plan's members, offline), the list is built from them.
         */
        get planned() {
            return plannedOfPlan(planEntries(), currentPlan()?.id ?? null, this.savedRecipes);
        },

        /** Selected offer ids still in the pool (expired or removed ones drop out). */
        get selectedIds() {
            return selectedOfferIds(this.offerIds, this.savedOffers);
        },

        get selectedOffers() {
            const ids = new Set(this.selectedIds);

            return (this.savedOffers ?? []).filter((offer) => ids.has(offer.id));
        },

        get selectedPantry() {
            return this.pantry.filter((item) => item.selected);
        },

        get selectedItems() {
            return this.items.filter((item) => item.selected);
        },

        reset() {
            Object.assign(this, initialState());
            this.error = null;
            this.errorKey = null;
        },


        // ---- 1. offers: all offers of the pool by shop, ticked ones are used

        /** Offers read in the planner: into the pool and selected. */
        addOffers(offers) {
            const known = new Set((this.savedOffers ?? []).map((offer) => offer.id));
            this.savedOffers = [...(this.savedOffers ?? []), ...offers.filter((offer) => !known.has(offer.id))];
            this.selectOffers(offers, true);
        },

        isSelected(offer) {
            return this.offerIds.includes(offer.id);
        },

        /** (De)selects offers; ids no longer in the pool are dropped with it. */
        selectOffers(offers, selected) {
            const ids = new Set(this.selectedIds);
            offers.forEach((offer) => (selected ? ids.add(offer.id) : ids.delete(offer.id)));
            this.offerIds = [...ids];
        },

        get searchingOffers() {
            return this.offerSearch.trim() !== '';
        },

        /**
         * Offers of the pool by shop (no shop last); while searching only the matching ones, so
         * "All"/"None" of a shop apply to the shown offers.
         */
        get offerGroups() {
            return favouritesFirst(groupByStore((this.savedOffers ?? []).filter((offer) => offerMatches(offer, this.offerSearch))), this.favouriteShops);
        },

        /** Favourite shops that have offers in the pool (step 1 shortcut). */
        get favouriteGroups() {
            const groups = groupByStore(this.savedOffers ?? []);

            return this.favouriteShops.map((tag) => groups.find((group) => group.store === tag)).filter(Boolean);
        },

        /** Ticks all offers of the favourite shops. */
        selectFavourites() {
            this.selectOffers(this.favouriteGroups.flatMap((group) => group.offers), true);
        },

        /** The shops of the selected offers become favourites (when they are used). */
        rememberShops() {
            this.favouriteShops = favouriteShops(this.favouriteShops, this.selectedOffers);
            localStorage.setItem(SHOPS_KEY, JSON.stringify(this.favouriteShops));
        },

        selectedIn(group) {
            return group.offers.filter((offer) => this.isSelected(offer)).length;
        },

        /** Offers of the pool (#/offers): own and shared, not expired. */
        async loadSavedOffers() {
            await this.run('saved', this.$t('Loading offers …'), async () => {
                this.savedOffers = (await api.get('/offers')).offers;
            });
        },

        clearPantry() {
            if (!confirm(this.$t('Remove everything you have at home from the planner?'))) return;
            this.pantry = [];
        },

        /** "until 4.11." for a group: the latest end date of its offers. */
        groupValidity(offers) {
            const last = offers.map((offer) => offer.valid_until).filter(Boolean).sort().at(-1);

            return last ? this.$t('until :date', { date: this.shortDate(last) }) : null;
        },

        shortDate(value) {
            return shortDate(value, Alpine.store('i18n').locale);
        },


        // ---- 2. pantry

        async readPantry(event) {
            const files = [...event.target.files].slice(0, 6);
            event.target.value = '';
            if (!files.length) return;
            await this.run('pantry', this.$t('Looking at the photos …'), async () => {
                const form = new FormData();
                for (const file of files) form.append('photos[]', await prepareForAi(file), file.name);
                const { items } = await api.post('/planner/pantry', form);
                this.addPantry(items);
            });
        },

        addPantry(items) {
            this.pantry = mergePantry(this.pantry, items);
        },

        /** The Vorrat has open items (RxDB, shared places too). */
        get pantryAvailable() {
            return pantryItems().length > 0;
        },

        /** "Take from pantry": the open (not used up) items of all places of the Vorrat, selected. */
        loadFromPantry() {
            const before = this.pantry.length;
            this.addPantry(pantryEntries(pantryItems(), amountText));
            Alpine.store('notice').show(this.$t(':count taken from the pantry', { count: this.pantry.length - before }));
        },

        /**
         * "Save to pantry": the selected entries into a place (the last used one, the only one, or the
         * Vorrat area asks); names open there are skipped.
         */
        saveToPantry() {
            savePantry(this.selectedPantry.map(({ name, amount }) => ({ name, amount })));
        },

        addPantryItem() {
            const name = this.newPantryItem.trim();
            if (name) this.addPantry([{ name, amount: null }]);
            this.newPantryItem = '';
        },

        // ---- 3. recipes

        offerPayload() {
            return this.selectedOffers.map(({ selected, ...offer }) => offer);
        },

        pantryPayload() {
            return this.selectedPantry.map(({ name, amount }) => ({ name, amount }));
        },

        /**
         * Searches further recipes: they are added to the shown ones; planned, shown and rejected
         * recipes are left out ("Remove found recipes" starts afresh).
         */
        async suggest() {
            this.rememberShops();
            await this.run('suggest', this.$t('Looking for recipes …'), async () => {
                const shown = this.suggestions.length > 0;
                const result = await api.post('/planner/suggestions', {
                    offers: this.offerPayload(),
                    pantry: this.pantryPayload(),
                    servings: Number(this.servings) || 4,
                    count: Number(this.count) || 5,
                    ideas: this.ideas,
                    wishes: this.wishes.trim() || null,
                    ...suggestionRequest(this),
                });
                // Not saved until planned (or imported into the recipe app).
                // Own recipes of a batch (Blech, Form …) start with one batch, not the planner's servings.
                const added = newSuggestions(result.suggestions, this).map((suggestion) => ({
                    ...suggestion, servings: defaultWanted(servingsInfo(suggestion), this.servings), savedUrl: null,
                }));
                this.suggestions = [...this.suggestions, ...added];
                this.warning = shown && !added.length ? this.$t('No further recipes found.') : result.warning;
            });
        },

        /** Rejects a suggestion: it disappears and is not suggested again in this planner run. */
        reject(suggestion) {
            const done = () => Object.assign(this, rejectSuggestion(this.suggestions, this.rejected, suggestion));
            if (this.detail?.key === suggestion.key) closeDialogThen(this.$refs.recipeDialog, done);
            else done();
        },

        /** Whether the recipe is a shown suggestion (it can be rejected). */
        isSuggestion(recipe) {
            return !recipe.planned && this.suggestions.some((each) => each.key === recipe.key);
        },

        /** Removes the found and the rejected recipes, the next search starts afresh; planned ones stay. */
        clearFound() {
            if (!confirm(this.$t('Remove the found recipes? Planned recipes stay planned.'))) return;
            this.suggestions = [];
            this.rejected = [];
            this.warning = null;
        },

        // ---- own recipes (step 3): a recipe of the recipe app found by name, or a typed dish

        /** Searches the recipe app while typing (debounced); without a connection only the typed dish is offered. */
        searchOwn() {
            clearTimeout(this.ownTimer);
            const query = this.ownQuery.trim();
            if (query.length < 2 || !this.recipes?.connected) {
                this.ownResults = [];
                this.ownSearched = '';
                this.ownError = null;
                return;
            }
            // Not through run(): typing must not block the other buttons (or replace their progress).
            this.ownTimer = setTimeout(async () => {
                this.ownBusy = true;
                this.ownError = null;
                try {
                    const { recipes } = await api.post('/planner/recipe-search', { query });
                    // A slower answer of an older query must not replace the current one.
                    if (this.ownQuery.trim() !== query) return;
                    this.ownResults = recipes;
                    this.ownSearched = query;
                } catch (error) {
                    this.ownError = error instanceof HttpError ? (error.body?.message ?? error.message) : this.$t('This needs an internet connection.');
                } finally {
                    this.ownBusy = false;
                }
            }, 350);
        },

        /** Found recipes that are not planned yet. */
        get ownFound() {
            return withoutPlanned(this.ownResults, this.planned);
        },

        /** Plans a recipe of the recipe app found by name. */
        async planOwn(recipe) {
            await this.plan({ uses_offers: [], uses_pantry: [], uses_season: [], ...recipe, servings: defaultWanted(servingsInfo(recipe), this.servings) });
        },

        /** Plans the typed name as own dish: the AI then creates its ingredients and preparation (plan()). */
        async planCustom() {
            const name = this.ownQuery.trim();
            if (!name) return;
            const key = `custom-${uuid7()}`;
            await this.plan({ key, source: 'custom', name, servings: Number(this.servings) || 4, uses_offers: [], uses_pantry: [], uses_season: [] }, {
                // Planned: the field is cleared before the details are created.
                planned: () => {
                    this.ownQuery = '';
                    this.ownResults = [];
                    this.ownSearched = '';
                },
            });
        },

        // ---- planned recipes (entries of the week plan; saved recipes on the server, planned_recipes)

        /** The user's saved recipes of the server (details, imports in the recipe app); used marks not sent yet go first. */
        async loadPlanned() {
            await sendUsedRecipes();
            try {
                const { recipes } = await api.get('/planned-recipes');
                this.setSaved(recipes);
                // Ideas imported in the recipe app meanwhile are own recipes now (also in the plan's snapshots).
                recipes.filter((recipe) => recipe.idea_key).forEach((recipe) => updateRecipeEntries(recipe));
                const linked = linkImportedSuggestions(this.suggestions, recipes);
                if (linked !== this.suggestions) this.suggestions = withoutPlanned(linked, this.planned);
            } catch {
                // Offline or server error: the last loaded ones stay.
            }
        },

        setSaved(recipes) {
            this.savedRecipes = recipes;
            try {
                localStorage.setItem(PLANNED_KEY, JSON.stringify(recipes));
            } catch {
                localStorage.removeItem(PLANNED_KEY);
            }
        },

        /**
         * A saved recipe changed (details created, servings, planned again in the Recipes tab): the cache
         * and the snapshots of its entries take it, the suggestions lose it.
         */
        updatePlanned(recipe) {
            const known = this.savedRecipes.some((each) => each.id === recipe.id);
            this.setSaved(known ? this.savedRecipes.map((each) => (each.id === recipe.id ? { ...each, ...recipe } : each)) : [...this.savedRecipes, recipe]);
            updateRecipeEntries(recipe);
            this.suggestions = withoutPlanned(this.suggestions, this.planned);
        },

        /**
         * Plans a suggestion: saved into the recipes (POST /planned-recipes) and bookmarked in the active
         * week plan (a saved entry); it leaves the suggestions. A typed dish without ingredients and
         * preparation gets them created right after (createDetails).
         */
        async plan(suggestion, { planned = null } = {}) {
            let saved = null;
            await this.run(`plan:${suggestion.key}`, this.$t('Planning …'), async () => {
                const { recipe } = await api.post('/planned-recipes', recipePayload(suggestion));
                saved = { ...recipe, draft_url: recipe.draft_url ?? suggestion.savedUrl ?? null };
                await saveRecipeEntry(saved, this.$t('Week plan'));
                const done = () => this.updatePlanned(saved);
                if (this.detail?.key === suggestion.key) closeDialogThen(this.$refs.recipeDialog, done);
                else done();
            });
            if (!saved) return;
            planned?.(saved);
            if (needsDishDetails(saved)) await this.createDetails(saved);
        },

        /** Whether the dialog offers to create the ingredients and preparation of a typed dish. */
        needsDetails(recipe) {
            return needsDishDetails(recipe);
        },

        /**
         * Ingredients and preparation of a typed dish, created by the AI once and saved on the planned
         * recipe (the list is built from them). A failure keeps the dish planned, the row and the
         * dialog offer to try again.
         */
        async createDetails(recipe) {
            await this.run(`details:${recipe.id}`, this.$t('Creating ingredients and preparation …'), async () => {
                const { recipe: saved } = await api.post(`/planner/dishes/${recipe.id}`);
                // The planner (updatePlanned) and the Recipes tab take the saved recipe.
                window.dispatchEvent(new CustomEvent('planned-recipe', { detail: saved }));
                if (this.detail?.id === saved.id) this.detail = saved;
            });
        },

        /**
         * Takes a recipe out of the plan: its entry leaves the week plan (works offline), an own saved
         * recipe is unplanned on the server too (stays saved); in step 3 it is offered as suggestion again.
         */
        async unplan(recipe) {
            await this.run(`unplan:${recipe.id}`, this.$t('Removing …'), async () => {
                await removeRecipeEntry(recipe);
                let saved = { ...recipe, planned: false };
                if (recipe.id && this.savedRecipes.some((each) => each.id === recipe.id)) {
                    try {
                        ({ recipe: saved } = await api.delete(`/planned-recipes/${recipe.id}/plan`));
                    } catch {
                        // Offline: the entry is gone already, the server's flag is not used for the plan.
                    }
                }
                const done = () => {
                    this.updatePlanned(saved);
                    if (this.step === 'recipes' && !this.suggestions.some((each) => each.key === saved.key)) {
                        const { id, draft_url: draftUrl, planned, planned_at: plannedAt, used_at: usedAt, created_at: createdAt, updated_at: updatedAt, ...suggestion } = saved;
                        this.suggestions = [{ uses_offers: [], uses_pantry: [], uses_season: [], ...suggestion, servings: saved.servings || Number(this.servings) || 4, savedUrl: draftUrl ?? null }, ...this.suggestions];
                    }
                    if (this.step && !this.canOpen(this.step)) this.goStep(allowedStep(this.step, this.gate));
                };
                if (this.detail?.id === recipe.id) closeDialogThen(this.$refs.recipeDialog, done);
                else done();
            });
        },

        openDetail(recipe) {
            this.detail = recipe;
            this.$nextTick(() => this.$refs.recipeDialog.showModal());
        },

        // Hands the idea to the recipe app as a draft and opens its import, where the user
        // matches foods, units and the category and picks cookbook and visibility.
        async saveIdea(suggestion) {
            // Open the tab while still in the click, otherwise browsers block it as a pop-up.
            const tab = navigator.onLine ? window.open('', '_blank') : null;
            let url = null;
            await this.run(`idea:${suggestion.key}`, this.$t('Handing over …'), async () => {
                // With all details: an idea not saved yet is saved first (Recipes tab keeps the import link).
                ({ url } = await api.post('/planner/recipes', {
                    ...recipePayload(suggestion),
                    servings: Number(suggestion.servings) || 4,
                    category: suggestion.category ?? null,
                    complexity: suggestion.complexity ?? null,
                }));
                if (suggestion.id) suggestion.draft_url = url;
                else suggestion.savedUrl = url;
            });
            if (tab && url) {
                tab.location.href = url;
            } else {
                tab?.close();
            }
        },

        // ---- 4. shopping list

        /** Planned recipes no items were built from yet (they stay planned until the items are added). */
        get unbuilt() {
            return unbuiltRecipes(this.planned, this.builtRecipes);
        },

        /** Servings of a recipe whose items were built already stay (servings-check.js). */
        servingsLocked(recipe) {
            return Boolean(recipe.id && this.isBuilt(recipe));
        },

        /** Whether items were built from the recipe (shown at the planned recipes). */
        isBuilt(recipe) {
            return this.builtRecipes.some((built) => built.key === recipe.id);
        },

        async buildList() {
            const built = [...this.unbuilt];
            if (!built.length) return;
            await this.run('list', this.$t('Creating the shopping list …'), async () => {
                const { items, recipes = [] } = await api.post('/planner/list', {
                    offers: this.offerPayload(),
                    pantry: this.pantryPayload(),
                    // With all details: the server saves them (Recipes tab), the items link to them.
                    recipes: built.map((recipe) => recipePayload({ ...recipe, servings: recipe.servings || Number(this.servings) || 4 })),
                });
                // A list built before (not added yet) gets the new items.
                this.items = [...this.items, ...items.map((item) => ({ ...item, selected: !item.at_home }))];
                // Saved recipe of each one: the items link to it (recipes[].key). They stay planned
                // until the items are added (addToList), cancelling keeps them in the plan.
                const ids = new Map(recipes.map(({ key, id }) => [key, id]));
                const added = built.map((recipe) => builtRecipe(recipe, ids.get(recipe.key) ?? recipe.id));
                this.builtRecipes = [...this.builtRecipes, ...added];
                // Entries without saved recipe (e.g. of another member) link to the user's one now.
                await linkSavedRecipes(added);
                if (!this.listName) this.listName = this.$t('Weekly shopping :date', { date: new Date().toLocaleDateString(Alpine.store('i18n').locale.replace('_', '-')) });
            });
        },

        /**
         * Adds the selected items; asks first if some are already open on an existing list
         * (`merge` is the answer).
         */
        async addToList(merge = null) {
            // Recipes as names from the list step, linked to the saved recipe and the recipe app (own recipes).
            const items = this.selectedItems.map(({ name, amount, unit, store, note, recipes }) => ({
                name, amount, unit, note,
                stores: store ? [store] : [],
                recipes: listRecipes(recipes, this.builtRecipes),
            }));
            if (!items.length) return;
            if (merge === null && this.target) {
                const count = merges(this.target, items);
                if (count) {
                    this.mergeCount = count;
                    return;
                }
            }
            this.mergeCount = null;
            this.rememberShops();
            const listId = await addItems(this.target, this.listName.trim() || this.$t('Shopping list'), items, Boolean(merge));
            // The recipes are on a list now: their week plan entries are done (or scheduled + on a list
            // with a day) at once, the server's saved recipes are told (queued, sent again if offline or failed).
            const addedAt = Date.now();
            await markEntriesOnList(this.builtRecipes, addedAt);
            const queue = queueUsed(readJson(USED_KEY, []), this.builtRecipes, addedAt);
            if (queue.length) localStorage.setItem(USED_KEY, JSON.stringify(queue));
            this.reset();
            sendUsedRecipes();
            // Back from the new list leads to the lists, not into the finished planner.
            open(`#/list/${listId}`);
        },

        get lists() {
            return lists();
        },
    };
}
