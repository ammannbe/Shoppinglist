import Alpine from 'alpinejs';
import { accountSettings } from './account.js';
import { userAvatar } from './avatar.js';
import { clearAnnouncements, createAnnouncementsStore } from './announcements.js';
import { oidcNudge } from './oidc-nudge.js';
import { addRxPlugin } from 'rxdb/plugins/core';
import { CATEGORY_LABELS, categoryOrder, categoryResolver, groupByCategory, moveCategory, sortByCategory } from './categories.js';
import { getRxStorageDexie } from 'rxdb/plugins/storage-dexie';
import { createApi, HttpError, onResponseData } from './api.js';
import { createDatabase, removeDatabase, startReplication } from './db/index.js';
import { byPosition, compareBy, csvFirstColumn, csvValue, formatAmount, mergedAmount, nextPosition, normalizeName, sameName, uuid7, withRecipeApp } from './helpers.js';
import { hasPendingLocale, htmlLang, initialLocale, LOCALES, storeLocale, translate } from './i18n.js';
import { registerServiceWorker } from './pwa.js';
import { isTextEntry, keyboardOpen, keyboardShown, viewportShrunk } from './tab-bar.js';
import { itemSearchArea } from './item-search.js';
import { searchFieldArea } from './search-field.js';
import { serverReachable, updateNoticeVisible } from './update-notice.js';
import { currentSubscription, pushPermission, pushSupported, subscribePush, unsubscribePush } from './push.js';
import { shrinkIcon, shrinkImage } from './image.js';
import { closeDialogThen, closeLayersOnBack } from './layers.js';
import { createLightboxStore } from './lightbox.js';
import { createPrefsStore } from './prefs.js';
import { offerSettings, offersPool } from './offers.js';
import { listActionIds } from './list-actions.js';
import {
    ALL, backLinkFor, LIST_VIEW_KEY, manageHash, manageTab, nextStack, offersBackFrom, PANTRY_VIEW_KEY, redirectedHash, routeOf, settingsBackFrom, shownTabs, switcherTab,
    tabFlagsOf, tabOf, tabStep, tabState, viewHash, viewTarget,
} from './navigation.js';
import { viewSwitcher } from './view-switcher.js';
import { isPantry, pantryLists, rowRecipes, rowStores, shoppingLists } from './pantry.js';
import { allLists } from './list-sections-area.js';
import { quickAdd } from './quick-add-area.js';
import { voiceSheet } from './voice/voice-sheet-area.js';
import { headerPopover } from './header-popover.js';
import { LIST_TARGET_KEY, PLACE_TARGET_KEY } from './quick-add.js';
import { nameDialog } from './name-dialog.js';
import { voicePrivacyText } from './voice/privacy.js';
import { productCodesArea, pruneForeignCodes, renameProductCodes, retagProductCodes, setCodesDatabase } from './product-codes-area.js';
import { shoppingScanArea } from './shopping-scan-area.js';
import { codeOnlyProducts, namesWithCode } from './product-codes.js';
import { installWedge } from './scanner/wedge.js';
import { scanDialog } from './scanner/scan-dialog.js';
import { pantryArea, requestRestock, requestStore } from './pantry-area.js';
import { dismissUsedUpHint, showsUsedUpHint, showUsedUpHint } from './pantry-hint.js';
import { checkoffBatch, dropFromCheckoffHint, showCheckoffHint, showsCheckoffHint } from './checkoff-hint.js';
import { clearPlannerState, planner } from './planner.js';
import { clearRecipeCache, recipeHistory } from './recipe-history.js';
import { clearMealPlanState, createMenuStore, setMealPlanDatabase } from './meal-plan-store.js';
import { joinRecipes, plainRecipes } from './recipe-links.js';
import { deviceCountry, inCountry, storeIconUrl, storeUsage } from './stores.js';
import { suggestField } from './suggest.js';
import { swipeRow } from './swipe.js';
import { createUndoStore } from './undo.js';
import { createInstallStore } from './install.js';
import { forgetScanState } from './scanner/scan-state.js';
import { listUnused } from './scanner/inventory.js';

const RESYNC_INTERVAL = 30_000;
// /me is loaded again on foreground and when the settings or the planner open, at most this often.
const USER_REFRESH_INTERVAL = 30_000;
const DEFAULT_UNITS = ['Stk.', 'g', 'kg', 'ml', 'dl', 'l', 'Pck.', 'Bund', 'Fl.'];
// Standard shops for guests and the first start, the public ones arrive with the sync.
const DEFAULT_STORES = [['Migros', 'M', ['CH']], ['Coop', 'C', ['CH']], ['Aldi', 'A', []], ['Lidl', 'L', []], ['Denner', 'D', ['CH']]]
    .map(([name, code, countries]) => ({ id: `default:${code}`, name, code, icon: name.toLowerCase(), countries, is_public: true }));
const OWNER_KEY = 'shoppinglist.owner';
// Shop filter per list (device only): { listId: [tags] }.
const STORE_FILTER_KEY = 'shoppinglist.store-filter';
// List an offer was last added to (device only): offered first.
const OFFER_LIST_KEY = 'shoppinglist.offer-list';
// Former tab of the lists overview (shopping lists or pantries): the Vorrat is its own area now.
localStorage.removeItem('shoppinglist.list-kind');
const USER_KEY = 'shoppinglist.user';
// Flags of the tab bar ({ email, assistant, verified }) of the last /me, for the first render (navigation.js tabFlagsOf).
const TAB_FLAGS_KEY = 'shoppinglist.tab-flags';

function readTabFlags() {
    try {
        return JSON.parse(localStorage.getItem(TAB_FLAGS_KEY) ?? 'null');
    } catch {
        return null;
    }
}

/** The /me user as last known on this device: offline start (USER_KEY) and the tab bar of the next start. */
function storeUser(user) {
    localStorage.setItem(USER_KEY, JSON.stringify(user));
    localStorage.setItem(TAB_FLAGS_KEY, JSON.stringify(tabFlagsOf(user)));
}

function forgetUser() {
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem(TAB_FLAGS_KEY);
}

/**
 * The views of the lists and the Vorrat tab last chosen on this device (navigation.js) and the lists the quick add
 * last used (quick-add.js) go with the local data.
 */
function forgetViews() {
    localStorage.removeItem(LIST_VIEW_KEY);
    localStorage.removeItem(PANTRY_VIEW_KEY);
    localStorage.removeItem(LIST_TARGET_KEY);
    localStorage.removeItem(PLACE_TARGET_KEY);
}

const api = createApi();
let db = null;
let replication = null;

// ---------------------------------------------------------------- stores

Alpine.store('i18n', { locale: initialLocale(), locales: LOCALES });
// status: starting | local (not logged in) | unverified | expired | blocked (access blocked in the AccountManager) | offline | syncing | synced | error | broken (local database)
Alpine.store('sync', {
    status: 'starting',
    user: null,
    // Message of the server when the access is blocked (status 'blocked').
    blocked: null,
    online: navigator.onLine,
    // Tab bar flags of the last /me on this device (owner only), used until /me answers (no jumping tabs).
    tabFlags: readTabFlags(),

    /**
     * The local database could not be opened (e.g. schema changed without migration):
     * start over with an empty one, synced data comes back from the server.
     */
    async resetLocalData() {
        await removeDatabase({ storage: getRxStorageDexie() });
        location.reload();
    },
});
// `loaded`: the lists of the local database arrived once (the lists and Vorrat tabs then open the remembered view).
Alpine.store('data', { loaded: false, lists: [], items: [], products: [], units: [], stores: [], mealplans: [], mealentries: [], productcodes: [], standardcodes: [] });
// Active recipe week plan (device only, meal-plan-store.js).
Alpine.store('menu', createMenuStore());
Alpine.store('undo', createUndoStore());
Alpine.store('prefs', createPrefsStore(api));
Alpine.store('lightbox', createLightboxStore());
Alpine.store('install', createInstallStore());
// Announcements of the AccountManager (bell, news, banner), cached on the device.
Alpine.store('announcements', createAnnouncementsStore({ api }));
// Web Push on this device (announcements only).
Alpine.store('push', { supported: pushSupported(), permission: pushPermission(), subscribed: false, busy: false });
// New app version ready (service worker waiting): a small notice above the tab bar, never in the way
// (update-notice.js): hidden while the server is unreachable, «Später» hides it for this session (~12 h).
Alpine.store('update', {
    apply: null,
    // «Später» in this session (ms), not stored: a new app start shows it again.
    dismissedAt: null,
    // Current time for the snooze, moved on by a timer and on foreground.
    now: Date.now(),
    get visible() {
        const sync = Alpine.store('sync');

        return updateNoticeVisible({ ready: Boolean(this.apply), online: sync.online, status: sync.status, dismissedAt: this.dismissedAt, now: this.now });
    },
    later() {
        this.dismissedAt = Date.now();
        this.now = this.dismissedAt;
    },
    async reload() {
        // Applying reloads the app: only with the server reachable (offline it would start the old cache or fail).
        const sync = Alpine.store('sync');
        if (!serverReachable(sync.online && navigator.onLine, sync.status)) {
            Alpine.store('notice').show(translate(Alpine.store('i18n').locale, 'This needs an internet connection.'));
            return;
        }
        // Deletions waiting for undo must not get lost.
        Alpine.store('undo').flush();
        await this.apply?.();
    },
});
setInterval(() => { Alpine.store('update').now = Date.now(); }, 10 * 60 * 1000);
document.addEventListener('visibilitychange', () => { Alpine.store('update').now = Date.now(); });

// Short notice at the bottom, hides itself; optionally with one action (a scanned unknown code: «Zuweisen»).
Alpine.store('notice', {
    text: null,
    action: null,
    timer: null,
    show(text, { action = null, delay = 4000 } = {}) {
        clearTimeout(this.timer);
        this.text = text;
        this.action = action;
        this.timer = setTimeout(() => { this.text = null; this.action = null; }, delay);
    },
    run() {
        const action = this.action;
        clearTimeout(this.timer);
        this.text = null;
        this.action = null;
        action?.run();
    },
});

Alpine.magic('t', () => (key, replace) => translate(Alpine.store('i18n').locale, key, replace));

// Privacy text of the voice input in the settings, the same builder as the sheet's opt-in (voice/privacy.js).
Alpine.magic('voicePrivacy', () => (voice) => voicePrivacyText(voice, (key, replace) => translate(Alpine.store('i18n').locale, key, replace)));

// Badge of a recipe by its source: AI idea, a dish typed in the planner or a recipe of the recipe app.
Alpine.magic('recipeSource', () => (source) => {
    const t = (key) => translate(Alpine.store('i18n').locale, key);
    if (source === 'ai') return { label: t('AI idea'), badge: 'bg-violet-100 text-violet-800' };
    if (source === 'custom') return { label: t('Own dish'), badge: 'bg-amber-100 text-amber-800' };
    // Free text of the week plan («Müesli»).
    if (source === 'text') return { label: t('Free text'), badge: 'bg-stone-100 text-stone-700' };

    return { label: Alpine.store('sync').user?.recipes?.name ?? t('Recipe'), badge: 'bg-emerald-100 text-emerald-800' };
});

