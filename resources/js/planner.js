import Alpine from 'alpinejs';
import { createApi, HttpError } from './api.js';
import { closeDialogThen } from './layers.js';
import { formatAmount, shortDate, uuid7 } from './helpers.js';
import {
    legacyOptions, linkImportedSuggestions, migrateState, needsDishDetails, newSuggestions, plannerOptions, plannerSelection, recipePayload,
    remoteIsNewer, scaledIngredients, sheetDays, sheetItems, sheetListItems, sheetOutcome, sheetTarget, offersPageAfter, changedOptions, suggestionRequest, SYNCED_KEYS, syncedState, WISHES,
    wishesText, withoutPlanned, foundRows, withPersons, sheetBlocked, sheetHasDay, sheetSaveDisabled, SHEET_BOOKMARK, settingsInPopup, settingsSummary,
} from './planner-state.js';
import { addWishes, presetsLeft, removeLastWish, removeWish, splitWishInput, wishTags } from './wish-tags.js';
import { addDays, localDate, MEAL_LABELS, MEALS, normalizePersons, plannedOfPlan, recipeSnapshot } from './meal-plan.js';
import {
    currentPlan, ensurePlan, entries as planEntries, openRecipeEntry, planHouseholdSize, updateRecipeEntries, writeRecipeEntry,
} from './meal-plan-store.js';
import { currentPantryItems } from './pantry-area.js';
import { offlineTips } from './offline-tip.js';
import { requests } from './requests.js';
import { servingsCheck } from './servings-check.js';
import { defaultWanted, servingsInfo } from './servings.js';

// Week planner (#/planner, one static page, plan docs/planner-redesign-plan.md sections 2, 5, 6): what to
// consider (the user's offers, resolved by the server, and the open items of the Vorrat), the options
// (persons, number, own recipes only or also AI ideas, wishes; preferences.planner) and one search: an
// empty field suggests recipes (POST /planner/suggestions), a typed name searches the recipe app
// (POST /planner/recipe-search) and offers it as own dish. «Einplanen» opens the plan sheet: the
// ingredients onto a list (POST /planner/recipe-items, no AI) and/or the recipe week plan (a day or
// bookmarked; entries in RxDB, meal-plan-store.js), «Abbrechen»/«Speichern». With results shown the settings
// move into the popup «Planer-Einstellungen» (SETTINGS_POPUP). The suggestions, the rejected ones and the search are kept in
// localStorage and on the server (PlannerStateController, last write wins by the time of the change).

const STORAGE_KEY = 'shoppinglist.planner';
// { updated_at: ms of the last change, pending: not sent to the server yet }
const SYNC_KEY = 'shoppinglist.planner-sync';
const OWNER_KEY = 'shoppinglist.owner';
// The user's saved recipes as last loaded (GET /planned-recipes): ideas imported into the recipe app.
const PLANNED_KEY = 'shoppinglist.planned';
// Recipes whose items an older version added to a list, "used" not sent yet ([{ ids, added_at }], device only).
const USED_KEY = 'shoppinglist.planned-used';
// Shopping list the plan sheet (and the Menüplan tab) added to last (device only).
const LIST_KEY = 'shoppinglist.planner-list';
// Keys of the former wizard (device only), removed on start.
const LEGACY_KEYS = ['shoppinglist.planner-step', 'shoppinglist.planner-shops', 'shoppinglist.planner-intro'];
const PUSH_DELAY = 1000;
const OPTIONS_DELAY = 600;
const api = createApi();

/** Logout or another account: the planner state of this device is removed with the local data. */
export function clearPlannerState() {
    [STORAGE_KEY, SYNC_KEY, PLANNED_KEY, USED_KEY, LIST_KEY, ...LEGACY_KEYS].forEach((key) => localStorage.removeItem(key));
}

let sendingUsed = null;

/**
 * Sends the "used" marks an older version queued (POST /planned-recipes/used): items of the wizard were
 * added to a list while offline. The changed recipes go out as `planned-recipe` events.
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

/** Open items of the Vorrat as unique names (suggestions, plan sheet, «Wieder planen»). */
function pantryNames(items = currentPantryItems()) {
    return [...new Set(items.map((item) => String(item.name ?? '').trim()).filter(Boolean))];
}

/** What a recipe planned again in the Menüplan tab is matched with: the user's offers and the Vorrat. */
export function currentSelection() {
    return plannerSelection(Alpine.store('prefs')?.planner ?? null, pantryNames());
}