document.documentElement.lang = htmlLang(Alpine.store('i18n').locale);

async function setLocale(locale) {
    Alpine.store('i18n').locale = locale;
    document.documentElement.lang = htmlLang(locale);
    try {
        await api.put('/locale', { locale });
        storeLocale(locale, { pending: false });
    } catch {
        // Offline: sent again with the next start.
        storeLocale(locale, { pending: true });
    }
}

// ---------------------------------------------------------------- UI component

Alpine.data('swipeRow', swipeRow);
Alpine.data('suggestField', suggestField);
Alpine.data('planner', planner);
Alpine.data('offersPool', offersPool);
Alpine.data('offerSettings', offerSettings);
Alpine.data('recipeHistory', recipeHistory);
Alpine.data('pantryArea', pantryArea);
Alpine.data('scanDialog', scanDialog);
Alpine.data('allLists', allLists);
Alpine.data('quickAdd', quickAdd);
Alpine.data('voiceSheet', voiceSheet);
Alpine.data('headerPopover', headerPopover);
Alpine.data('viewSwitcher', viewSwitcher);
Alpine.data('accountSettings', () => accountSettings({ ownerKey: OWNER_KEY }));
Alpine.data('userAvatar', userAvatar);
Alpine.data('oidcNudge', () => oidcNudge());

// The products/units/shops view renders this many rows at a time ("Show more" adds as many).
const CATALOG_PAGE = 200;

const byName = (a, b) => a.name.localeCompare(b.name, Alpine.store('i18n').locale.replace('_', '-'));
const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

// Sort options of the lists overview (per user) and of the items of a list (per list, also by category).
const SORTS = ['manual', 'name_asc', 'name_desc', 'newest', 'oldest'];
const ITEM_SORTS = [...SORTS, 'category'];

Alpine.data('shoppinglist', () => ({
    route: { view: 'lists', id: null },
    // Name popup of «Neue Liste …», «Neuer Ort …», «Neuer Menüplan …» (<x-name-dialog>, name-dialog.js).
    ...nameDialog(),
    // Product dialog with the codes, scan results of keyboard scanners (product-codes-area.js).
    ...productCodesArea(),
    // Shopping scan «Einkauf» on the lists tab: scan button, keyboard-wedge scans (shopping-scan-area.js).
    ...shoppingScanArea(),
    // The ✕ of the search fields (<x-search-field>, search-field.js; `keyboardShown` set by watchKeyboard).
    ...searchFieldArea(),
    // Search inside one list or place: the magnifier left of the «+» opens a bar docked at the bottom (item-search.js).
    ...itemSearchArea(),
    // Shop (tag) for new items, chosen before typing; kept until changed.
    newItemStore: '',
    newProductName: '',
    showDone: false,
    editing: null,
    imageBusy: false,
    // Item being moved to another list (dialog).
    moving: null,
    // Product whose category is picked in the products view (dialog): { name, category }.
    pickingCategory: null,
    // Offer being added to a list (dialog, offers pool) and the list asked to merge into.
    addingOffer: null,
    offerMergeList: null,
    catalogSearch: '',
    catalogLimit: CATALOG_PAGE,
    catalogLoading: false,
    renamingDoc: null,
    newStore: { name: '', code: '' },
    storeFilters: JSON.parse(localStorage.getItem(STORE_FILTER_KEY) ?? '{}'),
    shareListId: null,
    // What is shared: 'lists' (shopping lists and places) or 'mealplans' (recipe week plans, Menüplan tab).
    shareKind: 'lists',
    shareEmail: '',
    shareError: null,
    // Household shares changed in the open share dialog, until the sync brings them: { id: shared }.
    shareHouseholds: {},
    busy: false,
    menu: null,
    // Where the back button of the settings leads (the list they were opened from).
    settingsBack: '#/',
    // Where the back button of the offers page leads (the planner or the offer settings).
    offersBack: '#/offer-settings',
    // Hashes visited in this tab, to make "back" go up in the structure (goBack).
    navStack: [],
    navReplacing: false,
    // Entries history.go() goes back (navigate), and the hash to open after that ({ hash, replace }, openTab).
    navPops: 0,
    navAfter: null,
    // The route was just opened: the lists/Vorrat tab lands in its remembered view (applyView).
    landing: true,
    // On-screen keyboard open (focused text field on a touch device): the tab bar hides (watchKeyboard).
    keyboardOpen: false,

    init() {
        this.watchKeyboard();
        // Keyboard-wedge scanners (scanner/wedge.js): a scan outside of a «Code» field opens its product.
        installWedge({ enabled: () => Alpine.store('prefs').scan_wedge !== false, isTextEntry });
        window.addEventListener('code-scanned', (event) => this.handleScan(event.detail.raw));
        const layers = closeLayersOnBack({ menuOpen: () => this.menu !== null, closeMenu: () => { this.menu = null; } });
        this.$watch('menu', (menu) => (menu ? layers.opened() : layers.closed()));
        // Another view (list, place, tab): the search of the previous one is gone.
        this.$watch(() => `${this.route.view}:${this.route.id}`, () => this.closeItemSearch());
        const parse = (event) => {
            this.trackNavigation(Boolean(event));
            if (this.navAfter) {
                // Back at the lists on the way to another tab or list (openTab): open it right away.
                const { hash, replace } = this.navAfter;
                this.navAfter = null;
                if (replace) {
                    this.navReplacing = true;
                    location.replace(hash);
                } else {
                    location.hash = hash;
                }
                return;
            }
            const { view, id } = routeOf(location.hash);
            // The settings (and «Aktionen», also opened from the planner) keep where they were opened from.
            if (['settings', 'offer-settings'].includes(view) && event) this.settingsBack = settingsBackFrom(new URL(event.oldURL).hash, this.settingsBack);
            // The offers page: back to the planner when opened from it («Alle ansehen»), else to the offer settings.
            if (view === 'offers' && event) this.offersBack = offersBackFrom(new URL(event.oldURL).hash, this.offersBack);
            // Former links (#/settings/offers of cached planner pages): replaced by the sub page.
            const redirect = redirectedHash(location.hash);
            if (redirect) {
                this.navReplacing = true;
                location.replace(redirect);
                return;
            }
            // Any other path means the service worker served the app shell offline.
            this.route = location.pathname === '/' ? { view, id } : { view: 'offline', id: null };
            this.landing = true;
            this.menu = null;
            this.catalogSearch = '';
            this.catalogLimit = CATALOG_PAGE;
            if (this.route.view === 'news') this.openNews(id);
            // The recipe app connection may have changed on another device or on the server.
            if (['settings', 'planner'].includes(this.route.view)) refreshUser();
        };
        window.addEventListener('hashchange', parse);
        parse();
        // Lists and Vorrat: the remembered view, the right tab for a list, the fallback when a list is gone.
        Alpine.effect(() => this.applyView());
        // While "News" is open, arriving ones are read too (and marked "New").
        this.$watch('$store.announcements.items', () => this.route.view === 'news' && Alpine.store('announcements').markAllRead());
    },

    // ---- data helpers

    get lists() {
        return Alpine.store('data').lists
            .filter((list) => !Alpine.store('undo').hidden(list.id))
            .sort(compareBy(Alpine.store('prefs').list_sort, byName, byName));
    },
    /** Lists of the overview: shopping lists only (the places of the Vorrat are in #/pantry). */
    get shownLists() {
        return shoppingLists(this.lists);
    },
    /** List or place shown in the lists or the Vorrat tab (route.id), null on other pages and for «Alle …». */
    get list() {
        if (!switcherTab(this.route.view) || !this.route.id) return null;

        return this.lists.find((list) => list.id === this.route.id) ?? null;
    },
    /** Lists items are bought on (not pantries), e.g. for offers, the planner and "Restock". */
    get shoppingLists() {
        return shoppingLists(this.lists);
    },
    /** The open list is a place of the Vorrat (pantry list): checked means used up, no shops. */
    get inPantry() {
        return isPantry(this.list);
    },
    /** Item of a place of the Vorrat (rows are shown in #/pantry, also when one place is shown). */
    itemInPantry(item) {
        return isPantry(Alpine.store('data').lists.find((list) => list.id === item?.shopping_list_id));
    },
    /** Shops and recipes shown in a row (none in a pantry, the item keeps them; pantry.js). */
    rowStores(item) {
        return rowStores(this.itemInPantry(item), item);
    },
    rowRecipes(item) {
        return rowRecipes(this.itemInPantry(item), item);
    },
    /** Label of the checkbox of a row: amount and name, in a pantry "used up". */
    checkLabel(item) {
        const name = [this.amount(item), item.name].filter(Boolean).join(' ');

        return this.itemInPantry(item) ? this.$t('Used up: :name', { name }) : name;
    },
    get shareList() {
        if (this.shareKind === 'mealplans') return Alpine.store('data').mealplans.find((plan) => plan.id === this.shareListId) ?? null;

        return this.lists.find((list) => list.id === this.shareListId) ?? null;
    },
    itemsOf(listId) {
        const sort = Alpine.store('data').lists.find((list) => list.id === listId)?.item_sort ?? 'manual';

        const items = Alpine.store('data').items
            .filter((item) => item.shopping_list_id === listId && !Alpine.store('undo').hidden(item.id))
            .sort(compareBy(sort, byName, byId));

        return sort === 'category' ? sortByCategory(items, categoryOf, this.categoryOrder) : items;
    },
    openCount(listId) {
        return this.itemsOf(listId).filter((item) => !item.done).length;
    },
    get openItems() {
        return this.itemsOf(this.route.id).filter((item) => !item.done);
    },
    get doneItems() {
        return this.itemsOf(this.route.id).filter((item) => item.done);
    },
    get unitNames() {
        const units = Alpine.store('data').units.filter((unit) => !Alpine.store('undo').hidden(unit.id));
        // Defaults for guests and the first start, the public units arrive with the sync.
        const defaults = units.some((unit) => unit.is_public) ? [] : DEFAULT_UNITS;

        return [...new Set([...defaults, ...units.map((unit) => unit.name)])];
    },

    /**
     * Shops (standard ones first). Items keep their tags: the code, or the name if there is none.
     */
    get stores() {
        const stores = Alpine.store('data').stores.filter((store) => !Alpine.store('undo').hidden(store.id));

        return [...(stores.some((store) => store.is_public) ? [] : DEFAULT_STORES), ...stores]
            .sort((a, b) => Number(b.is_public) - Number(a.is_public) || byName(a, b));
    },
    /** Country of the shop choice: the user's setting, otherwise the device's. */
    get country() {
        return Alpine.store('prefs').country || deviceCountry();
    },
    /** Shops offered in the edit dialog: own ones and the standard shops of the country the user has not hidden. */
    get choosableStores() {
        return this.stores.filter((store) => !store.is_public || (inCountry(store, this.country) && !this.storeHidden(store)));
    },
    /** Shops for new items: the choosable ones, most used first. */
    get quickStores() {
        const usage = storeUsage(Alpine.store('data').items);
        const score = (store) => usage.get(normalizeName(this.storeTag(store))) ?? 0;

        return [...this.choosableStores].sort((a, b) => score(b) - score(a) || byName(a, b));
    },
    storeTag(store) {
        return store.code || store.name;
    },
    /** Shop of a tag on an item: by code, otherwise by name (also a shop that got a code later). */
    storeByTag(tag) {
        if (!tag) return null;

        return this.stores.find((store) => store.code && sameName(store.code, tag))
            ?? this.stores.find((store) => sameName(store.name, tag)) ?? null;
    },
    // Hidden standard shops are kept by tag (older settings: the code, which is the tag).
    storeHidden(store) {
        return (Alpine.store('prefs').hidden_stores ?? []).includes(this.storeTag(store));
    },
    toggleStoreHidden(store) {
        const hidden = Alpine.store('prefs').hidden_stores ?? [];
        const tag = this.storeTag(store);
        Alpine.store('prefs').set('hidden_stores', hidden.includes(tag) ? hidden.filter((each) => each !== tag) : [...hidden, tag]);
    },
    /** Icon URL of a shop tag on an item, null if the shop has none (the badge shows the tag). */
    storeIcon(tag) {
        return storeIconUrl(this.storeByTag(tag));
    },
    storeIconUrl(store) {
        return storeIconUrl(store);
    },
    /** Full name of a shop tag (tooltip of the badge), the tag itself if unknown. */
    storeLabel(tag) {
        return this.storeByTag(tag)?.name ?? tag ?? '';
    },
    /** Shops with regional offers (tag => region key => name, from /me) for the settings section «Offers» (offerSettings). */
    get shopRegions() {
        return Alpine.store('sync').user?.regions ?? {};
    },

    /**
     * Products, units or shops view (route.view), filtered by the search: own entries can be
     * renamed and deleted, public ones are read-only.
     */
    get catalog() {
        const collection = this.route.view;
        if (!['products', 'units', 'stores'].includes(collection)) return [];
        const search = normalizeName(this.catalogSearch);
        let entries = collection === 'stores'
            // Standard shops of other countries are not listed (country in the settings).
            ? this.stores.filter((store) => !store.is_public || inCountry(store, this.country))
            : Alpine.store('data')[collection].filter((entry) => !Alpine.store('undo').hidden(entry.id));
        // Products: also the names that only have codes (a household member's product, «Codes ohne Produkt»).
        if (collection === 'products') {
            const codes = Alpine.store('data').productcodes.filter((code) => !Alpine.store('undo').hidden(code.id));
            entries = [...withOwnImages(entries), ...codeOnlyProducts(codes, entries)];
        }
        if (collection === 'units' && !entries.some((entry) => entry.is_public)) {
            entries = [...DEFAULT_UNITS.map((name) => ({ id: `default:${name}`, name, is_public: true })), ...entries];
        }

        // Products also by their codes (4+ digits of a GTIN, or the exact text of another code), standard codes included.
        const coded = collection === 'products'
            ? namesWithCode([...Alpine.store('data').productcodes, ...Alpine.store('data').standardcodes.map((row) => ({ ...row, kind: 'gtin' }))], this.catalogSearch)
            : null;

        return entries
            .filter((entry) => !search || normalizeName(entry.name).includes(search) || normalizeName(entry.code).startsWith(search)
                || Boolean(coded?.has(normalizeName(entry.name))))
            .sort((a, b) => Number(a.is_public) - Number(b.is_public) || byName(a, b));
    },
    /**
     * Renders the next rows; the spinner is painted first, rendering 200 rows blocks for a moment.
     */
    showMoreCatalog() {
        if (this.catalogLoading) return;
        this.catalogLoading = true;
        requestAnimationFrame(() => setTimeout(() => {
            this.catalogLimit += CATALOG_PAGE;
            this.$nextTick(() => { this.catalogLoading = false; });
        }));
    },
    get shownCatalog() {
        return this.catalog.slice(0, this.catalogLimit);
    },
    /**
     * Week planner with AI: configured on the server, needs a verified account.
     */
    get assistantEnabled() {
        return Boolean(Alpine.store('sync').user?.assistant && Alpine.store('sync').user?.verified);
    },

    get recipeApp() {
        return Alpine.store('sync').user?.recipes ?? null;
    },

    async disconnectRecipes() {
        if (!confirm(this.$t('Disconnect from :name?', { name: this.recipeApp.name }))) return;
        await this.online(async () => {
            await api.delete('/recipes/connection');
            Alpine.store('sync').user = await api.get('/me');
        });
    },

    /**
     * Items from the planner: into an existing list or a new one.
     *
     * @returns {Promise<string>} list id
     */
    /**
     * Open items of a list the planned items could be merged into (same product and unit), by planned item index.
     *
     * @returns {Map<number, object>}
     */
    plannedMerges(listId, items) {
        const open = listId ? this.itemsOf(listId).filter((item) => !item.done) : [];
        const merges = new Map();
        items.forEach((item, index) => {
            const existing = open.find((each) => sameName(each.name, item.name) && mergedAmount(each, item) !== null);
            if (existing) merges.set(index, existing);
        });

        return merges;
    },

    /**
     * Adds the planned items to a list (new one without target). With `merge`, items already open
     * on the list with the same unit (or g/kg, ml/dl/l) get the amount added and the recipes and shops of both.
     */
    async addPlannedItems(target, name, items, merge = false) {
        const listId = target || await this.insertList(name);
        const merges = merge ? this.plannedMerges(target, items) : new Map();
        let position = nextPosition(this.itemsOf(listId)) ?? 0;
        for (const [index, item] of items.entries()) {
            const recipes = plainRecipes(item.recipes);
            const existing = merges.get(index);
            if (existing) {
                const note = [existing.note, item.note].filter(Boolean);
                await (await db.items.findOne(existing.id).exec())?.incrementalPatch({
                    amount: item.amount == null && existing.amount == null ? null : mergedAmount(existing, item),
                    unit: existing.unit ?? item.unit ?? null,
                    stores: [...new Set([...(existing.stores ?? []), ...(item.stores ?? [])])],
                    recipes: joinRecipes(existing.recipes, recipes),
                    note: [...new Set(note)].join('\n').slice(0, 255) || null,
                });
                continue;
            }
            await db.items.insert({
                id: uuid7(),
                shopping_list_id: listId,
                name: item.name,
                amount: item.amount ?? null,
                unit: item.unit ?? null,
                stores: [...(item.stores ?? [])],
                note: item.note ?? null,
                recipes,
                image: ownProduct(item.name)?.image ?? null,
                position: position++,
                creator_email: Alpine.store('sync').user?.email ?? null,
            });
            await remember('products', item.name);
        }

        return listId;
    },

    get loggedIn() {
        return Alpine.store('sync').user !== null;
    },
    amount(item) {
        return [formatAmount(item.amount, Alpine.store('i18n').locale), item.unit].filter(Boolean).join(' ');
    },

    // ---- context menu (hover "…" on desktop) and swipe actions share these definitions

    /** Actions of a list (rows of «Alle Listen», the «…» of a place in «Alle Orte» and of the view switchers; list-actions.js). */
    listActions(list) {
        const actions = {
            // The rename dialog (name, kind): «Umbenennen» like the Menüplan's plans.
            edit: () => ({ label: this.$t('Rename'), icon: 'edit', run: () => this.openRename(list, 'lists') }),
            share: () => ({ label: this.$t('Share'), icon: 'share', online: true, run: () => this.openShare(list.id) }),
            leave: () => ({ label: this.$t('Leave list'), icon: 'leave', danger: true, online: true, run: () => this.leaveList(list.id) }),
            delete: () => ({ label: this.$t('Delete'), icon: 'delete', danger: true, run: () => this.deleteList(list.id) }),
        };

        return listActionIds(list, { loggedIn: this.loggedIn }).map((id) => actions[id]());
    },

    itemActions(item) {
        return [
            // Items of the Vorrat: "Restock" is handled by the Vorrat area (pantry-area.js).
            ...(this.itemInPantry(item) ? [{ label: this.$t('Restock'), icon: 'restock', run: () => requestRestock(item) }] : []),
            { label: this.$t('Edit'), icon: 'edit', run: () => this.edit(item) },
            ...(this.lists.length > 1 ? [{ label: this.$t('Move to list'), icon: 'move', run: () => this.openMove(item) }] : []),
            { label: this.$t('Delete'), icon: 'delete', danger: true, run: () => this.deleteItem(item) },
        ];
    },

    catalogActions(entry) {
        const collection = this.route.view;

        // Products: the product dialog (name and codes); deleting takes the own codes along.
        if (collection === 'products') {
            return [
                { label: this.$t('Edit'), icon: 'edit', run: () => this.openProduct(entry) },
                { label: this.$t('Delete'), icon: 'delete', danger: true, run: () => this.deleteProductWithCodes(entry) },
            ];
        }

        return [
            { label: collection === 'stores' ? this.$t('Edit') : this.$t('Rename'), icon: 'edit', run: () => this.openRename(entry, collection) },
            { label: this.$t('Delete'), icon: 'delete', danger: true, run: () => this.deleteCatalogEntry(entry, collection) },
        ];
    },

    /** Keeps navStack in step with the browser history (push, back, or replaced entry; navigation.js `nextStack`). */
    trackNavigation(changed) {
        this.navStack = nextStack(this.navStack, location.hash || '#/', { changed, replacing: this.navReplacing, pops: this.navPops });
        this.navReplacing = false;
        this.navPops = 0;
    },

    /**
     * Opens a hash: an earlier entry of the history is reached by going back (so the back
     * gesture does not return to the pages in between), otherwise it is pushed, or with
     * `replace` replaces the current entry. `trail`: entries pushed before the target
     * (e.g. pages skipped when jumping forward).
     */
    navigate(target, { replace = false, trail = [] } = {}) {
        const index = this.navStack.lastIndexOf(target);
        if (index !== -1 && index < this.navStack.length - 1) {
            this.navPops = this.navStack.length - 1 - index;
            history.go(-this.navPops);
            return;
        }
        if (target === (location.hash || '#/')) return;
        if (replace) {
            this.navReplacing = true;
            location.replace(target);
            return;
        }
        for (const hash of trail) {
            history.pushState(null, '', hash);
            this.navStack.push(hash);
        }
        location.hash = target;
    },

    /** Replaces the current history entry (no new entry: views of a tab, fallbacks). */
    replaceHash(target) {
        if (target === (location.hash || '#/')) return;
        this.navReplacing = true;
        location.replace(target);
    },

    /**
     * Opens a tab or a view of a tab (navigation.js `tabStep`): within a tab the view replaces the entry, other
     * tabs go via the lists entry, so back from there always leads to the lists and then out of the app
     * instead of through all tabs and views visited.
     */
    openFromLists(target) {
        const { pops, then } = tabStep(this.navStack, target);
        if (pops) {
            this.navAfter = then;
            this.navPops = pops;
            history.go(-pops);
            return;
        }
        if (!then) return;
        if (then.replace) this.replaceHash(then.hash);
        else location.hash = then.hash;
    },

    // ---- views of the lists and the Vorrat tab (switcher on top, navigation.js `viewTarget`)

    /**
     * Lands the lists/Vorrat tab in its remembered view, moves a list into its tab (shopping list or place),
     * falls back to «Alle …» when the shown list is gone, and remembers the shown one. Runs as an effect.
     */
    applyView() {
        const data = Alpine.store('data');
        const { route } = this;
        if (!data.loaded || !switcherTab(route.view)) return;
        const landing = this.landing;
        this.landing = false;
        const { replace, remember } = viewTarget(route, {
            lists: this.lists,
            listView: localStorage.getItem(LIST_VIEW_KEY),
            pantryView: localStorage.getItem(PANTRY_VIEW_KEY),
            settled: !['starting', 'syncing'].includes(Alpine.store('sync').status),
            landing,
        });
        if (remember) this.rememberView(remember.tab, remember.value);
        if (replace) this.replaceHash(replace);
    },

    rememberView(tab, value) {
        localStorage.setItem(tab === 'pantry' ? PANTRY_VIEW_KEY : LIST_VIEW_KEY, value);
    },

    /**
     * Switcher: shows a list/place (`id`) or ALL in its tab and remembers it (replaces the tab's history entry). From a
     * manage page («Listen verwalten») it goes back to the tab's entry first and replaces that (`tabStep`).
     */
    chooseView(tab, id) {
        this.rememberView(tab, id || ALL);
        const target = viewHash(tab, id === ALL ? null : id);
        if (manageTab(this.route.view)) this.openFromLists(target);
        else this.replaceHash(target);
    },

    /** View of the lists or the Vorrat tab shown now: a list/place id or ALL. */
    viewOf(tab) {
        return switcherTab(this.route.view) === tab && this.route.id ? this.route.id : ALL;
    },

    /** Options of the lists switcher: «Alle Listen» and every shopping list with its open count. */
    get listViewOptions() {
        return [
            { value: ALL, label: this.$t('All lists') },
            ...this.shownLists.map((list) => ({ value: list.id, label: `${list.name} (${this.openCount(list.id)})` })),
        ];
    },

    /** «Neue Liste …» (switcher, «Listen verwalten», empty «Alle Listen»): the name popup; the new list is selected. */
    startNewList() {
        this.askName({
            title: this.$t('New list'),
            label: this.$t('Name'),
            placeholder: this.$t('e.g. Groceries'),
            submitLabel: this.$t('Create'),
            submit: (name) => this.createList(name),
        });
    },

    /** «Neuer Ort …» (Vorrat switcher, «Orte verwalten», empty «Alle Orte»): the name popup; the new place is selected. */
    startNewPlace() {
        this.askName({
            title: this.$t('New place'),
            label: this.$t('Name'),
            placeholder: this.$t('e.g. fridge, freezer or cellar'),
            submitLabel: this.$t('Create'),
            submit: async (name) => {
                const id = await this.insertList(name, 'pantry');
                await this.whenListed(id);
                this.chooseView('pantry', id);
            },
        });
    },

    // ---- manage pages: «Listen verwalten» (#/lists/manage), «Orte verwalten» (#/pantry/manage)

    /** The «…» of «Alle Listen» / «Alle Orte»: only «Listen verwalten» / «Orte verwalten». */
    allMenu(tab) {
        return [{ label: tab === 'pantry' ? this.$t('Manage places') : this.$t('Manage lists'), icon: 'manage', run: () => this.afterLayer(() => this.navigate(manageHash(tab))) }];
    },

    /** Tab of the manage page shown (`lists`, `pantry`), null on other pages. */
    get manageTab() {
        return manageTab(this.route.view);
    },

    /** Rows of the manage page: the shopping lists or the places, in the user's list order. */
    get manageEntries() {
        if (this.manageTab === 'pantry') return pantryLists(this.lists);

        return this.manageTab === 'lists' ? this.shownLists : [];
    },

    /** Line below the switcher of a shared list or place: by whom (members) or with whom (owner), else ''. */
    sharedLine(list) {
        if (!list) return '';
        if (list.is_owner === false) {
            return list.households?.length
                ? this.$t('Shared by :email via :household', { email: list.owner_email ?? '', household: list.households.map((household) => household.name).join(', ') })
                : this.$t('Shared by :email', { email: list.owner_email ?? '' });
        }
        const names = [...(list.households ?? []).map((household) => household.name), ...(list.members ?? [])];

        return names.length ? this.$t('Shared with :emails', { emails: names.join(', ') }) : '';
    },

    /** Resolves once a list just created is in the local data (the switcher then finds it), at most 2 s. */
    whenListed(id) {
        return new Promise((resolve) => {
            const started = Date.now();
            const check = () => {
                if (Alpine.store('data').lists.some((list) => list.id === id) || Date.now() - started > 2000) resolve();
                else setTimeout(check, 20);
            };
            check();
        });
    },

    // ---- overview tabs: lists and Vorrat, with the assistant also week planner and recipes (navigation.js)

    get tab() {
        const { assistant, account } = this.tabAccess;

        return tabOf(this.route.view, assistant, account);
    },

    /** Assistant/account for the tab bar: /me, or before it answers the flags cached on the device (tabState). */
    get tabAccess() {
        const sync = Alpine.store('sync');

        return tabState(sync.user, sync.status, sync.tabFlags, localStorage.getItem(OWNER_KEY));
    },

    /** Logged in and verified: the recipe week plan (Menüplan tab) syncs and can be shared, also without the assistant. */
    get accountReady() {
        return Boolean(Alpine.store('sync').user?.verified);
    },

    get showTabs() {
        return this.tab !== null;
    },

    /** The floating tab bar at the bottom: on tab pages, hidden while the on-screen keyboard is open. */
    get showTabBar() {
        return this.showTabs && !this.keyboardOpen;
    },

    /**
     * Watches the focus and the visual viewport: a focused text field on a touch device (or a visual viewport
     * clearly lower than the window) means the on-screen keyboard is open (tab-bar.js `keyboardOpen`); the search
     * fields' ✕ hides only while it is really shown (`keyboardShown`: focused and the viewport shrunk; a field just
     * focused on a touch device counts until the viewport shrank or a second passed).
     */
    watchKeyboard() {
        const coarse = window.matchMedia?.('(pointer: coarse)');
        let settled = true;
        let settleTimer = null;
        const update = () => {
            const state = {
                textFocused: isTextEntry(document.activeElement),
                coarse: Boolean(coarse?.matches),
                viewportHeight: window.visualViewport?.height ?? null,
                windowHeight: window.innerHeight,
            };
            // Measured once the keyboard has taken its room (Android resizes in steps while it slides in).
            if (viewportShrunk(state.viewportHeight, state.windowHeight)) settled = true;
            this.keyboardOpen = keyboardOpen(state);
            this.keyboardShown = keyboardShown({ ...state, settled });
        };
        document.addEventListener('focusin', () => {
            settled = false;
            clearTimeout(settleTimer);
            settleTimer = setTimeout(() => {
                settled = true;
                update();
            }, 1000);
            update();
        });
        // After focusout the focus may move to the next field: decide once it has moved.
        document.addEventListener('focusout', () => setTimeout(update, 0));
        window.visualViewport?.addEventListener('resize', update);
        window.addEventListener('resize', update);
    },

    get tabs() {
        const { assistant, account } = this.tabAccess;

        return shownTabs(assistant, account);
    },

    /**
     * Tabs are siblings: from the lists a tab is pushed, between other tabs it goes via the lists; the tab bar
     * does nothing on the current tab. A view of a tab (`#/list/<id>`, e.g. from the Menüplan) opens in its tab.
     */
    openTab(target) {
        const { view, id } = routeOf(target);
        if (!id && (switcherTab(view) ?? view) === this.tab) return;
        this.openFromLists(target);
    },

    /**
     * Back button: up in the structure (backLink). If that is the previous history entry, go
     * back in the history, otherwise replace the current entry, so the system back gesture
     * does not return to the page just left.
     */
    goBack(target = this.backLink) {
        if (this.navStack.at(-2) === target) {
            history.back();
            return;
        }
        this.navReplacing = true;
        location.replace(target);
    },

    /** Up in the structure (pages that are no tab): settings to where they were opened from, others to the lists. */
    get backLink() {
        return backLinkFor(this.route.view, { settingsBack: this.settingsBack, offersBack: this.offersBack });
    },

    openMenu(target, actions) {
        const rect = target.getBoundingClientRect();
        const below = rect.bottom + 48 * actions.length + 16 < window.innerHeight;
        this.menu = {
            actions,
            style: `right: ${window.innerWidth - rect.right}px; ${below ? `top: ${rect.bottom + 4}px` : `bottom: ${window.innerHeight - rect.top + 4}px`}`,
        };
        this.$nextTick(() => this.$refs.menu?.querySelector('button')?.focus());
    },

    runMenu(action) {
        this.menu = null;
        action.run();
    },

    // ---- lists

    /** New shopping list named in the popup (places are created by `startNewPlace`). */
    async createList(name) {
        if (!name) return;
        const id = await this.insertList(name, 'shopping');
        // The new list becomes the view of the lists tab (switcher).
        await this.whenListed(id);
        this.chooseView('lists', id);
    },

    /** New own list (shopping or pantry) at the end of the lists, returns its id. */
    async insertList(name, kind = 'shopping') {
        const id = uuid7();
        await db.lists.insert({
            id, name, kind, owner_email: Alpine.store('sync').user?.email ?? null, is_owner: true, members: [], position: nextPosition(this.lists),
        });

        return id;
    },

    /**
     * Rename dialog for lists (overview), products, units and shops (with code).
     */
    openRename(doc, collection) {
        this.renamingDoc = {
            collection, id: doc.id, name: doc.name, code: doc.code ?? null, icon: doc.icon ?? null,
            // The kind of a list is changed by its owner only (the server keeps it for members).
            kind: collection === 'lists' && doc.is_owner !== false ? doc.kind ?? 'shopping' : null,
        };
        this.$nextTick(() => this.$refs.renameDialog.showModal());
    },

    async saveRename() {
        const { collection, id } = this.renamingDoc;
        const name = this.renamingDoc.name.trim();
        if (collection === 'stores') {
            if (await this.saveStore(this.renamingDoc)) this.$refs.renameDialog.close();
            return;
        }
        const doc = name ? await db[collection].findOne(id).exec() : null;
        // Product or unit renamed to an existing one: keep that one instead of a duplicate.
        const duplicate = collection !== 'lists' && Alpine.store('data')[collection].some((entry) => entry.id !== id
            && !Alpine.store('undo').hidden(entry.id) && sameName(entry.name, name));
        // A renamed product keeps its codes (they point to the name).
        if (collection === 'products' && doc) await renameProductCodes(doc.name, name);
        if (duplicate) await doc?.remove();
        else await doc?.incrementalPatch(this.renamingDoc.kind ? { name, kind: this.renamingDoc.kind } : { name });
        this.$refs.renameDialog.close();
    },

    /** The shown list or place goes: its tab shows «Alle Listen» / «Alle Orte». */
    leaveView(id) {
        const tab = switcherTab(this.route.view);
        if (!tab || this.route.id !== id) return;
        this.afterLayer(() => this.chooseView(tab, ALL));
    },

    /**
     * Runs `then` once the history entry of the «…» menu (layers.js) is gone; right away without one. Navigating from
     * the menu at once would push/replace on top of that entry and leave it in the history (back would need two steps).
     */
    afterLayer(then) {
        if (history.state?.layer) window.addEventListener('popstate', () => setTimeout(then), { once: true });
        else then();
    },

    deleteList(id = this.route.id) {
        this.leaveView(id);
        Alpine.store('undo').schedule(id, this.$t('List deleted'), async () => {
            await (await db.lists.findOne(id).exec())?.remove();
        });
    },

    async leaveList(id = this.route.id) {
        if (!this.requireOnline()) return;
        if (!confirm(this.$t('Leave this list?'))) return;
        await this.online(async () => {
            await api.delete(`/lists/${id}/members/${encodeURIComponent(Alpine.store('sync').user.email)}`);
            replication?.resync();
            this.leaveView(id);
        });
    },

    // ---- items

    /**
     * New item at the end of any list (Vorrat area, restock): no shops, notes or recipes unless
     * given, the photo of the own product of the name. Returns its id.
     */
    async insertItemInto(listId, fields) {
        const id = uuid7();
        await db.items.insert({
            id,
            shopping_list_id: listId,
            amount: null,
            unit: null,
            note: null,
            stores: [],
            recipes: [],
            image: ownProduct(fields.name)?.image ?? null,
            position: nextPosition(this.itemsOf(listId)),
            creator_email: Alpine.store('sync').user?.email ?? null,
            ...fields,
        });
        await remember('products', fields.name);

        return id;
    },

    /** A unit confirmed as new in the voice preview («Als neue Einheit anlegen»): an own unit, unless it exists. */
    async rememberUnit(name) {
        const clean = String(name ?? '').trim().slice(0, 30);
        if (clean) await remember('units', clean);
    },

    async patchItem(id, patch) {
        await (await db.items.findOne(id).exec())?.incrementalPatch(patch);
    },

    async removeItems(ids) {
        await db.items.bulkRemove(ids);
    },

    /** The item as stored now (plain), null when gone: the Inventur reads it right before writing and undoing. */
    async findItem(id) {
        return (await db.items.findOne(id).exec())?.toJSON() ?? null;
    },

    /** Removes a list created by the Inventur for its restock copies again while unused (own, unshared, no other items). */
    async removeUnusedList(id, removedIds = []) {
        const list = await db.lists.findOne(id).exec();
        if (!list) return;
        const items = (await db.items.find({ selector: { shopping_list_id: id } }).exec()).map((doc) => doc.toJSON());
        if (listUnused(list.toJSON(), items, removedIds)) await list.remove();
    },

    // ---- shops (own ones: name + optional code, the items keep the tag)

    /**
     * Error message if the shop cannot be saved like this, otherwise null. Names and codes
     * must not collide, because both can be the tag on an item.
     */
    storeError(id, name, code) {
        if (!name) return this.$t('The name is required.');
        const others = this.stores.filter((store) => store.id !== id);
        if (others.some((store) => sameName(store.name, name) || (store.code && sameName(store.code, name)))) {
            return this.$t('A shop with this name already exists.');
        }
        if (code && others.some((store) => sameName(store.name, code) || (store.code && sameName(store.code, code)))) {
            return this.$t('The code :code is already used.', { code });
        }

        return null;
    },

    // ---- own products: add, export and import (CSV with one column "name")

    async createProduct() {
        const name = this.newProductName.trim().replace(/\s+/g, ' ');
        if (!name) return;
        if (Alpine.store('data').products.some((product) => !Alpine.store('undo').hidden(product.id) && sameName(product.name, name))) {
            return Alpine.store('notice').show(this.$t('“:name” already exists.', { name }));
        }
        await db.products.insert({ id: uuid7(), name });
        this.newProductName = '';
    },

    get ownProducts() {
        return Alpine.store('data').products.filter((product) => !product.is_public && !Alpine.store('undo').hidden(product.id));
    },

    exportProducts() {
        const names = this.ownProducts.map((product) => product.name).sort((a, b) => a.localeCompare(b));
        const csv = ['name', ...names.map(csvValue)].join('\r\n');
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' }));
        link.download = `${this.$t('products')}-${new Date().toISOString().slice(0, 10)}.csv`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    },

    /**
     * Imports product names from a CSV file. "replace" deletes the own products first (with
     * their photos), "add" only adds the missing ones. Names of standard products are skipped.
     */
    async importProducts(event, mode) {
        const file = event.target.files[0];
        event.target.value = '';
        if (!file) return;
        const names = csvFirstColumn(await file.text()).map((name) => name.slice(0, 255));
        if (!names.length) return Alpine.store('notice').show(this.$t('The file contains no products.'));
        const own = this.ownProducts;
        if (mode === 'replace' && !confirm(this.$t('Delete your :count own products (with their photos) and import :new?', { count: own.length, new: names.length }))) return;

        if (mode === 'replace') await db.products.bulkRemove(own.map((product) => product.id));
        const known = Alpine.store('data').products
            .filter((product) => product.is_public || (mode !== 'replace' && !Alpine.store('undo').hidden(product.id)));
        const added = [];
        for (const name of names) {
            if (![...known, ...added].some((product) => sameName(product.name, name))) added.push({ id: uuid7(), name });
        }
        if (added.length) await db.products.bulkInsert(added);
        Alpine.store('notice').show(this.$t(':added of :total products imported (the others already exist).', { added: added.length, total: names.length }));
    },

    async createStore() {
        const name = this.newStore.name.trim();
        const code = this.newStore.code.trim() || null;
        const error = this.storeError(null, name, code);
        if (error) return Alpine.store('notice').show(error);
        await db.stores.insert({ id: uuid7(), name, code });
        this.newStore = { name: '', code: '' };
    },

    /**
     * Changes name and code of an own shop; the items with its old tag get the new one.
     */
    async saveStore({ id, name, code, icon = null }) {
        name = name.trim();
        code = (code ?? '').trim() || null;
        const error = this.storeError(id, name, code);
        if (error) {
            Alpine.store('notice').show(error);
            return false;
        }
        const doc = await db.stores.findOne(id).exec();
        if (!doc) return true;
        const old = this.storeTag(doc);
        await doc.incrementalPatch({ name, code, icon });
        const tag = code || name;
        if (old !== tag) {
            await retagProductCodes(old, tag);
            const items = Alpine.store('data').items.filter((item) => item.stores?.includes(old));
            const docs = await db.items.findByIds(items.map((item) => item.id)).exec();
            await Promise.all([...docs.values()].map((item) => item.incrementalPatch({
                stores: [...new Set(item.stores.map((each) => (each === old ? tag : each)))],
            })));
        }

        return true;
    },

    /**
     * Shop typed in the edit dialog: a code or name of a known shop, otherwise a new own
     * shop without code. Returns the tag for the item.
     */
    async storeTagFor(text) {
        text = text?.trim();
        if (!text) return null;
        const known = this.storeByTag(text);
        if (known) return this.storeTag(known);
        await db.stores.insert({ id: uuid7(), name: text.slice(0, 255), code: null });

        return text.slice(0, 255);
    },

    /** Own image as icon of a shop (rename dialog), kept small inside the shop document. */
    async pickStoreIcon(event) {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file || !this.renamingDoc) return;
        try {
            this.renamingDoc.icon = await shrinkIcon(file);
        } catch {
            Alpine.store('notice').show(this.$t('The image could not be read.'));
        }
    },

    /** Shops picked in the edit dialog (chips). */
    addEditingStore(tag) {
        if (tag && !this.editing.stores.some((each) => sameName(each, tag))) this.editing.stores = [...this.editing.stores, tag];
        this.editing.storeText = '';
    },
    async addTypedStore() {
        this.addEditingStore(await this.storeTagFor(this.editing.storeText));
    },
    removeEditingStore(tag) {
        this.editing.stores = this.editing.stores.filter((each) => each !== tag);
    },
    /** Shop suggestions of the edit dialog: without the picked ones. */
    get editingStoreChoices() {
        const picked = this.editing?.stores ?? [];

        return this.choosableStores.filter((store) => !picked.some((tag) => this.storeByTag(tag)?.id === store.id));
    },

    // ---- filter by shop (per list, on this device)

    /** Tags of the shops on the open items of the list, in the order of the shop list. */
    get listStoreTags() {
        if (this.inPantry) return [];
        const tags = [...new Set(this.openItems.flatMap((item) => item.stores ?? []))];
        const order = (tag) => {
            const index = this.stores.findIndex((store) => store.id === this.storeByTag(tag)?.id);
            return index === -1 ? Infinity : index;
        };

        return tags.sort((a, b) => order(a) - order(b) || a.localeCompare(b));
    },
    get storeFilter() {
        return (this.storeFilters[this.route.id] ?? []).filter((tag) => this.listStoreTags.includes(tag));
    },
    toggleStoreFilter(tag) {
        const current = this.storeFilter;
        const next = current.includes(tag) ? current.filter((each) => each !== tag) : [...current, tag];
        this.storeFilters = { ...this.storeFilters, [this.route.id]: next };
        localStorage.setItem(STORE_FILTER_KEY, JSON.stringify(this.storeFilters));
    },
    clearStoreFilter() {
        this.storeFilters = { ...this.storeFilters, [this.route.id]: [] };
        localStorage.setItem(STORE_FILTER_KEY, JSON.stringify(this.storeFilters));
    },
    /** Open items shown: with a filter only those of the chosen shops and those without a shop. */
    get shownOpenItems() {
        const filter = this.storeFilter;
        const open = this.searchedItems(this.openItems);
        if (!filter.length) return open;

        return open.filter((item) => !item.stores?.length || item.stores.some((tag) => filter.includes(tag)));
    },
    /** Done items shown: all of them, or the matches of the search (item-search.js). */
    get shownDoneItems() {
        return this.searchedItems(this.doneItems);
    },
    /** Shown open items under category headings when sorted by category, otherwise one group without heading. */
    get shownOpenGroups() {
        return this.openGroupsOf(this.shownOpenItems);
    },
    /** Open items of the shown list or place under category headings when sorted by category, otherwise one group. */
    openGroupsOf(items) {
        if (this.itemSort !== 'category') return [{ key: null, items }];

        return groupByCategory(items, categoryOf, this.categoryOrder);
    },

    // ---- product categories (sorting by category; resources/js/categories.js)

    /** Category keys in the user's order (preferences.category_order, missing ones in the default order). */
    get categoryOrder() {
        return categoryOrder(Alpine.store('prefs').category_order);
    },
    categoryLabel(key) {
        return this.$t(CATEGORY_LABELS[key] ?? CATEGORY_LABELS.other);
    },
    /** Category of a product name: its product's, otherwise guessed from the name (offline, local products). */
    categoryOf(name) {
        return categoryOf(name);
    },
    moveCategory(key, step) {
        Alpine.store('prefs').set('category_order', moveCategory(this.categoryOrder, key, step));
    },
    resetCategoryOrder() {
        Alpine.store('prefs').set('category_order', []);
    },

    /**
     * Sets the category of a product name for all lists: an own product gets it, otherwise an own
     * product is created (for a standard product an own copy, like the one carrying a photo).
     * Back to the standard category, an own copy without photo is removed again.
     */
    async setProductCategory(name, category) {
        name = name.trim();
        if (!name) return;
        const own = ownProduct(name);
        const standard = Alpine.store('data').products.find((product) => product.is_public && sameName(product.name, name));
        const standardCategory = standard && standard.category === category;
        if (own) {
            const doc = await db.products.findOne(own.id).exec();
            if (standardCategory && !own.image) await doc?.remove();
            else await doc?.incrementalPatch({ category: standardCategory ? null : category });
            return;
        }
        if (standardCategory) return;
        await db.products.insert({ id: uuid7(), name: standard?.name ?? name.slice(0, 255), category });
    },

    /** Category picker of the products view. */
    openCategoryPicker(entry) {
        this.pickingCategory = { name: entry.name, category: categoryOf(entry.name) };
        this.$nextTick(() => this.$refs.categoryDialog.showModal());
    },
    async pickCategory(category) {
        const { name } = this.pickingCategory;
        this.$refs.categoryDialog.close();
        await this.setProductCategory(name, category);
    },

    async toggle(item) {
        const before = { ...item };
        await (await db.items.findOne(item.id).exec())?.incrementalPatch({ done: !before.done });
        // Shopping lists («Alle Listen» and a list): ticked off → «<name> erledigt.» with «In den Vorrat» and «Rückgängig».
        if (['lists', 'list'].includes(this.route.view) && !this.itemInPantry(before)) {
            this.checkoffHint(before);
            return;
        }
        // Vorrat: ticked as used up → «<name> aufgebraucht.» with «Nachkaufen» and «Rückgängig» (pantry-hint.js).
        if (this.route.view !== 'pantry' || !this.itemInPantry(before)) return;
        const undo = Alpine.store('undo');
        if (!showsUsedUpHint({ wasDone: before.done, inPantry: true })) {
            dismissUsedUpHint(undo, before.id);
            return;
        }
        showUsedUpHint(undo, before, {
            message: this.$t(':name used up.', { name: before.name }),
            restockLabel: this.$t('Restock'),
            // The one restock path (row action): last used or only shopping list, else the dialog; undoable.
            restock: () => requestRestock({ ...before, done: true }),
            untick: async () => (await db.items.findOne(before.id).exec())?.incrementalPatch({ done: false }),
        });
    },

    /**
     * «Erledigt» hint of the shopping lists (checkoff-hint.js): ticking off shows it (several ticks in a row are one
     * group), unticking takes the item out again. «In den Vorrat» = pantry-area.js `storeBought`, «Rückgängig» unticks.
     */
    checkoffHint(before) {
        const undo = Alpine.store('undo');
        const options = {
            t: this.$t,
            storeLabel: this.$t('Into the pantry'),
            store: (items) => requestStore(items),
            untick: async (items) => {
                for (const each of items) {
                    const doc = await db.items.findOne(each.id).exec();
                    if (doc?.done) await doc.incrementalPatch({ done: false });
                }
            },
        };
        if (showsCheckoffHint({ wasDone: before.done, inPantry: false })) showCheckoffHint(undo, checkoffBatch(undo, before), options);
        else dropFromCheckoffHint(undo, before.id, options);
    },

    edit(item) {
        const category = categoryOf(item.name);
        // codeName: the saved name, whose product's codes the dialog shows (product-codes-area.js).
        this.editing = { ...item, amount: item.amount ?? '', stores: [...(item.stores ?? [])], storeText: '', recipes: item.recipes ?? [], category, shownCategory: category, codeName: item.name };
        this.$nextTick(() => this.$refs.editDialog.showModal());
    },

    /**
     * Link of an item's recipe to the saved recipe (Menüplan tab with its dialog), null for
     * entries without key (older ones; they show the name or the recipe app link).
     */
    recipeHref(recipe) {
        return recipe.key && this.loggedIn ? `#/recipes/${recipe.key}` : null;
    },

    /** From the edit dialog: its history entry has to be gone before navigating. */
    openRecipe(recipe) {
        const dialog = this.$refs.editDialog;
        closeDialogThen(dialog, () => this.navigate(this.recipeHref(recipe)));
        this.editing = null;
    },

    async saveItem() {
        const { id, name, amount, unit, note, category, shownCategory } = this.editing;
        // A shop typed but not picked yet counts too.
        const typed = await this.storeTagFor(this.editing.storeText);
        // Plain arrays: RxDB cannot clone Alpine's proxies (BroadcastChannel to other tabs).
        const stores = typed && !this.editing.stores.some((tag) => sameName(tag, typed)) ? [...this.editing.stores, typed] : [...this.editing.stores];
        if (name.trim()) {
            const doc = await db.items.findOne(id).exec();
            // Renamed: the image of the (own) product with the new name.
            const image = doc && sameName(doc.name, name) ? this.editing.image : ownProduct(name)?.image ?? null;
            await doc?.incrementalPatch({
                name: name.trim(),
                image,
                amount: amount === '' || amount === null ? null : Number(String(amount).replace(',', '.')) || null,
                unit: unit?.trim() || null,
                stores,
                note: note?.trim().slice(0, 255) || null,
            });
            // A changed category belongs to the product (all lists); creates it like remember() if needed.
            if (category !== shownCategory) await this.setProductCategory(name, category);
            else await remember('products', name.trim());
            if (unit?.trim() && !this.unitNames.some((known) => sameName(known, unit))) await remember('units', unit.trim());
        }
        this.closeEdit();
    },

    // ---- product images (need an account and a connection)

    imageUrl(image, size = null) {
        return image ? `/images/${image}${size ? `/${size}` : ''}` : '';
    },

    openImage(image) {
        Alpine.store('lightbox').open(image, this.$refs.lightbox);
    },

    /**
     * The photo belongs to the product of the entered name, every item of it shows it.
     */
    async chooseImage(event) {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file || !this.requireOnline()) return;
        const name = this.editing.name.trim();
        if (!name) return;

        this.imageBusy = true;
        try {
            const product = ownProduct(name) ?? (await db.products.insert({ id: uuid7(), name })).toJSON();
            const form = new FormData();
            form.append('name', product.name);
            const { image: large, thumb } = await shrinkImage(file);
            form.append('image', large, 'image');
            form.append('thumb', thumb, 'thumb');
            const { image } = await api.post(`/products/${product.id}/image`, form);
            await this.applyImage(name, image);
        } catch (error) {
            Alpine.store('notice').show(error instanceof HttpError && error.status === 422
                ? this.$t('The image could not be saved.')
                : this.$t('This needs an internet connection.'));
        } finally {
            this.imageBusy = false;
        }
    },

    async removeImage() {
        const product = ownProduct(this.editing.name);
        if (!this.requireOnline()) return;
        this.imageBusy = true;
        try {
            if (product?.image) await api.delete(`/products/${product.id}/image`);
            await this.applyImage(this.editing.name, null);
            // Without its photo (and an own category) an own copy of a standard product is not needed anymore.
            const standard = Alpine.store('data').products.some((each) => each.is_public && sameName(each.name, product?.name ?? ''));
            if (product && standard && !product.category) await (await db.products.findOne(product.id).exec())?.remove();
        } catch {
            Alpine.store('notice').show(this.$t('This needs an internet connection.'));
        } finally {
            this.imageBusy = false;
        }
    },

    /**
     * Items of the product get the new image; the product itself arrives with the next pull.
     */
    async applyImage(name, image) {
        if (this.editing) this.editing.image = image;
        const items = Alpine.store('data').items.filter((item) => sameName(item.name, name) && item.image !== image);
        const docs = await db.items.findByIds(items.map((item) => item.id)).exec();
        await Promise.all([...docs.values()].map((doc) => doc.incrementalPatch({ image })));
        replication?.resync();
    },

    /**
     * Deleting is undoable for a few seconds instead of asking for confirmation.
     */
    deleteItem(item = this.editing) {
        if (this.editing) this.closeEdit();
        Alpine.store('undo').schedule(item.id, this.$t('“:name” deleted', { name: item.name }), async () => {
            await (await db.items.findOne(item.id).exec())?.remove();
        });
    },

    closeEdit() {
        this.$refs.editDialog.close();
        this.editing = null;
    },

    // ---- adding an offer to a list (offers pool); works offline like any item

    openOfferToList(offer) {
        this.addingOffer = offer;
        this.offerMergeList = null;
        this.$nextTick(() => this.$refs.offerToListDialog.showModal());
    },

    /** Lists to add an offer to, the last used one first. */
    get offerLists() {
        const last = localStorage.getItem(OFFER_LIST_KEY);

        return [...this.shoppingLists].sort((a, b) => (b.id === last) - (a.id === last));
    },

    /** The entry of an offer: its name, the shop as tag and the offer details as note (Offer::note on the server). */
    offerItem(offer) {
        return { name: offer.name, amount: null, unit: null, stores: offer.store ? [offer.store] : [], note: offer.note ?? null, recipes: [] };
    },

    /**
     * Adds the offer to a list ('' = a new list). If the product is already open there, asks first
     * (`merge` null): true adds to the open entry (amount, shop, note), false adds a new entry.
     */
    async addOfferTo(listId, merge = null) {
        const offer = this.addingOffer;
        if (!offer) return;
        const item = this.offerItem(offer);
        if (merge === null && listId && this.plannedMerges(listId, [item]).size) {
            this.offerMergeList = listId;
            return;
        }
        const id = await this.addPlannedItems(listId, this.$t('Shopping list'), [item], Boolean(merge));
        localStorage.setItem(OFFER_LIST_KEY, id);
        this.$refs.offerToListDialog.close();
        const list = this.lists.find((each) => each.id === id)?.name ?? this.$t('Shopping list');
        Alpine.store('notice').show(this.$t('“:name” added to “:list”', { name: item.name, list }));
    },

    // ---- moving an item to another list

    openMove(item = this.editing) {
        if (this.editing) this.closeEdit();
        this.moving = item;
        this.$nextTick(() => this.$refs.moveDialog.showModal());
    },

    /**
     * The server keeps an item in its list, so moving is a copy at the end of the target list
     * (with a new id) and deleting the original, undoable like a deletion (undo removes the
     * copy). Works offline like any other change.
     */
    async moveItem(listId) {
        const item = this.moving;
        this.$refs.moveDialog.close();
        const fields = ['name', 'amount', 'unit', 'stores', 'note', 'recipes', 'image', 'done', 'creator_email'];
        const copyId = uuid7();
        await db.items.insert({
            ...Object.fromEntries(fields.map((field) => [field, item[field] ?? null])),
            stores: [...(item.stores ?? [])],
            recipes: plainRecipes(item.recipes),
            done: Boolean(item.done),
            id: copyId,
            shopping_list_id: listId,
            position: nextPosition(this.itemsOf(listId)),
        });
        const target = this.lists.find((list) => list.id === listId)?.name ?? '';
        Alpine.store('undo').schedule(item.id, this.$t('“:name” moved to “:list”', { name: item.name, list: target }), async () => {
            await (await db.items.findOne(item.id).exec())?.remove();
        }, async () => {
            await (await db.items.findOne(copyId).exec())?.remove();
        });
    },

    // ---- sorting (lists overview: per user, items: per list)

    sorts: SORTS,
    itemSorts: ITEM_SORTS,

    sortLabel(sort) {
        return {
            manual: this.$t('Custom'), name_asc: 'A–Z', name_desc: 'Z–A', newest: this.$t('Newest'), oldest: this.$t('Oldest'), category: this.$t('By category'),
        }[sort];
    },

    get itemSort() {
        return this.list?.item_sort ?? 'manual';
    },

    async setItemSort(sort) {
        await (await db.lists.findOne(this.route.id).exec())?.incrementalPatch({ item_sort: sort });
    },

    /**
     * A row was dragged (resources/js/swipe.js): the shown order becomes the custom order.
     * `shown`: the rows of the dragged one's group (a category heading), default all shown rows.
     */
    async moveRow(kind, { from, to }, shown = null) {
        const ids = (kind === 'lists' ? this.lists : this.openItems).map((doc) => doc.id);
        const shownDocs = shown ?? (kind === 'lists' ? this.shownLists : this.shownOpenItems);
        if (shownDocs.length !== ids.length) {
            // Filtered (lists by kind, items by shop) or grouped by category: move it next to the row it was dropped on, other rows stay put.
            const shown = shownDocs.map((doc) => doc.id);
            const [moved, target] = [shown[from], shown[to]];
            ids.splice(ids.indexOf(moved), 1);
            ids.splice(ids.indexOf(target) + (to > from ? 1 : 0), 0, moved);
        } else {
            ids.splice(to, 0, ...ids.splice(from, 1));
        }
        await this.reorder(kind, ids);
        if (kind === 'lists' && Alpine.store('prefs').list_sort !== 'manual') Alpine.store('prefs').set('list_sort', 'manual');
        if (kind === 'items' && this.itemSort !== 'manual') await this.setItemSort('manual');
    },

    /**
     * Stores the order as positions 0, 1, 2 …; only changed documents are written.
     */
    async reorder(kind, ids) {
        const docs = await db[kind].findByIds(ids).exec();
        await Promise.all(ids.map((id, position) => {
            const doc = docs.get(id);
            return doc && doc.position !== position ? doc.incrementalPatch({ position }) : null;
        }));
    },

    // ---- products, units and shops (suggestions)

    deleteCatalogEntry(entry, collection) {
        Alpine.store('undo').schedule(entry.id, this.$t('“:name” deleted', { name: entry.name }), async () => {
            await (await db[collection].findOne(entry.id).exec())?.remove();
        });
    },

    clearDone() {
        const ids = this.doneItems.map((item) => item.id);
        Alpine.store('undo').schedule(ids, this.inPantry ? this.$t('Used up items deleted') : this.$t('Done items deleted'), async () => {
            await db.items.bulkRemove(ids);
        });
    },

    // ---- sharing (needs a connection)

    /**
     * Sharing and leaving need the server: tell right away instead of opening a dead end.
     */
    requireOnline() {
        if (navigator.onLine) return true;
        Alpine.store('notice').show(this.$t('This needs an internet connection.'));

        return false;
    },

    /** Server path of the shared document: lists, or the recipe week plans. */
    get sharePath() {
        return `${this.shareKind === 'mealplans' ? '/meal-plans' : '/lists'}/${this.shareListId}`;
    },

    openShare(id = this.route.id, kind = 'lists') {
        if (!this.requireOnline()) return;
        this.shareKind = kind;
        this.shareListId = id;
        this.shareEmail = '';
        this.shareError = null;
        this.shareHouseholds = {};
        this.$nextTick(() => this.$refs.shareDialog.showModal());
    },

    async share() {
        const email = this.shareEmail.trim();
        if (!email) return;
        this.shareError = null;
        await this.online(async () => {
            await api.post(`${this.sharePath}/members`, { email });
            this.shareEmail = '';
            replication?.resync();
        }, (error) => { this.shareError = error; });
    },

    async removeMember(email) {
        await this.online(async () => {
            await api.delete(`${this.sharePath}/members/${encodeURIComponent(email)}`);
            replication?.resync();
        }, (error) => { this.shareError = error; });
    },

    /** Households of the user (from /me), for "Share with household". */
    get households() {
        return Alpine.store('sync').user?.households ?? [];
    },
    sharedWithHousehold(household) {
        return this.shareHouseholds[household.id] ?? (this.shareList?.households ?? []).some((shared) => shared.id === household.id);
    },

    async toggleHousehold(household) {
        const shared = this.sharedWithHousehold(household);
        this.shareError = null;
        await this.online(async () => {
            if (shared) await api.delete(`${this.sharePath}/households/${household.id}`);
            else await api.post(`${this.sharePath}/households`, { household: household.id });
            this.shareHouseholds = { ...this.shareHouseholds, [household.id]: !shared };
            replication?.resync();
        }, (error) => { this.shareError = error; });
    },

    // ---- announcements (bell, news, banner) and their channels

    /** Opening "News" marks all shown ones as read; #/news/<id> (push notification, banner) scrolls to one. */
    openNews(id = null) {
        Alpine.store('announcements').openNews();
        if (id) this.$nextTick(() => document.getElementById(`news-${id}`)?.scrollIntoView({ block: 'start' }));
    },

    /** Date of an announcement (ms) in the UI language, e.g. "14. November 2026". */
    newsDate(ms) {
        return ms ? new Date(ms).toLocaleDateString(Alpine.store('i18n').locale.replace('_', '-'), { day: 'numeric', month: 'long', year: 'numeric' }) : '';
    },

    /** Badge of an announcement type (same labels and colours in Chorelist, feature in the accent colour). */
    newsType(type) {
        return {
            feature: { label: this.$t('New feature'), badge: 'bg-emerald-100 text-emerald-800' },
            maintenance: { label: this.$t('Maintenance'), badge: 'bg-amber-100 text-amber-800' },
        }[type] ?? { label: this.$t('Notice'), badge: 'bg-stone-100 text-stone-700' };
    },

    async setAnnouncementEmails(value) {
        await this.online(async () => {
            await api.put('/announcements/emails', { announcement_emails: value });
            const user = Alpine.store('sync').user;
            user.announcements = { ...user.announcements, emails: value };
            storeUser(user);
        });
    },

    get isIos() {
        return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    },

    async refreshPush() {
        const push = Alpine.store('push');
        push.permission = pushPermission();
        push.subscribed = Boolean(await currentSubscription().catch(() => null));
    },

    async enablePush() {
        const push = Alpine.store('push');
        push.busy = true;
        try {
            await subscribePush(api, Alpine.store('sync').user?.announcements?.push_key);
            Alpine.store('notice').show(this.$t('Push notifications are on for this device.'));
        } catch (error) {
            Alpine.store('notice').show(error?.message === 'denied'
                ? this.$t('Notifications are blocked. Allow them in the settings of the browser or device.')
                : this.$t('Push notifications could not be turned on.'));
        } finally {
            push.busy = false;
            await this.refreshPush();
        }
    },

    async disablePush() {
        Alpine.store('push').busy = true;
        try {
            await unsubscribePush(api);
        } catch {
            Alpine.store('notice').show(this.$t('This needs an internet connection.'));
        } finally {
            Alpine.store('push').busy = false;
            await this.refreshPush();
        }
    },

    // ---- settings

    setLocale,

    async logout() {
        await this.online(async () => {
            // The device's push subscription belongs to this account.
            await unsubscribePush(api).catch(() => {});
            await api.post('/logout');
            await wipeLocalData();
            location.replace('/');
        });
    },

    /**
     * Runs an action that needs the server and reports errors.
     */
    async online(action, onError = (message) => Alpine.store('notice').show(message)) {
        if (!navigator.onLine) return onError(this.$t('This needs an internet connection.'));
        this.busy = true;
        try {
            await action();
        } catch (error) {
            onError(error instanceof HttpError
                ? Object.values(error.body?.errors ?? {})[0]?.[0] ?? error.message
                : this.$t('This needs an internet connection.'));
        } finally {
            this.busy = false;
        }
    },
}));