function readSyncMeta(stored) {
    const meta = JSON.parse(localStorage.getItem(SYNC_KEY) ?? 'null');
    if (meta) return meta;
    // State of a version without server sync: sent once, unless the server has one already.
    const started = Boolean(stored.suggestions?.length);

    return { updated_at: started ? 1 : 0, pending: started };
}

function initialState() {
    return {
        suggestions: [],
        // Suggestions rejected in this run ({ key, name, recipe_id }): never suggested again until
        // «Suche löschen». The page no longer rejects (older states and devices may have some).
        rejected: [],
        // Name search: the typed text and the recipes of the recipe app found for it.
        query: '',
        found: [],
        // Page of the user's offers the next suggestions use (0-based): the n-th consecutive search of the
        // shown results uses the n-th window of the ranked offers (OfferSelection::page); 0 again with
        // «Suche löschen» and when the options or the search text change.
        offers_page: 0,
    };
}

/**
 * @param {object} options
 * @param {(target: string, name: string, items: object[], merge: boolean) => Promise<string>} options.addItems adds the items, returns the list id
 * @param {(target: string, items: object[]) => number} options.merges number of items that could be merged into open ones
 * @param {() => object[]} options.lists shopping lists to add to
 * @param {(hash: string, options: object) => void} options.navigate shoppinglist.navigate (history aware)
 * @param {() => object[]} [options.pantryItems] open items of all places of the Vorrat
 */