// ---------------------------------------------------------------- database + sync

/**
 * New products and units are stored for the suggestions (own entries of the user).
 */
async function remember(collection, name) {
    const existing = Alpine.store('data')[collection].find((entry) => !Alpine.store('undo').hidden(entry.id)
        && sameName(entry.name, name));

    return existing ?? (await db[collection].insert({ id: uuid7(), name })).toJSON();
}

/**
 * An own product with the name of a standard product only carries the user's photo or category
 * of it: the standard product is shown with them instead of listing both.
 */
function withOwnImages(products) {
    // Like sameName: case and spaces are ignored, accents not.
    const key = (name) => name.trim().replace(/\s+/g, ' ').toLowerCase();
    const own = new Map(products.filter((product) => !product.is_public).map((product) => [key(product.name), product]));
    const standard = new Set(products.filter((product) => product.is_public).map((product) => key(product.name)));

    return products
        .filter((product) => product.is_public || !standard.has(key(product.name)))
        .map((product) => {
            const copy = product.is_public ? own.get(key(product.name)) : null;

            return copy ? { ...product, image: copy.image ?? product.image, category: copy.category ?? product.category } : product;
        });
}

/**
 * Category of an item or product name (categories.js); the resolver is built again whenever
 * the products change.
 */
let resolver = { products: null, resolve: null };
function categoryOf(name) {
    const products = Alpine.store('data').products;
    if (resolver.products !== products) resolver = { products, resolve: categoryResolver(products) };

    return resolver.resolve(name);
}

function ownProduct(name) {
    return Alpine.store('data').products.find((product) => !product.is_public && !Alpine.store('undo').hidden(product.id)
        && sameName(product.name, name));
}

async function wipeLocalData() {
    await replication?.cancel();
    await db?.remove();
    localStorage.removeItem(OWNER_KEY);
    forgetUser();
    forgetViews();
    clearPlannerState();
    clearRecipeCache();
    clearMealPlanState();
    clearAnnouncements();
    // The open Inventur, the scan shop/list/mode of this account (scanner/scan-state.js).
    forgetScanState();
}

async function boot() {
    let storage = getRxStorageDexie();

    // Dev mode and schema validation only in development, they add a lot of bundle size.
    if (import.meta.env.DEV) {
        const { RxDBDevModePlugin } = await import('rxdb/plugins/dev-mode');
        const { wrappedValidateAjvStorage } = await import('rxdb/plugins/validate-ajv');
        addRxPlugin(RxDBDevModePlugin);
        storage = wrappedValidateAjvStorage({ storage });
    }

    try {
        db = await createDatabase({ storage });
    } catch (error) {
        console.error(error);
        Alpine.store('sync').status = 'broken';
        return;
    }
    navigator.storage?.persist?.();

    const sync = Alpine.store('sync');
    const data = Alpine.store('data');

    // The UI only renders the local database, with or without a connection.
    db.lists.find({ sort: [{ name: 'asc' }] }).$.subscribe((docs) => {
        data.lists = docs.map((doc) => doc.toJSON());
        data.loaded = true;
    });
    db.items.find({ sort: [{ id: 'asc' }] }).$.subscribe((docs) => { data.items = docs.map((doc) => doc.toJSON()); });
    db.products.find().$.subscribe((docs) => { data.products = docs.map((doc) => doc.toJSON()); });
    db.units.find({ sort: [{ name: 'asc' }] }).$.subscribe((docs) => { data.units = docs.map((doc) => doc.toJSON()); });
    db.stores.find({ sort: [{ name: 'asc' }] }).$.subscribe((docs) => { data.stores = docs.map((doc) => doc.toJSON()); });
    db.mealplans.find({ sort: [{ name: 'asc' }] }).$.subscribe((docs) => { data.mealplans = docs.map((doc) => doc.toJSON()); });
    db.mealentries.find({ sort: [{ id: 'asc' }] }).$.subscribe((docs) => { data.mealentries = docs.map((doc) => doc.toJSON()); });
    db.productcodes.find({ sort: [{ id: 'asc' }] }).$.subscribe((docs) => { data.productcodes = docs.map((doc) => doc.toJSON()); });
    // Public standard codes (read only, ~1 300 rows): frozen, so Alpine does not wrap every row in a proxy.
    db.standardcodes.find({ sort: [{ id: 'asc' }] }).$.subscribe((docs) => { data.standardcodes = Object.freeze(docs.map((doc) => Object.freeze(doc.toJSON()))); });
    setMealPlanDatabase(db);
    setCodesDatabase(db);

    window.addEventListener('online', () => { sync.online = true; });
    window.addEventListener('offline', () => {
        sync.online = false;
        if (['synced', 'syncing', 'error'].includes(sync.status)) sync.status = 'offline';
    });

    await connect();
}