export function planner({ addItems, merges, lists, navigate, pantryItems = currentPantryItems }) {
    const servingsBase = servingsCheck();
    const raw = readJson(STORAGE_KEY, {});
    const stored = migrateState(raw);
    // Options of the former wizard become the defaults once (preferences.planner empty).
    const legacy = legacyOptions(raw);
    // Synced state as last sent or received (JSON), to notice real changes.
    let syncedJson = null;
    let pushTimer = null;
    let optionsTimer = null;
    let optionsJson = null;
    let pushing = false;
    let pulling = false;
    let sheetTimer = null;

    return {
        ...initialState(),
        ...stored,
        ...plannerOptions(Alpine.store('prefs')?.planner ?? legacy, { householdSize: planHouseholdSize() }),
        // The page is shown (#/planner).
        shown: false,
        syncMeta: readSyncMeta(stored),
        wishLabels: WISHES,
        // GET /offers/summary: { count, shops, needs_region }, null until loaded (needs a connection).
        offerSummary: null,
        // The name the results in `found` belong to (null: no name search shown).
        searched: stored.query && stored.found?.length ? stored.query : null,
        warning: null,
        // «Alle Aktionen einmal durchsucht …»: the last suggestions used the first page of the offers again.
        offersNotice: null,
        // The user's saved recipes (GET /planned-recipes, cached): imported ideas.
        savedRecipes: readJson(PLANNED_KEY, []),
        // Suggestion shown in the recipe dialog (all details and actions).
        detail: null,
        // Plan sheet («Einplanen»): { recipe, persons, items, loading, error, target, mode, listName, mergeCount,
        // toList, toPlan, when ('' | 'saved' | Y-m-d), meal ('' until chosen), offline }.
        sheet: null,
        // Text typed into the wishes field, not a tag yet (Enter, a comma or leaving the field makes it one).
        wishInput: '',
        // Offline tooltip of the search button (<x-offline-tip key="search">, offline-tip.js).
        ...offlineTips(),
        ...requests(),
        ...servingsCheck(),

        init() {
            LEGACY_KEYS.forEach((key) => localStorage.removeItem(key));
            syncedJson = JSON.stringify(syncedState(this));
            optionsJson = JSON.stringify(this.options);
            const save = () => {
                const state = Object.fromEntries(Object.keys(initialState()).map((key) => [key, this[key]]));
                localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
                this.stateChanged();
            };
            Object.keys(initialState()).forEach((key) => this.$watch(key, save));
            // Options: overriding one changes the default (preferences.planner, sent a moment later).
            ['persons', 'count', 'ideas', 'wishes', 'wish_text', 'use_offers', 'use_pantry'].forEach((key) => this.$watch(key, () => this.optionsChanged()));
            // The persons are the wanted servings of the shown recipes (no field per recipe).
            this.$watch('persons', () => this.applyPersons());
            // The offline tooltip goes with the next tap elsewhere.
            this.watchOfflineTip();
            // The account's options arrived (/me after login or on another device): taken unless changed here.
            Alpine.effect(() => {
                const prefs = Alpine.store('prefs').planner;
                queueMicrotask(() => this.takeOptions(prefs));
            });
            if (legacy && !Object.keys(Alpine.store('prefs')?.planner ?? {}).length) {
                optionsJson = null;
                this.optionsChanged();
            }
            // A recipe of the Menüplan tab changed (details created, imported).
            window.addEventListener('planned-recipe', (event) => this.updatePlanned(event.detail));

            const opened = ({ force = false } = {}) => {
                if (!location.hash.startsWith('#/planner')) {
                    this.shown = false;
                    return;
                }
                // The former steps (#/planner/offers …) and other sub routes are the page itself.
                if (location.hash !== '#/planner') {
                    navigate('#/planner', { replace: true });
                    return;
                }
                const wasOpen = this.shown;
                this.shown = true;
                if (wasOpen && !force) return;
                this.pullState();
                const user = Alpine.store('sync').user;
                if (user?.verified && navigator.onLine) {
                    this.loadPlanned();
                    this.loadSummary();
                }
                // The household size of the active plan may have changed meanwhile.
                this.takeOptions(Alpine.store('prefs').planner);
            };
            window.addEventListener('hashchange', () => opened());
            opened();
            // The account is known and the sync started (the device belongs to it): load once.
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
                if (this.shown) this.pullState();
                else this.pushState();
                if (localStorage.getItem(USED_KEY)) sendUsedRecipes();
                if (this.shown && navigator.onLine && Alpine.store('sync').user?.verified) {
                    this.loadPlanned();
                    this.loadSummary();
                }
            };
            document.addEventListener('visibilitychange', resume);
            window.addEventListener('online', resume);
        },

        // ---- options (preferences.planner)

        get options() {
            return {
                persons: Math.min(20, normalizePersons(this.persons) ?? 4),
                count: Math.min(10, Math.max(1, Math.round(Number(this.count)) || 3)),
                ideas: Boolean(this.ideas),
                wishes: [...this.wishes],
                wish_text: String(this.wish_text ?? '').slice(0, 500),
                use_offers: Boolean(this.use_offers),
                use_pantry: Boolean(this.use_pantry),
                household_size: planHouseholdSize(),
            };
        },

        optionsChanged() {
            const json = JSON.stringify(this.options);
            if (json === optionsJson) return;
            const before = optionsJson ? JSON.parse(optionsJson) : null;
            optionsJson = json;
            // Aktionen, wishes or ideas changed by the user: the next search starts with the best offers again
            // (persons, count and the Vorrat keep the page, offersPageAfter). No previous options: nothing to compare.
            if (before) this.setOffersPage(offersPageAfter(this.offers_page, { type: 'options', changed: changedOptions(before, this.options) }));
            clearTimeout(optionsTimer);
            optionsTimer = setTimeout(() => {
                optionsTimer = null;
                Alpine.store('prefs').set('planner', JSON.parse(optionsJson));
            }, OPTIONS_DELAY);
        },

        /** Takes stored options (the account's, or the household size of the active plan) unless changed here and not sent yet. */
        takeOptions(prefs) {
            // A change of this device waits to be sent: it wins.
            if (optionsTimer) return;
            const options = plannerOptions(prefs && Object.keys(prefs).length ? prefs : legacy, { householdSize: planHouseholdSize() });
            const json = JSON.stringify(options);
            if (json === optionsJson) return;
            optionsJson = json;
            const { household_size: size, ...shown } = options;
            Object.assign(this, shown);
        },

        /** The persons as wanted servings of the suggestions and found recipes (batches and yields keep their units). */
        applyPersons() {
            const persons = normalizePersons(this.persons);
            if (!persons) return;
            const wanted = Math.min(20, persons);
            const suggestions = withPersons(this.suggestions, wanted);
            if (suggestions !== this.suggestions) this.suggestions = suggestions;
            const found = withPersons(this.found, wanted);
            if (found !== this.found) this.found = found;
        },

        toggleWish(key) {
            this.wishes = this.wishes.includes(key) ? this.wishes.filter((each) => each !== key) : [...this.wishes, key];
        },

        // ---- wishes as tags (wish-tags.js): presets (`wishes`) and own ones (`wish_text`, comma separated)

        get wishTagList() {
            return wishTags({ wishes: this.wishes, wish_text: this.wish_text }, WISHES, (label) => this.$t(label));
        },

        get wishPresetsLeft() {
            return presetsLeft(this.wishes, WISHES);
        },

        /** Sets both fields only when they changed (a change resets the offers page, see optionsChanged). */
        setWishes({ wishes, wish_text: text }) {
            if (JSON.stringify(wishes) !== JSON.stringify(this.wishes)) this.wishes = wishes;
            if (text !== this.wish_text) this.wish_text = text;
        },

        /** The typed text becomes tags (Enter, leaving the field). */
        commitWishInput() {
            const typed = this.wishInput.trim();
            this.wishInput = '';
            if (typed) this.setWishes(addWishes({ wishes: this.wishes, wish_text: this.wish_text }, typed, WISHES, (label) => this.$t(label)));
        },

        /** Typing a comma: the text before it becomes a tag, the rest stays in the field. */
        wishTyped() {
            const { done, rest } = splitWishInput(this.wishInput);
            if (!done.trim() && rest === this.wishInput) return;
            this.wishInput = rest;
            if (done.trim()) this.setWishes(addWishes({ wishes: this.wishes, wish_text: this.wish_text }, done, WISHES, (label) => this.$t(label)));
        },

        wishKeydown(event) {
            if (event.key === 'Enter') {
                event.preventDefault();
                this.commitWishInput();
            } else if (event.key === 'Backspace' && !this.wishInput && !event.target.selectionStart) {
                this.setWishes(removeLastWish({ wishes: this.wishes, wish_text: this.wish_text }, WISHES));
            }
        },

        removeWishTag(tag) {
            this.setWishes(removeWish({ wishes: this.wishes, wish_text: this.wish_text }, tag));
        },

        // ---- settings popup («Planer-Einstellungen», with results shown)

        get settingsInPopup() {
            return settingsInPopup({ suggestions: this.suggestions, searched: this.searched });
        },

        get settingsSummary() {
            return settingsSummary(this.options, this.wishTagList.length, (key, replace) => this.$t(key, replace));
        },

        openSettings() {
            this.$refs.settingsDialog.showModal();
        },

        /** Links of the settings: from the popup the dialog closes first (its pending back would undo the navigation). */
        followLink(event) {
            const dialog = this.$refs.settingsDialog;
            if (!dialog?.open) return;
            event.preventDefault();
            const hash = event.currentTarget.getAttribute('href');
            closeDialogThen(dialog, () => navigate(hash));
        },

        // ---- what is considered: offers (server) and the Vorrat (RxDB)

        async loadSummary() {
            try {
                this.offerSummary = await api.get('/offers/summary');
            } catch {
                // Offline: the chip shows no count.
            }
        },

        get offerCount() {
            return this.offerSummary?.count ?? null;
        },

        /** Shops (labels) whose regional offers need a chosen region (settings «Aktionen»). */
        get needsRegion() {
            return this.offerSummary?.needs_region ?? [];
        },

        get pantryCount() {
            return pantryNames(pantryItems()).length;
        },

        /** Vorrat sent with the suggestions (max. 200, the server's limit). */
        pantryPayload() {
            if (!this.use_pantry) return [];
            const seen = new Set();

            return pantryItems().filter((item) => {
                const key = String(item.name ?? '').trim().toLowerCase();
                if (!key || seen.has(key)) return false;
                seen.add(key);
                return true;
            }).slice(0, 200).map((item) => ({ name: String(item.name).trim().slice(0, 255), amount: null }));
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

        /** The server's state (also of an older client: migrated, its wizard parts dropped). */
        applyRemote(remote) {
            const defaults = initialState();
            const values = remote.state && !Array.isArray(remote.state) ? remote.state : {};
            const migrated = migrateState(values);
            const state = Object.fromEntries(SYNCED_KEYS.map((key) => [key, migrated[key] ?? defaults[key]]));
            syncedJson = JSON.stringify(syncedState(state));
            Object.assign(this, state);
            this.searched = state.query && state.found.length ? state.query : null;
            this.setSyncMeta({ updated_at: remote.updated_at, pending: false });
        },

        get recipes() {
            return Alpine.store('sync').user?.recipes ?? null;
        },

        /** Switch «Auch neue Ideen (KI)» only with a connected recipe app (else AI ideas only). */
        get chooseSource() {
            return Boolean(this.recipes?.connected);
        },

        /**
         * Recipes of the active week plan not on a list yet that came from the planner: not suggested again
         * (also entries of other members of a shared plan).
         */
        get planned() {
            return plannedOfPlan(planEntries(), currentPlan()?.id ?? null, this.savedRecipes);
        },

        // ---- search: empty = suggestions, a name = the recipe app + own dish

        /**
         * The primary button of the search group at the end of the page: suggestions without a text («Suchen»,
         * with suggestions shown «Weitere suchen»), otherwise the name search.
         */
        async search() {
            if (!this.isOnline()) {
                this.showOfflineTip('search');
                return;
            }
            const text = this.query.trim();
            if (text) await this.searchByName(text);
            else await this.suggest(this.moreBelow ? 'more' : 'search');
        },

        /** Suggestions shown and the field empty: the primary button is «Weitere suchen». */
        get moreBelow() {
            return this.suggestions.length > 0 && !this.query.trim();
        },

        /** Something to clear: «Suche löschen» left of the primary button. */
        get hasResults() {
            return this.suggestions.length > 0 || this.rejected.length > 0 || Boolean(this.searched);
        },

        /**
         * New results appear above the search group (the end of the page): the page keeps its position (no
         * jump), the first new result is scrolled into view gently when it is not visible (below the header).
         */
        revealResult(key) {
            this.$nextTick(() => {
                const element = this.$root.querySelector(`[data-result="${CSS.escape(key)}"]`);
                if (!element) return;
                const { top, bottom } = element.getBoundingClientRect();
                const header = document.querySelector('header')?.getBoundingClientRect().bottom ?? 0;
                // The floating tab bar covers the bottom of the window.
                const bar = document.querySelector('[data-tab-bar]');
                const visibleBottom = bar && bar.getClientRects().length ? bar.getBoundingClientRect().top : window.innerHeight;
                if (top >= header && Math.min(bottom, top + 160) <= visibleBottom) return;
                const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
                element.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
            });
        },

        /** Sets the offers page; back to the best offers (0) also hides the «searched once» notice. */
        setOffersPage(page) {
            if (page === this.offers_page) return;
            this.offers_page = page;
            if (page === 0) this.offersNotice = null;
        },

        /** Clears the search text and the name search; the offers page stays (only «Suche löschen» resets it). */
        clearQuery() {
            this.query = '';
            this.found = [];
            this.searched = null;
            if (this.errorKey === 'search') this.error = null;
        },

        /**
         * Further suggestions from offers, Vorrat and season: added to the shown ones; planned, shown and
         * rejected recipes are left out («Suche löschen» starts afresh). `key`: 'search' («Suchen») or 'more'
         * («Weitere suchen»), the label of the primary button that shows the progress and errors.
         */
        async suggest(key = 'search') {
            if (!this.isOnline()) {
                this.showOfflineTip('search');
                return;
            }
            await this.run(key, this.$t('Looking for recipes …'), async () => {
                const shown = this.suggestions.length > 0;
                const persons = normalizePersons(this.persons) ?? 4;
                const request = suggestionRequest(this);
                this.offersNotice = null;
                const result = await api.post('/planner/suggestions', {
                    use_offers: Boolean(this.use_offers),
                    pantry: this.pantryPayload(),
                    servings: Math.min(20, persons),
                    count: Number(this.count) || 3,
                    ideas: this.chooseSource ? Boolean(this.ideas) : true,
                    wishes: wishesText(this.wishes, this.wish_text, (label) => this.$t(label)),
                    ...request,
                });
                // The next «Weitere suchen» uses the next offers; past the last page the server starts at the top.
                this.offers_page = offersPageAfter(request.offers_page, { type: 'suggestions', result });
                if (result.offers_wrapped) this.offersNotice = this.$t('All offers searched once, starting from the top again.');
                // Own recipes of a batch (Blech, Form …) start with one batch, yields (46 Stück) with one recipe,
                // not the persons; ideas are written for the persons (`ingredients_servings`, the plan sheet scales from them).
                const added = newSuggestions(result.suggestions, this).map((suggestion) => ({
                    ...suggestion,
                    servings: defaultWanted(servingsInfo(suggestion), persons),
                    ...(suggestion.source === 'ai' ? { ingredients_servings: persons } : {}),
                    savedUrl: null,
                }));
                this.suggestions = [...this.suggestions, ...added];
                this.warning = shown && !added.length ? this.$t('No further recipes found.') : result.warning;
                if (added.length) this.revealResult(added[0].key);
            });
        },

        /** Own recipes of the recipe app by name (no AI); the typed name is always offered as own dish. */
        async searchByName(text) {
            this.searched = text;
            this.found = [];
            if (!this.recipes?.connected) {
                this.revealResult('found');
                return;
            }
            await this.run('search', this.$t('Searching …'), async () => {
                const { recipes } = await api.post('/planner/recipe-search', { query: text });
                if (this.query.trim() !== text) return;
                this.found = recipes.map((recipe) => ({ uses_offers: [], uses_pantry: [], uses_season: [], ...recipe, servings: defaultWanted(servingsInfo(recipe), normalizePersons(this.persons) ?? 4) }));
            });
            if (this.searched === text) this.revealResult('found');
        },

        /** Found recipes, the ones planned already marked (never hidden, see foundRows). */
        get ownFound() {
            return foundRows(this.found, this.planned);
        },

        /** The typed name as own dish (the AI writes its ingredients when it goes onto the sheet). */
        customDish() {
            const name = this.query.trim().slice(0, 100);

            return { key: `custom-${uuid7()}`, source: 'custom', name, servings: normalizePersons(this.persons) ?? 4, uses_offers: [], uses_pantry: [], uses_season: [] };
        },

        /**
         * «Suche löschen»: removes the suggestions, the name search, the rejected recipes and the search text,
         * the next search starts afresh (best offers first). No confirmation: an undo toast like «Aufgebrauchte
         * entfernen» puts everything back.
         */
        clearFound() {
            const before = {
                suggestions: this.suggestions, rejected: this.rejected, query: this.query, found: this.found,
                searched: this.searched, offers_page: this.offers_page, warning: this.warning,
            };
            this.suggestions = [];
            this.rejected = [];
            this.warning = null;
            this.clearQuery();
            this.offers_page = offersPageAfter(this.offers_page, { type: 'clear' });
            this.offersNotice = null;
            if (this.errorKey === 'more' || this.errorKey === 'search') this.error = null;
            Alpine.store('undo').schedule([], this.$t('Search deleted'), async () => {}, () => Object.assign(this, before));
        },

        // ---- saved recipes (server, planned_recipes): ideas imported into the recipe app

        async loadPlanned() {
            await sendUsedRecipes();
            try {
                const { recipes } = await api.get('/planned-recipes');
                this.setSaved(recipes);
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

        updatePlanned(recipe) {
            const known = this.savedRecipes.some((each) => each.id === recipe.id);
            this.setSaved(known ? this.savedRecipes.map((each) => (each.id === recipe.id ? { ...each, ...recipe } : each)) : [...this.savedRecipes, recipe]);
            updateRecipeEntries(recipe);
        },

        shortDate(value) {
            return shortDate(value, Alpine.store('i18n').locale);
        },

        openDetail(recipe) {
            this.detail = recipe;
            this.$nextTick(() => this.$refs.recipeDialog.showModal());
        },

        needsDetails(recipe) {
            return needsDishDetails(recipe);
        },

        // Hands the idea to the recipe app as a draft and opens its import, where the user
        // matches foods, units and the category and picks cookbook and visibility.
        async saveIdea(suggestion) {
            // Open the tab while still in the click, otherwise browsers block it as a pop-up.
            const tab = navigator.onLine ? window.open('', '_blank') : null;
            let url = null;
            await this.run(`idea:${suggestion.key}`, this.$t('Handing over …'), async () => {
                ({ url } = await api.post('/planner/recipes', {
                    ...recipePayload(suggestion),
                    servings: Math.round(Number(suggestion.ingredients_servings ?? suggestion.servings)) || 4,
                    category: suggestion.category ?? null,
                    complexity: suggestion.complexity ?? null,
                }));
                suggestion.savedUrl = url;
            });
            if (tab && url) tab.location.href = url;
            else tab?.close();
        },

        /** Servings check of a suggestion or the sheet's recipe: kept on the device, the sheet reloads its items. */
        async saveServings(recipe, changes) {
            if (this.sheet && recipe === this.sheet.recipe) {
                Object.assign(this.sheet.recipe, changes);
                const suggestion = [...this.suggestions, ...this.found].find((each) => each.key === recipe.key);
                if (suggestion) Object.assign(suggestion, changes);
                if (changes.servings != null) this.sheet.persons = changes.servings;
                this.reloadSheet();
                return;
            }
            await servingsBase.saveServings.call(this, recipe, changes);
        },

        // ---- plan sheet («Einplanen»): ingredients onto a list and/or the week plan (a day or bookmarked)

        /** Opens the sheet of a suggestion, a found recipe or the typed dish (from the dialog too). */
        openSheet(recipe) {
            const target = sheetTarget(lists(), localStorage.getItem(LIST_KEY));
            const persons = Number(recipe.servings) || normalizePersons(this.persons) || 4;
            this.sheet = {
                // Ideas and typed dishes: their ingredients are written for the suggestion's servings.
                recipe: JSON.parse(JSON.stringify({
                    ...recipe,
                    ingredients_servings: recipe.ingredients_servings ?? (recipe.source !== 'recipes' && recipe.ingredients?.length ? Number(recipe.servings) || null : null),
                    servings: persons,
                })),
                persons,
                items: [],
                loading: false,
                error: null,
                offline: false,
                target: target.target,
                mode: target.mode,
                listName: '',
                mergeCount: null,
                // «Zutaten auf eine Einkaufsliste» (default on) and «Im Menüplan eintragen» (default off): «Wann?»
                // and the meal have to be chosen (no hidden default).
                toList: true,
                toPlan: false,
                when: '',
                meal: '',
                saving: false,
            };
            const show = () => this.$nextTick(() => {
                this.$refs.planSheet.showModal();
                this.loadSheetItems();
            });
            if (this.$refs.recipeDialog?.open) closeDialogThen(this.$refs.recipeDialog, show);
            else show();
        },

        /** Persons changed: the items are loaded again a moment later (typing several digits). */
        reloadSheet() {
            clearTimeout(sheetTimer);
            sheetTimer = setTimeout(() => this.loadSheetItems(), 400);
        },

        /** Persons of the sheet (batches: whole units; yields: multiples of the recipe, the stepper moves by one recipe). */
        setSheetPersons(value) {
            if (!this.sheet) return;
            const persons = this.wantedServings(this.sheet.recipe, value, this.sheet.persons);
            if (!persons || persons === this.sheet.persons) return;
            this.sheet.persons = persons;
            this.sheet.recipe.servings = persons;
            this.reloadSheet();
        },

        /** Ingredients for the persons (POST /planner/recipe-items); offline an idea is scaled on the device. */
        async loadSheetItems() {
            const sheet = this.sheet;
            if (!sheet) return;
            const recipe = sheet.recipe;
            sheet.loading = true;
            sheet.error = null;
            sheet.offline = false;
            try {
                if (!navigator.onLine) throw new TypeError('offline');
                const answer = await api.post('/planner/recipe-items', {
                    ...recipePayload(recipe),
                    servings: sheet.persons,
                    ingredients_servings: recipe.ingredients_servings ?? null,
                    pantry: pantryNames(pantryItems()),
                    use_offers: Boolean(this.use_offers),
                });
                if (this.sheet !== sheet) return;
                if (answer.recipe) {
                    // A typed dish: saved with its ingredients (written by the AI once).
                    sheet.recipe = { ...sheet.recipe, ...answer.recipe, key: recipe.key, servings: sheet.persons, ingredients_servings: answer.recipe.servings };
                    window.dispatchEvent(new CustomEvent('planned-recipe', { detail: answer.recipe }));
                }
                if (answer.servings_info) {
                    const { base_servings: base, servings_checked: checked } = sheet.recipe;
                    sheet.recipe = { ...sheet.recipe, ...answer.servings_info, base_servings: base, servings_checked: checked };
                }
                sheet.items = sheetItems(answer.items, sheet.items);
            } catch (error) {
                if (this.sheet !== sheet) return;
                if (recipe.ingredients?.length && !(error instanceof HttpError)) {
                    sheet.items = sheetItems(scaledIngredients(recipe, sheet.persons), sheet.items);
                    sheet.offline = true;
                } else {
                    sheet.error = error instanceof HttpError
                        ? (error.status === 429 ? this.$t('Too many requests. Please try again later.') : error.body?.message ?? error.message)
                        : this.$t('This needs an internet connection.');
                }
            } finally {
                sheet.loading = false;
            }
        },

        get sheetLists() {
            return lists();
        },

        /** Days of the «Wann?» choice (today and the next six). */
        get sheetDays() {
            const today = localDate();

            return sheetDays(today, addDays).map((date) => ({ date, label: this.dayLabel(date, today) }));
        },

        get sheetMeals() {
            return MEALS.map((meal) => ({ meal, label: this.$t(MEAL_LABELS[meal]) }));
        },

        /** «Heute · Sa 13.12.», «Morgen · So 14.12.», «Mo 15.12.» (like the Menüplan tab). */
        dayLabel(date, today = localDate()) {
            const [year, month, day] = date.split('-').map(Number);
            const text = new Date(Date.UTC(year, month - 1, day)).toLocaleDateString(Alpine.store('i18n').locale.replace('_', '-'), { weekday: 'short', day: 'numeric', month: 'numeric', timeZone: 'UTC' });
            const prefix = date === today ? this.$t('Today') : date === addDays(today, 1) ? this.$t('Tomorrow') : null;

            return [prefix, text].filter(Boolean).join(' · ');
        },

        get sheetSelected() {
            return (this.sheet?.items ?? []).filter((item) => item.selected).length;
        },

        /** Why «Speichern» is not possible yet (shown above the footer), null when it is. */
        get sheetBlocked() {
            const reason = sheetBlocked(this.sheet, this.sheetSelected);

            return reason ? this.$t(reason) : null;
        },

        get sheetSaveDisabled() {
            return sheetSaveDisabled(this.sheet, this.sheetSelected);
        },

        /** A day is chosen in «Wann?» (the meal select shows). */
        get sheetHasDay() {
            return sheetHasDay(this.sheet?.when);
        },

        get sheetBookmarkValue() {
            return SHEET_BOOKMARK;
        },

        sheetItemText(item) {
            return [item.amount != null ? formatAmount(item.amount, Alpine.store('i18n').locale) : null, item.unit, item.name].filter(Boolean).join(' ');
        },

        /**
         * «Speichern»: the ticked items onto the list (asks first when some are open there already) if «Zutaten auf
         * eine Einkaufsliste» is ticked, and the recipe's entry in the week plan by `sheetOutcome` (list + day →
         * scheduled + on a list, list only → done, day only → scheduled, «Vormerken» → saved, with the list
         * `list_added_at`).
         */
        async sheetSave(merge = null) {
            const sheet = this.sheet;
            if (!sheet || this.sheetSaveDisabled) return;
            const plan = await ensurePlan(this.$t('Week plan'));
            const existing = openRecipeEntry(plan.id, sheet.recipe);
            const entryId = existing?.id ?? sheet.entryId ?? uuid7();
            sheet.entryId = entryId;
            const link = { name: sheet.recipe.name, url: sheet.recipe.url ?? null, key: sheet.recipe.id || entryId };
            const items = sheet.toList ? sheetListItems(sheet.items, link) : [];
            if (sheet.toList && merge === null && sheet.target) {
                const count = merges(sheet.target, items);
                if (count) {
                    sheet.mergeCount = count;
                    return;
                }
            }
            sheet.saving = true;
            try {
                let notice;
                if (sheet.toList) {
                    const listName = sheet.listName.trim().slice(0, 255) || this.$t('Shopping list');
                    const listId = await addItems(sheet.target || '', listName, items, Boolean(merge));
                    localStorage.setItem(LIST_KEY, listId);
                    const name = lists().find((list) => list.id === listId)?.name ?? listName;
                    notice = this.$t(':count added to “:list”', { count: items.length, list: name });
                } else {
                    notice = sheetHasDay(sheet.when)
                        ? this.$t('Planned for :day in “:name”', { day: this.dayLabel(sheet.when), name: plan.name })
                        : this.$t('Bookmarked in “:name”', { name: plan.name });
                }
                await this.writeSheetEntry(plan, entryId);
                this.closeSheet(sheet);
                Alpine.store('notice').show(notice);
            } finally {
                sheet.saving = false;
            }
        },

        /** The recipe's entry with the sheet's persons, ingredients (for the Menüplan tab) and outcome. */
        async writeSheetEntry(plan, entryId) {
            const sheet = this.sheet;
            const recipe = sheet.recipe;
            const outcome = sheetOutcome({ toList: sheet.toList, toPlan: sheet.toPlan, when: sheet.when, meal: sheet.meal, at: Date.now(), today: localDate() });
            if (!outcome) return;
            const ingredients = sheet.items.map(({ name, amount, unit }) => ({ name, amount: amount ?? null, unit: unit ?? null }));
            const snapshot = recipeSnapshot({ ...recipe, servings: sheet.persons, ...(ingredients.length ? { ingredients } : {}) }, recipe.id ?? null);
            await writeRecipeEntry(plan.id, entryId, {
                kind: 'recipe',
                title: recipe.name,
                persons: this.wantedServings(recipe, sheet.persons),
                recipe: snapshot,
                ...outcome,
            });
        },

        /**
         * Closes the sheet; the recipe leaves the suggestions (it is in the week plan now). A found one stays in the
         * name search, marked as planned (foundRows).
         */
        closeSheet(sheet = this.sheet) {
            const key = sheet?.recipe?.key;
            const dialog = this.$refs.planSheet;
            if (dialog?.open) dialog.close();
            this.sheet = null;
            if (!key) return;
            this.suggestions = this.suggestions.filter((each) => each.key !== key);
            if (sheet.recipe.source === 'custom') this.clearQuery();
        },
    };
}