/**
 * Checks the session and starts the sync. Started offline, it retries as soon as
 * the device is online again.
 */
async function connect() {
    const sync = Alpine.store('sync');

    try {
        const { notice, ...user } = await api.get('/me');
        sync.user = user;
        userRefreshedAt = Date.now();
        pruneForeignCodes(user.code_owners).catch(() => {});
        // Result of linking or a failed confirmation at the provider (OidcController), shown once.
        if (notice) Alpine.store('notice').show(notice);
    } catch (error) {
        if (isBlocked(error)) {
            block(error.message);
        } else if (error instanceof HttpError && error.status === 401) {
            forgetUser();
            Alpine.store('announcements').clear();
            sync.user = null;
            sync.status = localStorage.getItem(OWNER_KEY) ? 'expired' : 'local';
        } else {
            // Offline: keep working with the local data and the last known account.
            sync.user = JSON.parse(localStorage.getItem(USER_KEY) ?? 'null');
            Alpine.store('announcements').restore(sync.user);
            sync.status = 'offline';
            window.addEventListener('online', connect, { once: true });
        }
        return;
    }

    // Another account logged in on this device: never push the previous user's data.
    const owner = localStorage.getItem(OWNER_KEY);
    if (owner && owner !== sync.user.email) {
        await wipeLocalData();
        location.reload();
        return;
    }
    storeUser(sync.user);
    Alpine.store('announcements').connect(sync.user);

    await Alpine.store('prefs').connect(sync.user);

    if (hasPendingLocale()) {
        await setLocale(Alpine.store('i18n').locale);
    } else if (sync.user.locale in LOCALES && sync.user.locale !== Alpine.store('i18n').locale) {
        Alpine.store('i18n').locale = sync.user.locale;
        document.documentElement.lang = htmlLang(sync.user.locale);
        storeLocale(sync.user.locale, { pending: false });
    }

    if (!sync.user.verified) {
        sync.status = 'unverified';
        return;
    }

    localStorage.setItem(OWNER_KEY, sync.user.email);
    if (!replication) startSync();
}

let userRefreshedAt = 0;

/**
 * Loads /me again for a logged-in user (e.g. the recipe app was connected or disconnected on another
 * device, or its connection expired). Failures keep the known state: the sync status shows them.
 */
async function refreshUser() {
    const sync = Alpine.store('sync');
    if (!sync.user || !navigator.onLine || document.visibilityState !== 'visible') return;
    if (Date.now() - userRefreshedAt < USER_REFRESH_INTERVAL) return;
    userRefreshedAt = Date.now();
    try {
        const { notice, ...user } = await api.get('/me');
        // Another account logged in meanwhile: connect() wipes the device's data first.
        if (user.email !== sync.user?.email) {
            location.reload();
            return;
        }
        sync.user = user;
        storeUser(user);
        pruneForeignCodes(user.code_owners).catch(() => {});
        if (notice) Alpine.store('notice').show(notice);
    } catch {
        // Offline, signed out or blocked: handled by connect() and the replication.
    }
}

/** 403 with `access`: the AccountManager blocked the access (EnsureEntitlementAccess). */
function isBlocked(error) {
    return error instanceof HttpError && error.status === 403 && Boolean(error.body?.access);
}

/** Local data stays on the device; nothing is synced until the access is enabled again. */
function block(message) {
    const sync = Alpine.store('sync');
    forgetUser();
    sync.user = null;
    sync.blocked = message;
    sync.status = 'blocked';
}

function startSync() {
    const sync = Alpine.store('sync');
    replication = startReplication(db, api);

    replication.states.forEach((state) => {
        state.active$.subscribe((active) => {
            if (active) sync.status = 'syncing';
        });
        state.error$.subscribe((error) => {
            const failure = error?.parameters?.errors?.[0] ?? error?.parameters?.error;
            const status = failure?.status;
            if (isBlocked(failure)) block(failure.message);
            else if (status === 401 || status === 419) sync.status = 'expired';
            else sync.status = navigator.onLine ? 'error' : 'offline';
        });
    });

    const settle = () => replication.awaitInSync().then(() => {
        if (['starting', 'syncing', 'offline', 'error'].includes(sync.status)) sync.status = 'synced';
    });
    settle();

    const resync = () => {
        if (!navigator.onLine || document.visibilityState !== 'visible') return;
        replication.resync();
        settle();
    };
    window.addEventListener('online', resync);
    document.addEventListener('visibilitychange', resync);
    setInterval(resync, RESYNC_INTERVAL);
}

// Links to server pages (login, account, …) need a connection.
document.addEventListener('click', (event) => {
    if (navigator.onLine || !event.target.closest('a[data-online]')) return;
    event.preventDefault();
    Alpine.store('notice').show(translate(Alpine.store('i18n').locale, 'This needs an internet connection.'));
});

// The server's state of the account wins over the one loaded at the start: answers of requests that
// needed the recipe app send its connection state along (`recipe_app`), /me is loaded again on foreground.
onResponseData((data) => {
    const sync = Alpine.store('sync');
    const user = withRecipeApp(sync.user, data);
    if (user === sync.user) return;
    sync.user = user;
    storeUser(user);
});
document.addEventListener('visibilitychange', () => refreshUser());

// Announcements: newer ones when the app comes to the foreground or back online, marks made offline are sent.
const refreshAnnouncements = () => document.visibilityState === 'visible' && Alpine.store('announcements').refresh();
window.addEventListener('online', () => Alpine.store('announcements').refresh(true));
document.addEventListener('visibilitychange', refreshAnnouncements);

// A push notification was clicked while the app was open (public/push-sw.js).
navigator.serviceWorker?.addEventListener('message', (event) => {
    if (event.data?.type === 'navigate') location.href = event.data.url;
});

window.Alpine = Alpine;
Alpine.start();
// Back from "Connect with <recipe app>" (RecipesConnectionController): show the result once.
const recipesResult = new URLSearchParams(location.search).get('recipes');
if (recipesResult) {
    history.replaceState(null, '', `/${location.hash}`);
    Alpine.store('notice').show(translate(Alpine.store('i18n').locale, {
        connected: 'Connected.',
        denied: 'The connection was not allowed.',
    }[recipesResult] ?? 'The connection failed. Please try again.'));
}

// Back from deleting the account (AccountController): remove its data from this device too.
if (new URLSearchParams(location.search).get('deleted')) {
    history.replaceState(null, '', `/${location.hash}`);
    localStorage.removeItem(OWNER_KEY);
    forgetUser();
    forgetViews();
    clearPlannerState();
    clearRecipeCache();
    clearMealPlanState();
    clearAnnouncements();
    forgetScanState();
    removeDatabase({ storage: getRxStorageDexie() }).catch(() => {}).finally(() => {
        Alpine.store('notice').show(translate(Alpine.store('i18n').locale, 'Your account has been deleted.'));
        boot();
    });
} else {
    boot();
}
registerServiceWorker((apply) => { Alpine.store('update').apply = apply; });
pushSupported() && currentSubscription().then((subscription) => { Alpine.store('push').subscribed = Boolean(subscription); }).catch(() => {});
