<!DOCTYPE html>
<html lang="de-CH">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <title>{{ config('app.name') }}</title>
    {{-- APP_NAME for the client translations (:app), resources/js/i18n.js --}}
    <meta name="application-name" content="{{ config('app.name') }}">
    <meta name="theme-color" content="#047857">
    <meta name="apple-mobile-web-app-capable" content="yes">
    <meta name="apple-mobile-web-app-status-bar-style" content="default">
    @include('partials.favicon')
    @include('partials.meta')
    @vite(['resources/css/app.css', 'resources/js/app.js'])
</head>
{{--
    App shell: cached by the service worker and used offline. It must not contain user data
    or server side translations, the UI translates itself ($t) and reads the local database.
--}}
<body class="min-h-dvh bg-stone-50 text-stone-900 antialiased" :class="{ 'is-offline': !$store.sync.online, 'has-tab-bar': showTabBar, 'has-fab': ['lists', 'list', 'pantry'].includes(route.view), 'has-item-search': itemSearchOpen }" x-data="shoppinglist" x-cloak>
    <header class="sticky top-0 z-10 border-b border-stone-200 bg-white/95 pt-[env(safe-area-inset-top)] backdrop-blur">
        <div class="mx-auto flex h-12 max-w-xl items-center gap-2 px-3">
            <a :href="backLink" @click.prevent="goBack()" x-show="!tab && route.view !== 'offline'" class="icon-button" :aria-label="$t('Back')">
                <svg viewBox="0 0 24 24" class="size-6"><path d="M15 18l-6-6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
            </a>

            <h1 class="min-w-0 flex-1 truncate text-lg font-semibold">
                {{-- With tabs the app name, the tabs name the page --}}
                <span x-show="showTabs" class="flex items-center gap-2">
                    <img src="/favicon-96x96.png" alt="" class="size-7 rounded-md">
                    <span>{{ config('app.name') }}</span>
                </span>
                <span x-show="route.view === 'settings'" class="block truncate" x-text="$t('Settings')"></span>
                <span x-show="route.view === 'install'" class="block truncate" x-text="$t('Install app')"></span>
                <span x-show="route.view === 'planner' && !showTabs" class="block truncate" x-text="$t('Week planner')"></span>
                <span x-show="route.view === 'offers'" class="block truncate" x-text="$t('All offers')"></span>
                <span x-show="route.view === 'offer-settings'" class="block truncate" x-text="$t('Offers for the planner')"></span>
                <span x-show="route.view === 'recipes' && !showTabs" class="block truncate" x-text="$t('Meal plan')"></span>
                <span x-show="route.view === 'products'" class="block truncate" x-text="$t('Products')"></span>
                <span x-show="route.view === 'units'" class="block truncate" x-text="$t('Units')"></span>
                <span x-show="route.view === 'stores'" class="block truncate" x-text="$t('Shops')"></span>
                <span x-show="route.view === 'categories'" class="block truncate" x-text="$t('Categories')"></span>
                <span x-show="route.view === 'offline'" class="block truncate" x-text="$t('Offline')"></span>
                <span x-show="route.view === 'news'" class="block truncate" x-text="$t('News')"></span>
                <span x-show="route.view === 'lists-manage'" class="block truncate" x-text="$t('Manage lists')"></span>
                <span x-show="route.view === 'pantry-manage'" class="block truncate" x-text="$t('Manage places')"></span>
            </h1>

            {{-- Sync state --}}
            <span class="flex shrink-0 items-center gap-1.5 text-xs text-stone-500" :title="$t('Sync status')">
                <span class="size-2 rounded-full"
                    :class="{
                        'bg-emerald-500': $store.sync.status === 'synced',
                        'bg-amber-400 animate-pulse': ['starting', 'syncing'].includes($store.sync.status),
                        'bg-stone-400': ['offline', 'local'].includes($store.sync.status),
                        'bg-red-500': ['error', 'expired', 'blocked', 'unverified', 'broken'].includes($store.sync.status),
                    }"></span>
                <span class="hidden min-[400px]:inline" x-text="{
                    starting: $t('Starting …'),
                    syncing: $t('Syncing …'),
                    synced: $t('Synced'),
                    offline: $t('Offline'),
                    local: $t('Only on this device'),
                    expired: $t('Not synced'),
                    blocked: $t('Not synced'),
                    unverified: $t('Not synced'),
                    error: $t('Sync error'),
                    broken: $t('Error'),
                }[$store.sync.status]"></span>
            </span>

            {{-- News of the AccountManager (ANNOUNCEMENTS_DRIVER=account-manager, resources/js/announcements.js): bell with the
                 unread count, on the same views as the settings. Same markup in Shoppinglist and Chorelist. --}}
            <a href="#/news" x-show="$store.announcements.enabled && tab" class="icon-button relative"
                :aria-label="$store.announcements.unread ? $t('News (:count unread)', { count: $store.announcements.unread }) : $t('News')">
                <svg viewBox="0 0 24 24" class="size-6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>
                <span x-show="$store.announcements.unread" class="absolute top-1 right-1 grid min-w-4 place-items-center rounded-full bg-red-600 px-1 text-[0.65rem] leading-4 font-semibold text-white"
                    x-text="$store.announcements.unread > 9 ? '9+' : $store.announcements.unread" aria-hidden="true"></span>
            </a>

            <a href="#/settings" x-show="tab" class="icon-button" :aria-label="$t('Settings')">
                <svg viewBox="0 0 24 24" class="size-6" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M10.3 4.3c.4-1.7 3-1.7 3.4 0a1.7 1.7 0 0 0 2.6 1.1c1.5-.9 3.3.8 2.4 2.4a1.7 1.7 0 0 0 1 2.5c1.8.4 1.8 3 0 3.4a1.7 1.7 0 0 0-1 2.6c.9 1.5-.9 3.3-2.4 2.4a1.7 1.7 0 0 0-2.6 1c-.4 1.8-3 1.8-3.4 0a1.7 1.7 0 0 0-2.5-1c-1.6.9-3.3-.9-2.4-2.4a1.7 1.7 0 0 0-1.1-2.6c-1.7-.4-1.7-3 0-3.4a1.7 1.7 0 0 0 1.1-2.5c-.9-1.6.8-3.3 2.4-2.4a1.7 1.7 0 0 0 2.5-1.1z"/><circle cx="12" cy="12" r="3"/></svg>
            </a>
        </div>
    </header>

    {{-- Account hints --}}
    <div class="mx-auto max-w-xl px-3">
        <div x-show="$store.sync.status === 'broken'" class="notice mt-3 space-y-2" role="alert">
            <p x-text="$t('The data on this device could not be opened.')"></p>
            <p x-text="$t('Resetting deletes it from this device. Synced lists come back from the server, changes that were not synced yet are lost.')"></p>
            <button type="button" class="font-medium underline" @click="confirm($t('Reset the data on this device?')) && $store.sync.resetLocalData()" x-text="$t('Reset data on this device')"></button>
        </div>
        <p x-show="$store.sync.status === 'local'" class="notice mt-3">
            <span x-text="$t('Log in to sync your lists across devices and share them.')"></span>
            <a href="/login" data-online class="font-medium underline" x-text="$t('Log in')"></a>
            {{-- AUTH_LOCAL_REGISTRATION=false: the provider's signup or no link (App\Auth\Registration) --}}
            @if ($registerUrl = App\Auth\Registration::url())
                · <a href="{{ $registerUrl }}" data-online class="font-medium underline" x-text="$t('Register')"></a>
            @endif
        </p>
        <p x-show="$store.sync.status === 'expired'" class="notice mt-3">
            <span x-text="$t('Your session has expired. Please log in again.')"></span>
            <a href="/login" data-online class="font-medium underline" x-text="$t('Log in')"></a>
        </p>
        <p x-show="$store.sync.status === 'blocked'" class="notice mt-3" role="alert" x-text="$store.sync.blocked"></p>
        <p x-show="$store.sync.status === 'unverified'" class="notice mt-3">
            <span x-text="$t('Please verify your email address to sync.')"></span>
            <a href="/email/verify" data-online class="font-medium underline" x-text="$t('Resend Verification Email')"></a>
        </p>
        @include('partials.oidc-nudge')
        @include('partials.announcement-banner')
    </div>

    {{-- Bottom padding: room for the floating tab bar (--tab-bar-space, app.css), so the last element stays visible above it --}}
    <main x-show="$store.sync.status !== 'broken'" class="mx-auto max-w-xl px-3 pt-4 pb-[calc(2rem+var(--tab-bar-space)+var(--fab-space,0px)+env(safe-area-inset-bottom))]">
        {{-- Lists tab: the switcher (<x-view-switcher>) shows «Alle Listen» (#/) or one shopping list (#/list/<id>), remembered
             on this device (shoppinglist.list-view, navigation.js); switching replaces the tab's history entry. «Neue Liste …»
             opens the name popup (<x-name-dialog>). The «…» on the right: in «Alle Listen» only «Listen verwalten»
             (#/lists/manage), for a shown list its actions; left of it the scan button («Einkauf», shopping-scan-area.js). The places of the Vorrat are in #/pantry (partials/pantry.blade.php).
             Shown once the local lists are loaded (no flash of «Alle Listen» before the remembered list). --}}
        <x-view-switcher x-show="['lists', 'list'].includes(route.view) && $store.data.loaded" class="mb-5" label="$t('List')"
            value="viewOf('lists')" views="listViewOptions" choose="chooseView('lists', view)"
            actions="[{ id: 'new', label: $t('New list …'), run: () => startNewList() }]"
            menu="route.view === 'lists' ? allMenu('lists') : list ? listActions(list) : []"
            menu-label="list ? $t('Actions for :name', { name: list.name }) : $t('More')" shared="sharedLine(list)">
            {{-- One list: filter by shop (this device) and sort (shared per list) as icons with a dropdown (<x-header-popover>),
                 a dot when they differ from the default; they replace the former pills and «Sortierung: …» line --}}
            <x-header-popover name="filter" uid="list" x-show="route.view === 'list' && list"
                label="storeFilter.length ? $t('Filter by shop (:count active)', { count: storeFilter.length }) : $t('Filter by shop')" active="storeFilter.length > 0">
                <x-slot:icon>
                    <svg viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 5h18l-7 8.5V19l-4 2v-7.5z"/></svg>
                </x-slot:icon>
                <p class="popover-heading" x-text="$t('Filter by shop')"></p>
                <p x-show="!listStoreTags.length" class="px-4 py-2 text-sm text-stone-500" x-text="$t('No shops on this list yet.')"></p>
                <template x-for="tag in listStoreTags" :key="tag">
                    <button type="button" role="menuitemcheckbox" class="popover-item" :aria-checked="storeFilter.includes(tag).toString()" @click="toggleStoreFilter(tag)">
                        <span class="grid size-5 shrink-0 place-items-center rounded border-2" :class="storeFilter.includes(tag) ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-stone-300'" aria-hidden="true">
                            <svg x-show="storeFilter.includes(tag)" viewBox="0 0 24 24" class="size-3.5" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5L20 7"/></svg>
                        </span>
                        <img x-show="storeIcon(tag)" :src="storeIcon(tag)" alt="" class="h-5 w-auto max-w-14 shrink-0 rounded bg-white object-contain">
                        <span class="min-w-0 truncate" x-text="storeLabel(tag)"></span>
                    </button>
                </template>
                <p x-show="listStoreTags.length" class="px-4 pt-1 pb-2 text-xs text-stone-500" x-text="$t('Items without a shop stay visible.')"></p>
                <div class="my-1 border-t border-stone-100" role="separator"></div>
                <button type="button" role="menuitem" data-popover-reset class="popover-item text-stone-600" :aria-disabled="(!storeFilter.length).toString()"
                    @click="storeFilter.length && (clearStoreFilter(), close(true))" x-text="$t('Show all shops')"></button>
            </x-header-popover>
            <x-item-sort-popover uid="list" x-show="route.view === 'list' && list" />
            {{-- Scan while shopping «Einkauf» (shopping-scan-area.js): the scan dialog, continuous, ticks the scanned items --}}
            <button type="button" x-show="shownLists.length" class="icon-button shrink-0 text-stone-600" data-shopping-scan @click="startShoppingScan()"
                :aria-label="list ? $t('Shopping · :list', { list: list.name }) : $t('Scan while shopping')" :title="$t('Scan')"><x-scan-icon /></button>
        </x-view-switcher>

        {{-- «Alle Listen»: the items of every shopping list, one section per list (<x-list-sections>, same markup as «Alle
             Orte»; list-sections-area.js `allLists`); the list's name selects it in this view. Lists are ordered, renamed,
             shared and deleted in «Listen verwalten» (#/lists/manage). --}}
        <section x-show="route.view === 'lists' && $store.data.loaded"
            x-data="allLists({
                lists: () => shownLists, itemsOf: (id) => itemsOf(id), shown: () => route.view === 'lists',
                removeItems: (ids) => removeItems(ids), query: () => (itemSearchActive() ? itemQuery : '') })">
            <x-list-sections kind="lists" />
        </section>

        @include('partials.manage-lists')

        {{-- One shopping list (#/list/<id>, chosen in the switcher; its «…» there: rename, share, delete or leave). A list
             unknown on this device (not synced yet) waits for the sync, then the switcher falls back to «Alle Listen». --}}
        <section x-show="route.view === 'list' && $store.data.loaded">
            <template x-if="!list && route.view === 'list'">
                <p class="py-8 text-center text-stone-500" x-text="$t('This list does not exist (anymore).')"></p>
            </template>

            {{-- Only built while shown: a place (#/pantry/<id>) sets `list` too --}}
            <template x-if="list && route.view === 'list'">
                <div>
                    <p x-show="!openItems.length && !itemSearchActive()" class="py-6 text-center text-stone-500" x-text="inPantry ? $t('Nothing at home yet.') : $t('Nothing to buy.')"></p>
                    {{-- Search (magnifier left of the «+», item-search.js): nothing matches --}}
                    <p x-show="itemSearchActive() && !shownOpenItems.length && !shownDoneItems.length" class="py-6 text-center text-stone-500" data-item-search-empty
                        x-text="$t('Nothing found in “:name”.', { name: list.name })"></p>

                    {{-- Filtered by shop (icon in the switcher row): how many are hidden, one tap shows all again --}}
                    <p x-show="shownOpenItems.length < searchedItems(openItems).length" class="mb-2 flex flex-wrap items-center gap-x-3 text-sm text-stone-500">
                        <span x-text="$t('Hidden (other shops): :count', { count: searchedItems(openItems).length - shownOpenItems.length })"></span>
                        <button type="button" class="touch-target font-medium text-stone-700 underline" @click="clearStoreFilter()" x-text="$t('Show all shops')"></button>
                    </p>

                    {{-- Sorted by category: one group per category with its heading, otherwise one group without --}}
                    <div class="space-y-4" x-show="shownOpenItems.length">
                        <template x-for="group in shownOpenGroups" :key="group.key ?? 'all'">
                            <div>
                                <h2 x-show="group.key" class="mb-1.5 text-sm font-medium text-stone-600" x-text="categoryLabel(group.key)"></h2>
                                <ul class="divide-y divide-stone-200 overflow-hidden rounded-lg border border-stone-200 bg-white" @row-move="moveRow('items', $event.detail, group.items)">
                                    <template x-for="item in group.items" :key="item.id">
                                        <x-swipe-row actions="itemActions(item)" x-bind:data-sort-id="item.id">
                                            {{-- Checkbox checks off, tap on the row edits; delete/move via swipe, long press or "…" --}}
                                            <x-item-row />
                                        </x-swipe-row>
                                    </template>
                                </ul>
                            </div>
                        </template>
                    </div>

                    {{-- Done items, collapsed; while searching the matches are shown (like «Alle Listen») --}}
                    <div x-show="shownDoneItems.length" class="mt-6">
                        <div class="mb-2 flex items-center justify-between">
                            <button type="button" class="min-h-11 text-sm font-medium text-stone-600" @click="showDone = !showDone" :aria-expanded="showDone || itemSearchActive()"
                                x-text="`${inPantry ? $t('Used up') : $t('Done')} (${shownDoneItems.length}) ${showDone || itemSearchActive() ? '▾' : '▸'}`"></button>
                            <button type="button" x-show="!itemSearchActive()" class="min-h-11 text-sm text-stone-600 underline" @click="clearDone()" x-text="inPantry ? $t('Clear used up') : $t('Clear done')"></button>
                        </div>
                        <template x-if="showDone || itemSearchActive()">
                            <ul class="divide-y divide-stone-200 overflow-hidden rounded-lg border border-stone-200 bg-white">
                                <template x-for="item in shownDoneItems" :key="item.id">
                                    <x-swipe-row actions="itemActions(item)" class="text-stone-400">
                                        <x-item-row done />
                                    </x-swipe-row>
                                </template>
                            </ul>
                        </template>
                    </div>
                </div>
            </template>
        </section>

        {{-- Adding items on the lists tab: the «+» opens the composer on top of the keyboard (<x-quick-add>); a list shown
             alone is the target, «Alle Listen» offers a chip (last used, else the list of the newest item). The shop
             picker (native select on top of the badge) sets the shop of new items until changed (`newItemStore`). --}}
        <x-quick-add kind="lists" shown="['lists', 'list'].includes(route.view) && $store.data.loaded" targets="shownLists"
            fixed="route.view === 'list' && list ? list.id : null" search="route.view === 'list' ? Boolean(list) && itemsOf(list.id).length > 0 : shownLists.some((entry) => itemsOf(entry.id).length > 0)"
            add="insertItemInto(listId, { ...parsed, stores: newItemStore ? [newItemStore] : [] })">
            <x-slot:store>
                <label class="field relative flex shrink-0 cursor-pointer items-center px-2" :title="newItemStore ? storeLabel(newItemStore) : $t('Shop')">
                    <template x-if="newItemStore"><x-store-badge tag="newItemStore" class="!mr-0" /></template>
                    <svg x-show="!newItemStore" viewBox="0 0 24 24" class="size-5 text-stone-500" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="M4 9l1.5-5h13L20 9M4 9h16v11H4zM9 20v-6h6v6"/>
                    </svg>
                    <select x-model="newItemStore" class="absolute inset-0 cursor-pointer opacity-0" :aria-label="$t('Shop for new items')" @change="keepFocus()">
                        <option value="" x-text="$t('No shop')"></option>
                        <template x-for="store in quickStores" :key="store.id">
                            <option :value="storeTag(store)" x-text="store.name" :selected="storeTag(store) === newItemStore"></option>
                        </template>
                    </select>
                </label>
            </x-slot:store>
        </x-quick-add>

        {{-- Search of «Alle Listen», one list, «Alle Orte» and one place: the magnifier left of the «+» opens this bar (item-search.js) --}}
        <x-item-search />

        @include('partials.pantry')
        @include('partials.settings')
        @include('partials.news')

        {{-- Products, units and shops suggested when adding items: own ones can be edited, public ones are read-only --}}
        <section x-show="['products', 'units', 'stores'].includes(route.view)" class="space-y-4">
            <p class="text-stone-600" x-text="{
                units: $t('Units are suggested after the amount. Rename or delete your own units here, the standard units cannot be changed.'),
                stores: $t('Shops can be chosen when editing an item, the item shows the icon or the code. Add, edit or delete your own shops here (with an own image if you like); standard shops cannot be changed, but you can hide the ones you do not use.'),
                products: $t('Products are suggested when adding items. Rename or delete your own misspelled and unused ones here; standard products cannot be changed, but your photos are shown with them. Tap a product for its barcodes; the search also finds codes.'),
            }[route.view]"></p>
            {{-- Own products: add one, export them and import a CSV (one column "name") --}}
            <div x-show="route.view === 'products'" class="space-y-2">
                <form @submit.prevent="createProduct()" class="flex gap-2">
                    <input x-model="newProductName" class="field min-w-0 flex-1" maxlength="255" required :placeholder="$t('New product')" :aria-label="$t('New product')">
                    <button class="button-secondary" x-text="$t('Add')"></button>
                </form>
                <details class="text-sm">
                    <summary class="cursor-pointer text-stone-600 underline" x-text="$t('Export and import')"></summary>
                    <div class="mt-2 space-y-2 rounded-lg border border-stone-200 bg-white p-3">
                        <p class="text-stone-500" x-text="$t('A CSV file with one product name per line (column “name”). Photos are not included.')"></p>
                        <div class="flex flex-wrap gap-2">
                            <button type="button" class="button-secondary" @click="exportProducts()" :disabled="!ownProducts.length" x-text="$t('Export own products')"></button>
                            <label class="button-secondary cursor-pointer">
                                <span x-text="$t('Import and add')"></span>
                                <input type="file" accept=".csv,text/csv,text/plain" class="sr-only" @change="importProducts($event, 'add')">
                            </label>
                            <label class="button-secondary cursor-pointer">
                                <span x-text="$t('Import and replace own')"></span>
                                <input type="file" accept=".csv,text/csv,text/plain" class="sr-only" @change="importProducts($event, 'replace')">
                            </label>
                        </div>
                    </div>
                </details>
            </div>
            <form x-show="route.view === 'stores'" @submit.prevent="createStore()" class="flex gap-2">
                <input x-model="newStore.name" class="field min-w-0 flex-1" maxlength="255" required :placeholder="$t('New shop, e.g. Amazon')" :aria-label="$t('Name')">
                <input x-model="newStore.code" class="field w-28" maxlength="10" :placeholder="$t('Code (optional)')" :aria-label="$t('Code (optional)')">
                <button class="button-secondary" x-text="$t('Add')"></button>
            </form>
            {{-- Products: a keyboard scanner's code searches by code (scanner/wedge.js); the ✕ sits left of the scan button --}}
            <x-search-field model="catalogSearch" x-on:input="catalogLimit = 200" autocomplete="off" end="route.view === 'products' ? '3rem' : null"
                x-bind:data-wedge="route.view === 'products' ? '' : null" x-on:code-scanned="handleScan($event.detail.raw)"
                x-bind:placeholder="{ units: $t('Search units'), stores: $t('Search shops'), products: $t('Search products') }[route.view]"
                x-bind:aria-label="{ units: $t('Search units'), stores: $t('Search shops'), products: $t('Search products') }[route.view]">
                {{-- «Code scannen»: the camera scanner searches by code (handleScan: the code goes into the search) --}}
                <button x-show="route.view === 'products'" type="button" class="icon-button absolute end-1 top-1/2 m-0 -translate-y-1/2 text-stone-600" data-scan-search
                    @click="scanCode((result) => handleScan(result.raw, { format: result.format }), { title: $t('Search by code') })"
                    :aria-label="$t('Scan code')" :title="$t('Scan code')"><x-scan-icon /></button>
            </x-search-field>

            <p x-show="!catalog.length" class="py-6 text-center text-stone-500" x-text="{ units: $t('No units found.'), stores: $t('No shops found.'), products: $t('No products found.') }[route.view]"></p>

            <template x-if="['products', 'units', 'stores'].includes(route.view) && catalog.length">
                <div class="space-y-4">
                    <ul x-show="shownCatalog.some((entry) => !entry.is_public)" class="divide-y divide-stone-200 overflow-hidden rounded-lg border border-stone-200 bg-white">
                        <template x-for="entry in shownCatalog.filter((entry) => !entry.is_public)" :key="entry.id">
                            <x-swipe-row actions="catalogActions(entry)">
                                <span class="flex min-w-0 flex-1 items-center gap-3 py-2 pl-4 pointer-coarse:pr-4">
                                    <img x-show="route.view === 'stores' && storeIconUrl(entry)" :src="storeIconUrl(entry)" alt="" class="h-6 w-auto max-w-20 shrink-0 rounded bg-white object-contain">
                                    <span x-show="entry.code" class="grid h-5 min-w-5 shrink-0 place-items-center rounded bg-orange-100 px-1 text-xs font-semibold text-orange-800" x-text="entry.code"></span>
                                    <img x-show="entry.image" :src="imageUrl(entry.image, 'thumb')" @click.stop="openImage(entry.image)" :alt="$t('Show photo')" loading="lazy" decoding="async" class="size-10 shrink-0 cursor-zoom-in rounded-md bg-stone-100 object-cover">
                                    <span x-show="route.view !== 'products'" class="min-w-0 flex-1 truncate py-1" x-text="entry.name"></span>
                                    {{-- Products: the name opens the product dialog (name and codes) --}}
                                    <template x-if="route.view === 'products'">
                                        <button type="button" class="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-left" @click="openProduct(entry)" :aria-label="$t('Edit “:name”', { name: entry.name })">
                                            <span class="min-w-0 truncate" x-text="entry.name"></span>
                                            <span x-show="codeCountOf(entry.name)" class="flex shrink-0 items-center gap-0.5 text-xs text-stone-500" :title="$t(':count codes', { count: codeCountOf(entry.name) })">
                                                <x-barcode-icon class="size-4" /><span x-text="codeCountOf(entry.name)"></span>
                                            </span>
                                        </button>
                                    </template>
                                    <template x-if="route.view === 'products'"><x-category-button /></template>
                                </span>
                            </x-swipe-row>
                        </template>
                    </ul>
                    {{-- Names with codes but no product of the user (a household member's, a deleted one): read only --}}
                    <div x-show="shownCatalog.some((entry) => entry.code_only)">
                        <h2 class="mb-2 text-sm font-medium text-stone-600" x-text="$t('Codes without product')"></h2>
                        <ul class="divide-y divide-stone-200 overflow-hidden rounded-lg border border-stone-200 bg-white text-stone-600">
                            <template x-for="entry in shownCatalog.filter((entry) => entry.code_only)" :key="entry.id">
                                <li class="flex items-center gap-3 px-4 py-3">
                                    <button type="button" class="-my-3 flex min-h-11 min-w-0 flex-1 items-center gap-2 text-left" @click="openProduct(entry)" :aria-label="$t('Codes of :name', { name: entry.name })">
                                        <span class="min-w-0 truncate" x-text="entry.name"></span>
                                        <span class="flex shrink-0 items-center gap-0.5 text-xs text-stone-500" :title="$t(':count codes', { count: codeCountOf(entry.name) })">
                                            <x-barcode-icon class="size-4" /><span x-text="codeCountOf(entry.name)"></span>
                                        </span>
                                    </button>
                                </li>
                            </template>
                        </ul>
                    </div>
                    <div x-show="shownCatalog.some((entry) => entry.is_public && !entry.code_only)">
                        <h2 class="mb-2 text-sm font-medium text-stone-600" x-text="$t('Standard')"></h2>
                        <ul class="divide-y divide-stone-200 overflow-hidden rounded-lg border border-stone-200 bg-white text-stone-600">
                            <template x-for="entry in shownCatalog.filter((entry) => entry.is_public && !entry.code_only)" :key="entry.id">
                                <li class="flex items-center gap-3 px-4 py-3" :class="route.view === 'stores' && storeHidden(entry) && 'text-stone-400'">
                                    <img x-show="entry.image" :src="imageUrl(entry.image, 'thumb')" @click="openImage(entry.image)" :alt="$t('Show photo')" loading="lazy" decoding="async" class="-my-1 size-10 shrink-0 cursor-zoom-in rounded-md bg-stone-100 object-cover">
                                    <img x-show="route.view === 'stores' && storeIconUrl(entry)" :src="storeIconUrl(entry)" alt="" class="h-6 w-auto max-w-20 shrink-0 rounded bg-white object-contain">
                                    <span x-show="route.view !== 'products'" class="min-w-0 flex-1 truncate" x-text="entry.name"></span>
                                    {{-- Standard products: the dialog shows the name and the codes (codes point to the name) --}}
                                    <template x-if="route.view === 'products'">
                                        <button type="button" class="-my-3 flex min-h-11 min-w-0 flex-1 items-center gap-2 text-left" @click="openProduct(entry)" :aria-label="$t('Codes of :name', { name: entry.name })">
                                            <span class="min-w-0 truncate" x-text="entry.name"></span>
                                            <span x-show="codeCountOf(entry.name)" class="flex shrink-0 items-center gap-0.5 text-xs text-stone-500" :title="$t(':count codes', { count: codeCountOf(entry.name) })">
                                                <x-barcode-icon class="size-4" /><span x-text="codeCountOf(entry.name)"></span>
                                            </span>
                                        </button>
                                    </template>
                                    <template x-if="route.view === 'products'"><x-category-button /></template>
                                    {{-- Standard shops can be hidden from the shop choice (per user) --}}
                                    <label x-show="route.view === 'stores'" class="flex shrink-0 cursor-pointer items-center gap-2 text-sm text-stone-600">
                                        <input type="checkbox" class="size-4 accent-emerald-700" :checked="!storeHidden(entry)" @change="toggleStoreHidden(entry)">
                                        <span x-text="$t('Show')"></span>
                                    </label>
                                </li>
                            </template>
                        </ul>
                    </div>
                </div>
            </template>
            {{-- Infinite scroll: the next rows load before this block comes into view; the search always covers all entries. --}}
            <div x-show="catalog.length > shownCatalog.length" class="space-y-2 text-center"
                x-init="new IntersectionObserver((entries) => entries.some((entry) => entry.isIntersecting) && catalog.length > shownCatalog.length && showMoreCatalog(), { rootMargin: '600px' }).observe($el)">
                <p class="text-sm text-stone-500" x-text="$t('Showing :shown of :total.', { shown: shownCatalog.length, total: catalog.length })"></p>
                <button type="button" class="button-secondary inline-flex items-center gap-2" @click="showMoreCatalog()" :disabled="catalogLoading" :aria-busy="catalogLoading">
                    <x-spinner x-show="catalogLoading" />
                    <span x-text="$t('Show more')"></span>
                </button>
            </div>
        </section>

        @include('partials.planner')
        @include('partials.offers')
        @include('partials.recipe-history')

        {{-- A server page (login, account, …) was opened without a connection: the service worker served the app shell. --}}
        <section x-show="route.view === 'offline'" class="space-y-4 py-8 text-center">
            <p class="text-lg font-semibold" x-text="$t('This page needs an internet connection.')"></p>
            <p class="text-stone-600" x-text="$t('Your lists are still available offline.')"></p>
            <div class="flex flex-wrap justify-center gap-2 pt-2">
                <button type="button" class="button-secondary" @click="location.reload()" x-text="$t('Try again')"></button>
                <a href="/" class="button" x-text="$t('Back to the lists')"></a>
            </div>
        </section>
    </main>

    {{-- Overview tabs (resources/js/navigation.js), a floating bar at the bottom: lists and Vorrat always, Menüplan for
         verified accounts, the planner with the assistant; before /me answers the flags cached on the device (no jumping);
         switching goes via the lists. Hidden while the on-screen keyboard is open (watchKeyboard, tab-bar.js). Toasts,
         the install hint and the update notice sit above it (--tab-bar-space); dialogs are in the top layer above it. --}}
    <nav x-show="showTabBar" data-tab-bar class="tab-bar" :aria-label="$t('Overview')">
        <template x-for="entry in tabs" :key="entry.tab">
            <a :href="entry.href" @click.prevent="openTab(entry.href)" class="tab" :class="tab === entry.tab && 'tab-active'" :aria-current="tab === entry.tab && 'page'">
                <svg viewBox="0 0 24 24" class="size-[1.375rem] shrink-0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <g x-show="entry.tab === 'lists'"><path d="M10 6h10M10 12h10M10 18h10"/><path d="M4 6l1.2 1.2L7.5 5M4 12l1.2 1.2 2.3-2.2M4 18l1.2 1.2 2.3-2.2"/></g>
                    <g x-show="entry.tab === 'pantry'"><rect x="3" y="4" width="18" height="4.5" rx="1"/><path d="M4.5 8.5V19a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1V8.5"/><path d="M10 12.5h4"/></g>
                    <g x-show="entry.tab === 'planner'"><path d="M11 3.5l1.9 4.6 4.6 1.9-4.6 1.9L11 16.5l-1.9-4.6L4.5 10l4.6-1.9z"/><path d="M18.5 14.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z"/></g>
                    <g x-show="entry.tab === 'recipes'"><rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/></g>
                </svg>
                <span class="max-w-full truncate" x-text="$t(entry.label)"></span>
            </a>
        </template>
    </nav>

    {{-- First visit: install hint for the current platform (above the tab bar and the «+» of the quick add, `--fab-space`) --}}
    <div x-show="$store.install.showHint && ['lists', 'list'].includes(route.view) && !$store.undo.toast && !$store.notice.text && !$store.update.visible" x-transition
        class="fixed inset-x-3 bottom-[calc(0.75rem+var(--tab-bar-space)+var(--fab-space,0px)+env(safe-area-inset-bottom))] z-20 mx-auto max-w-xl rounded-lg bg-stone-900 p-4 text-sm text-white shadow-lg">
        <p class="mb-1 font-semibold" x-text="$t('Install :app as an app')"></p>
        <p x-show="$store.install.prompt" x-text="$t('Works offline and starts from your home screen.')"></p>
        <p x-show="!$store.install.prompt" x-text="$t($store.install.current.steps[0]) + ' ' + ($store.install.current.steps[1] ? $t($store.install.current.steps[1]) : '')"></p>
        <p class="mt-2 text-xs text-stone-300" x-text="$t('You can find these instructions in the settings at any time.')"></p>
        <div class="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <button type="button" x-show="$store.install.prompt" class="rounded-lg bg-white px-3 py-1.5 font-medium text-stone-900" @click="$store.install.install()" x-text="$t('Install now')"></button>
            <a href="#/install" class="font-medium underline" @click="$store.install.dismiss()" x-text="$t('Instructions')"></a>
            <button type="button" class="ml-auto font-medium underline" @click="$store.install.dismiss()" x-text="$t('Got it')"></button>
        </div>
    </div>

    {{-- Edit item --}}
    <dialog x-ref="editDialog" class="dialog" @close="editing = null">
        <template x-if="editing">
            <form @submit.prevent="saveItem()" class="space-y-4">
                <x-dialog-header close="closeEdit()" x-text="$t('Edit item')" />
                <label class="block">
                    <span class="label" x-text="$t('Name')"></span>
                    <span class="relative block" @click.outside="close()" x-data="suggestField({ source: 'product', get: () => editing.name, set: (value) => editing.name = value })">
                        <input x-model="editing.name" class="field w-full" required autocomplete="off" autocorrect="off"
                            role="combobox" aria-autocomplete="list" aria-controls="edit-suggestions" :aria-expanded="visible"
                            :aria-activedescendant="active >= 0 ? `edit-suggestions-${active}` : null"
                            @input="input()" @blur="blur()" @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)"
                            @keydown.enter="enter($event)" @keydown.escape="if (visible) { $event.preventDefault(); close() }">
                        <x-suggestions id="edit-suggestions" />
                    </span>
                </label>
                <div class="flex gap-3">
                    <label class="block min-w-0 w-1/2">
                        <span class="label" x-text="$t('Amount')"></span>
                        <input x-model="editing.amount" inputmode="decimal" class="field w-full">
                    </label>
                    <label class="block min-w-0 w-1/2">
                        <span class="label" x-text="$t('Unit')"></span>
                        <span class="relative block" @click.outside="close()"
                            x-data="suggestField({ source: 'unit', get: () => editing.unit ?? '', set: (value) => editing.unit = value, units: () => unitNames })">
                            <input x-model="editing.unit" class="field w-full" autocomplete="off" autocorrect="off" autocapitalize="off"
                                role="combobox" aria-autocomplete="list" aria-controls="unit-suggestions" :aria-expanded="visible"
                                :aria-activedescendant="active >= 0 ? `unit-suggestions-${active}` : null"
                                @input="input()" @focus="input()" @blur="blur()" @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)"
                                @keydown.enter="enter($event)" @keydown.escape="if (visible) { $event.preventDefault(); close() }">
                            <x-suggestions id="unit-suggestions" />
                        </span>
                    </label>
                </div>
                {{-- Category of the product (all lists): from its product, otherwise guessed from the name --}}
                <label class="block">
                    <span class="label" x-text="$t('Category for all “:name”', { name: editing.name.trim() || '…' })"></span>
                    <select x-model="editing.category" class="field w-full">
                        <template x-for="key in categoryOrder" :key="key">
                            <option :value="key" x-text="categoryLabel(key)" :selected="key === editing.category"></option>
                        </template>
                    </select>
                </label>
                {{-- Shops: picked ones as chips; a typed unknown shop becomes an own shop without code (not for items of the Vorrat) --}}
                <div x-show="!itemInPantry(editing)">
                    <label for="edit-store" class="label" x-text="$t('Shops')"></label>
                    <div x-show="editing.stores.length" class="mb-2 flex flex-wrap gap-1.5">
                        <template x-for="tag in editing.stores" :key="tag">
                            <span class="flex max-w-full items-center gap-1 rounded-full bg-orange-100 py-0.5 pr-1 pl-2.5 text-sm text-orange-900">
                                <img x-show="storeIcon(tag)" :src="storeIcon(tag)" alt="" class="-ml-1.5 h-5 w-auto max-w-16 shrink-0 rounded bg-white object-contain">
                                <span class="truncate" x-text="storeLabel(tag)"></span>
                                <button type="button" class="grid size-6 shrink-0 place-items-center rounded-full hover:bg-orange-200" @click="removeEditingStore(tag)"
                                    :aria-label="$t('Remove :name', { name: storeLabel(tag) })">✕</button>
                            </span>
                        </template>
                    </div>
                    <span class="relative block" @click.outside="close()"
                        x-data="suggestField({ source: 'store', get: () => editing.storeText, set: (value) => editing.storeText = value, stores: () => editingStoreChoices, onPick: (option) => addEditingStore(storeTag(option)) })">
                        <input id="edit-store" x-model="editing.storeText" class="field w-full" maxlength="255" autocomplete="off" autocorrect="off"
                            :placeholder="editing.stores.length ? $t('Add another shop') : $t('Choose or type a shop')"
                            role="combobox" aria-autocomplete="list" aria-controls="store-suggestions" :aria-expanded="visible"
                            :aria-activedescendant="active >= 0 ? `store-suggestions-${active}` : null"
                            @input="input()" @focus="input()" @blur="blur()" @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)"
                            @keydown.enter="if (active < 0 && editing.storeText.trim()) { $event.preventDefault(); close(); addTypedStore() } else enter($event)"
                            @keydown.escape="if (visible) { $event.preventDefault(); close() }">
                        <x-suggestions id="store-suggestions" />
                    </span>
                </div>
                <label class="block">
                    <span class="label" x-text="$t('Note')"></span>
                    {{-- Grows with the text (field-sizing), line breaks are kept --}}
                    <textarea x-model="editing.note" rows="1" class="field block max-h-40 w-full resize-none field-sizing-content" maxlength="255"></textarea>
                </label>
                <p x-show="editing.recipes.length && !itemInPantry(editing)" class="text-sm">
                    <span class="text-stone-500" x-text="$t('Recipes') + ': '"></span>
                    <template x-for="(recipe, index) in editing.recipes" :key="index">
                        <span>
                            <span x-show="index > 0">, </span>
                            {{-- Saved recipe: Menüplan tab with its dialog, otherwise the recipe app (own recipes) or the name --}}
                            <a x-show="recipeHref(recipe)" :href="recipeHref(recipe)" @click.prevent="openRecipe(recipe)" class="font-medium text-violet-700 underline" x-text="recipe.name"></a>
                            <a x-show="!recipeHref(recipe) && recipe.url" :href="recipe.url" target="_blank" rel="noopener" class="font-medium text-violet-700 underline" x-text="recipe.name"></a>
                            <span x-show="!recipeHref(recipe) && !recipe.url" x-text="recipe.name"></span>
                        </span>
                    </template>
                </p>
                {{-- Photo of the product: shown for every item with this name --}}
                <div x-show="loggedIn" class="flex items-center gap-3">
                    <img x-show="editing.image" :src="imageUrl(editing.image, 'thumb')" @click="openImage(editing.image)" :alt="$t('Show photo')" class="size-20 shrink-0 cursor-zoom-in rounded-lg bg-stone-100 object-cover">
                    <div class="min-w-0 space-y-1 text-sm">
                        <span class="label" x-text="$t('Photo for all “:name”', { name: editing.name.trim() || '…' })"></span>
                        <div class="flex flex-wrap gap-x-4 gap-y-1">
                            <span x-show="imageBusy" class="text-stone-500" x-text="$t('Saving …')"></span>
                            {{-- capture opens the camera directly (phones and tablets; desktops ignore it, so it is hidden there) --}}
                            <label x-show="!imageBusy" class="cursor-pointer font-medium underline pointer-fine:hidden" :class="$store.sync.online || 'opacity-50'">
                                <input type="file" accept="image/*" capture="environment" class="sr-only" @change="chooseImage($event)">
                                <span x-text="$t('Take photo')"></span>
                            </label>
                            <label x-show="!imageBusy" class="cursor-pointer font-medium underline" :class="$store.sync.online || 'opacity-50'">
                                <input type="file" accept="image/*" class="sr-only" @change="chooseImage($event)">
                                <span x-text="editing.image ? $t('Choose another photo') : $t('Choose photo')"></span>
                            </label>
                            <button type="button" x-show="editing.image && !imageBusy" class="text-red-700 underline" @click="removeImage()" x-text="$t('Remove photo')"></button>
                        </div>
                    </div>
                </div>
                {{-- Codes of the product of the item's (saved) name, when that product exists (product-codes-area.js) --}}
                <details x-show="productKnown(editing.codeName)" class="text-sm" data-item-codes>
                    <summary class="flex min-h-11 cursor-pointer items-center gap-2 text-stone-600">
                        <x-barcode-icon class="size-4" />
                        <span x-text="codeCountOf(editing.codeName) ? $t('Codes of “:name” (:count)', { name: editing.codeName, count: codeCountOf(editing.codeName) }) : $t('Codes of “:name”', { name: editing.codeName })"></span>
                    </summary>
                    <div class="mt-2"><x-product-codes name="editing.codeName" /></div>
                </details>
                {{-- «Löschen» as text action above the footer (the footer holds only «Abbrechen» and «Speichern») --}}
                <div class="flex flex-wrap items-center justify-between gap-x-3">
                    <button type="button" class="min-h-11 text-sm text-red-700 underline" @click="deleteItem()" x-text="$t('Delete')"></button>
                    <p x-show="editing.creator_email" class="min-w-0 text-xs text-stone-500" x-text="$t('Added by :email', { email: editing.creator_email })"></p>
                </div>
                <div class="dialog-footer">
                    <button type="button" class="button-secondary" @click="closeEdit()" x-text="$t('Cancel')"></button>
                    <button class="button" x-text="$t('Save')"></button>
                </div>
            </form>
        </template>
    </dialog>

    {{-- Share list (owner only, needs a connection) --}}
    <dialog x-ref="shareDialog" class="dialog">
        <template x-if="shareList">
            <div class="space-y-4">
                <x-dialog-header close="$refs.shareDialog.close()" x-text="$t('Share')" />
                <p x-show="!$store.sync.online" class="notice" x-text="$t('This needs an internet connection.')"></p>

                <ul x-show="shareList.members?.length" class="divide-y divide-stone-200 rounded-lg border border-stone-200">
                    <template x-for="email in shareList.members" :key="email">
                        <li class="flex items-center justify-between gap-2 px-3 py-2">
                            <span class="min-w-0 truncate" x-text="email"></span>
                            <button type="button" class="min-h-11 text-sm text-red-700 underline" @click="removeMember(email)" :disabled="busy" x-text="$t('Remove')"></button>
                        </li>
                    </template>
                </ul>

                {{-- Share with household: all members get access, also later ones --}}
                <div>
                    <span class="label" x-text="$t('Share with household')"></span>
                    <ul x-show="households.length" class="divide-y divide-stone-200 rounded-lg border border-stone-200">
                        <template x-for="household in households" :key="household.id">
                            <li>
                                <label class="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2">
                                    <input type="checkbox" class="size-5 shrink-0 accent-emerald-700" :checked="sharedWithHousehold(household)" :disabled="busy" @change="toggleHousehold(household)">
                                    <span class="min-w-0 truncate" x-text="household.name"></span>
                                </label>
                            </li>
                        </template>
                    </ul>
                    <p x-show="!households.length" class="text-sm text-stone-600">
                        <span x-text="$t('You are not a member of a household yet.')"></span>
                        <a href="/households" data-online class="font-medium underline" x-text="$t('Create household')"></a>
                    </p>
                </div>

                <form @submit.prevent="share()" class="space-y-2">
                    <label class="block">
                        <span class="label" x-text="$t('Invite by email')"></span>
                        <input x-model="shareEmail" type="email" class="field w-full" required autocomplete="email">
                    </label>
                    <p x-show="shareError" class="text-sm text-red-700" x-text="shareError"></p>
                    <div class="dialog-footer pt-2">
                        <button type="button" class="button-secondary" @click="$refs.shareDialog.close()" x-text="$t('Close')"></button>
                        <button class="button" :disabled="busy" x-text="$t('Invite')"></button>
                    </div>
                </form>
            </div>
        </template>
    </dialog>

    {{-- Name popup: «Neue Liste …», «Neuer Ort …», «Neuer Menüplan …» (resources/js/name-dialog.js) --}}
    <x-name-dialog />

    {{-- Camera scanner (resources/js/scanner/scan-dialog.js, `openScanner`) --}}
    <x-scan-dialog />
    <x-voice-sheet />

    {{-- Rename list (overview), product, unit or shop (with code) --}}
    <dialog x-ref="renameDialog" class="dialog" @close="renamingDoc = null">
        <template x-if="renamingDoc">
            <form @submit.prevent="saveRename()" class="space-y-4">
                <x-dialog-header close="$refs.renameDialog.close()" x-text="renamingDoc.collection === 'lists' ? $t('Rename') : $t('Edit')" />
                <label class="block">
                    <span class="label" x-text="$t('Name')"></span>
                    <input x-model="renamingDoc.name" class="field w-full" required>
                </label>
                {{-- Kind of a list (owner only) --}}
                <div x-show="renamingDoc.kind" role="radiogroup" :aria-label="$t('Kind of list')">
                    <span class="label" x-text="$t('Kind of list')"></span>
                    <div class="flex gap-1.5">
                        <template x-for="kind in ['shopping', 'pantry']" :key="kind">
                            <button type="button" role="radio" class="pill" :aria-checked="renamingDoc.kind === kind"
                                :class="renamingDoc.kind === kind ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-stone-300 bg-white'"
                                @click="renamingDoc.kind = kind" x-text="kind === 'pantry' ? $t('Pantry') : $t('Shopping list')"></button>
                        </template>
                    </div>
                </div>
                <label x-show="renamingDoc.collection === 'stores'" class="block">
                    <span class="label" x-text="$t('Code')"></span>
                    <input x-model="renamingDoc.code" class="field w-full" maxlength="10" :placeholder="$t('Optional, otherwise the name is shown')">
                </label>
                {{-- Own image shown on the items instead of the code --}}
                <div x-show="renamingDoc.collection === 'stores'" class="flex items-center gap-3">
                    <img x-show="renamingDoc.icon" :src="renamingDoc.icon" alt="" class="size-10 shrink-0 rounded bg-white object-contain">
                    <label class="button-secondary cursor-pointer">
                        <span x-text="renamingDoc.icon ? $t('Change image') : $t('Add image')"></span>
                        <input type="file" accept="image/*" class="sr-only" @change="pickStoreIcon($event)">
                    </label>
                    <button type="button" x-show="renamingDoc.icon" class="text-sm text-stone-600 underline" @click="renamingDoc.icon = null" x-text="$t('Remove image')"></button>
                </div>
                <div class="dialog-footer pt-2">
                    <button type="button" class="button-secondary" @click="$refs.renameDialog.close()" x-text="$t('Cancel')"></button>
                    <button class="button" x-text="$t('Save')"></button>
                </div>
            </form>
        </template>
    </dialog>

    {{-- Product (#/products, scan result): name (own products) and codes; standard products only their codes --}}
    <dialog x-ref="productDialog" class="dialog" @close="productDialog = null" data-product-dialog>
        <template x-if="productDialog">
            <form @submit.prevent="saveProduct()" class="space-y-4">
                <x-dialog-header close="closeProduct()" x-text="productDialog.own ? $t('Edit product') : $t('Product')" />
                <p x-show="productDialog.scanned" role="status" class="flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
                    <x-barcode-icon class="size-4 shrink-0" />
                    <span class="min-w-0 break-words" x-text="$t('Scanned code :code', { code: productDialog.scanned })"></span>
                </p>
                <label x-show="productDialog.own" class="block">
                    <span class="label" x-text="$t('Name')"></span>
                    <input x-model="productDialog.name" class="field w-full" maxlength="255" :required="productDialog.own">
                </label>
                <div x-show="!productDialog.own">
                    <span class="label" x-text="$t('Name')"></span>
                    <p class="font-medium" x-text="productDialog.name"></p>
                </div>
                <div>
                    <span class="label" x-text="$t('Codes')"></span>
                    <x-product-codes name="productDialog.original" />
                </div>
                <div class="dialog-footer pt-2">
                    <button type="button" class="button-secondary" @click="closeProduct()" x-text="productDialog.own ? $t('Cancel') : $t('Close')"></button>
                    <button x-show="productDialog.own" class="button" x-text="$t('Save')"></button>
                </div>
            </form>
        </template>
    </dialog>

    {{-- «Welches Produkt?» (plan 4.6, scanner/code-choice.js, product-codes-area.js chooseScanProduct): a scanned code several
         products have. Radio list with where the codes apply and whose they are; «Nur noch diese Zuordnung (für dich)»
         deletes the user's other own assignments of the code (never a household member's); an in-store code scanned with a
         current shop offers «Nur bei <Laden> merken». Used by the shopping scan, the Vorrat scan and keyboard-wedge scans;
         on top of the scan dialog (camera paused). --}}
    <dialog x-ref="productChoiceDialog" class="dialog" @close="productChoiceClosed()" data-product-choice-dialog>
        <template x-if="productChoice">
            <form @submit.prevent="submitProductChoice()" class="space-y-4">
                <x-dialog-header close="$refs.productChoiceDialog.close()" x-text="$t('Which product?')" />
                <p class="flex items-center gap-2 font-mono text-sm text-stone-700"><x-barcode-icon class="size-4 shrink-0" /><span class="min-w-0 break-all" x-text="productChoice.display"></span></p>
                <fieldset class="space-y-2">
                    <legend class="sr-only" x-text="$t('The code :code belongs to several products.', { code: productChoice.display })"></legend>
                    <template x-for="option in productChoice.options" :key="option.name">
                        <label class="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2"
                            :class="productChoice.selected === option.name ? 'border-emerald-700 bg-emerald-50' : 'border-stone-300 bg-white hover:bg-stone-50'" data-choice-option>
                            <input type="radio" name="product-choice" class="size-5 shrink-0 accent-emerald-700" :value="option.name" x-model="productChoice.selected">
                            <span class="min-w-0 flex-1">
                                <span class="block font-medium break-words" x-text="option.name"></span>
                                <span class="block text-xs text-stone-500" x-text="choiceInfo(option)"></span>
                            </span>
                        </label>
                    </template>
                </fieldset>
                <label class="flex min-h-11 items-center gap-3 text-sm">
                    <input type="checkbox" x-model="productChoice.only" class="size-5 accent-emerald-700" data-choice-only>
                    <span x-text="$t('Only this assignment (for you)')"></span>
                </label>
                <label x-show="choiceCanBind()" class="flex min-h-11 items-center gap-3 text-sm">
                    <input type="checkbox" x-model="productChoice.bind" class="size-5 accent-emerald-700" data-choice-bind>
                    <span x-text="$t('Remember only at :shop (in-store code)', { shop: storeLabel(productChoice.store) })"></span>
                </label>
                <div class="dialog-footer pt-2">
                    <button type="button" class="button-secondary" @click="$refs.productChoiceDialog.close()" x-text="$t('Close')"></button>
                    <button class="button" :disabled="!productChoice.selected" x-text="$t('Apply')"></button>
                </div>
            </form>
        </template>
    </dialog>

    {{-- Shopping scan (shopping-scan-area.js) on top of the scan dialog (camera paused): «Produkt zuordnen» for an unknown
         code, the shopping variant of «Neues Produkt» (name, category, «Code merken», «Nur bei <Laden>» for an in-store
         code with a current shop; no place or amount): «Auf die Liste (erledigt)» ticks the open item of the name or adds
         it as done. --}}
    <dialog x-ref="shopProductDialog" class="dialog" @close="shopProductClosed()" data-shop-product-dialog>
        <template x-if="shopProduct">
            <form @submit.prevent="submitShopProduct()" class="space-y-4">
                <x-dialog-header close="closeShopProduct()" x-text="$t('Assign product')" />
                <p class="flex items-center gap-2 font-mono text-sm text-stone-700"><x-barcode-icon class="size-4 shrink-0" /><span class="min-w-0 break-all" x-text="shopProduct.code.display"></span></p>
                <x-code-suggestion state="shopProduct" changed="shopProductNameChanged()" />
                <x-scan-product-fields state="shopProduct" changed="shopProductNameChanged()" guessed="shopCategoryGuessed()" prefix="shop-product-suggestions" />
                <label class="flex min-h-11 items-center gap-3 text-sm">
                    <input type="checkbox" x-model="shopProduct.remember" class="size-5 accent-emerald-700" data-scan-product-remember>
                    <span x-text="$t('Remember the code')"></span>
                </label>
                <label x-show="shopProduct.store && shopProduct.remember" class="flex min-h-11 items-center gap-3 text-sm">
                    <input type="checkbox" x-model="shopProduct.bind" class="size-5 accent-emerald-700" data-scan-product-bind>
                    <span x-text="$t('Remember only at :shop (in-store code)', { shop: storeLabel(shopProduct.store) })"></span>
                </label>
                <p x-show="shopProduct.error" role="alert" class="text-sm text-red-700" x-text="shopProduct.error"></p>
                <div class="dialog-footer pt-2">
                    <button type="button" class="button-secondary" @click="closeShopProduct()" x-text="$t('Cancel')"></button>
                    <button class="button" :disabled="!shopProduct.name.trim()" x-text="$t('On the list (done)')"></button>
                </div>
            </form>
        </template>
    </dialog>

    {{-- «Mit offenem Eintrag verbinden» (shopping scan): the open items of the list, the scanned product's category first;
         picking one ticks it (or counts a package) and remembers the code for its name. --}}
    <dialog x-ref="connectDialog" class="dialog" @close="connectClosed()" data-connect-dialog>
        <template x-if="connecting">
            <div class="space-y-4">
                <x-dialog-header close="closeConnect()" x-text="$t('Connect with an open item')" />
                <p class="flex items-center gap-2 font-mono text-sm text-stone-700"><x-barcode-icon class="size-4 shrink-0" /><span class="min-w-0 break-all" x-text="connecting.code.display"></span></p>
                <ul class="max-h-80 divide-y divide-stone-200 overflow-y-auto rounded-lg border border-stone-200">
                    <template x-for="item in connecting.options" :key="item.id">
                        <li><button type="button" class="flex min-h-11 w-full items-center gap-2 px-4 py-2 text-left hover:bg-stone-50" @click="connectTo(item)" data-connect-option>
                            <span class="min-w-0 flex-1 truncate" x-text="item.name"></span>
                            <span x-show="amount(item)" class="shrink-0 text-sm text-stone-500" x-text="amount(item)"></span>
                        </button></li>
                    </template>
                </ul>
                <p x-show="connecting.store" class="text-sm text-stone-600" x-text="$t('The in-store code is remembered for :shop.', { shop: storeLabel(connecting.store) })"></p>
                <p x-show="connecting.error" role="alert" class="text-sm text-red-700" x-text="connecting.error"></p>
                <div class="dialog-footer">
                    <button type="button" class="button-secondary" @click="closeConnect()" x-text="$t('Close')"></button>
                </div>
            </div>
        </template>
    </dialog>

    {{-- «Code zuweisen»: an unknown scanned code goes to an existing or a new product --}}
    <dialog x-ref="assignDialog" class="dialog" @close="assigning = null">
        <template x-if="assigning">
            <form @submit.prevent="saveAssign()" class="space-y-4">
                <x-dialog-header close="$refs.assignDialog.close()" x-text="$t('Assign code')" />
                <div class="flex items-center gap-2">
                    <p class="flex min-w-0 flex-1 items-center gap-2 font-mono text-sm"><x-barcode-icon class="size-4 shrink-0" /><span class="min-w-0 break-all" x-text="assigning.display"></span></p>
                    {{-- Scan the code again with the camera (e.g. a keyboard scanner misread it) --}}
                    <button type="button" class="icon-button text-stone-600" data-scan-assign @click="scanCode((result) => rescanAssign(result))"
                        :aria-label="$t('Scan the code again')" :title="$t('Scan the code again')"><x-scan-icon /></button>
                </div>
                <x-code-suggestion state="assigning" />
                <label class="block">
                    <span class="label" x-text="$t('Product')"></span>
                    <span class="relative block" @click.outside="close()" x-data="suggestField({ source: 'product', get: () => assigning.name, set: (value) => assigning.name = value })">
                        <input x-model="assigning.name" class="field w-full" required maxlength="255" autocomplete="off" autocorrect="off" :placeholder="$t('Choose or type a product')"
                            role="combobox" aria-autocomplete="list" aria-controls="assign-suggestions" :aria-expanded="visible"
                            :aria-activedescendant="active >= 0 ? `assign-suggestions-${active}` : null"
                            @input="input(); assigning.error = ''" @focus="input()" @blur="blur()" @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)"
                            @keydown.enter="enter($event)" @keydown.escape="if (visible) { $event.preventDefault(); close() }">
                        <x-suggestions id="assign-suggestions" />
                    </span>
                </label>
                <label class="block">
                    <span class="label" x-text="$t('Applies')"></span>
                    <select x-model="assigning.store" class="field h-11 w-full">
                        <option value="" x-text="$t('Everywhere')"></option>
                        <template x-for="option in codeStoreOptions()" :key="option.tag">
                            <option :value="option.tag" x-text="$t('Only at :shop', { shop: option.label })"></option>
                        </template>
                    </select>
                </label>
                <p x-show="assigning.error" role="alert" class="text-sm text-red-700" x-text="assigning.error"></p>
                <div class="dialog-footer pt-2">
                    <button type="button" class="button-secondary" @click="$refs.assignDialog.close()" x-text="$t('Cancel')"></button>
                    <button class="button" :disabled="!assigning.name.trim()" x-text="$t('Assign')"></button>
                </div>
            </form>
        </template>
    </dialog>

    {{-- Add an offer to a list (offers pool): the offer details become the note --}}
    <dialog x-ref="offerToListDialog" class="dialog" @close="addingOffer = null; offerMergeList = null">
        <template x-if="addingOffer">
            <div class="space-y-4">
                <div>
                    <x-dialog-header close="$refs.offerToListDialog.close()" x-text="$t('Add “:name” to', { name: addingOffer.name })" />
                    <p x-show="addingOffer.note" class="mt-1 text-sm text-stone-500" x-text="addingOffer.note"></p>
                </div>
                <template x-if="!offerMergeList">
                    <ul class="divide-y divide-stone-200 overflow-hidden rounded-lg border border-stone-200">
                        <template x-for="target in offerLists" :key="target.id">
                            <li><button type="button" class="block w-full truncate px-4 py-3 text-left hover:bg-stone-50" @click="addOfferTo(target.id)" x-text="target.name"></button></li>
                        </template>
                        <li><button type="button" class="block w-full truncate px-4 py-3 text-left text-emerald-800 hover:bg-stone-50" @click="addOfferTo('')" x-text="'+ ' + $t('New list')"></button></li>
                    </ul>
                </template>
                <template x-if="offerMergeList">
                    <div class="space-y-3">
                        <p class="text-sm" x-text="$t('“:name” is already open on this list.', { name: addingOffer.name })"></p>
                        <div class="dialog-footer">
                            <button type="button" class="button-secondary" @click="addOfferTo(offerMergeList, false)" x-text="$t('Add anyway')"></button>
                            <button type="button" class="button" @click="addOfferTo(offerMergeList, true)" x-text="$t('Merge')"></button>
                        </div>
                    </div>
                </template>
                <div class="dialog-footer">
                    <button type="button" class="button-secondary" @click="$refs.offerToListDialog.close()" x-text="$t('Close')"></button>
                </div>
            </div>
        </template>
    </dialog>

    {{-- Move an item to another list --}}
    <dialog x-ref="moveDialog" class="dialog" @close="moving = null">
        <template x-if="moving">
            <div class="space-y-4">
                <x-dialog-header close="$refs.moveDialog.close()" x-text="$t('Move “:name” to', { name: moving.name })" />
                <ul class="divide-y divide-stone-200 overflow-hidden rounded-lg border border-stone-200">
                    <template x-for="target in lists.filter((list) => list.id !== moving.shopping_list_id)" :key="target.id">
                        <li><button type="button" class="block w-full truncate px-4 py-3 text-left hover:bg-stone-50" @click="moveItem(target.id)" x-text="target.name"></button></li>
                    </template>
                </ul>
                <div class="dialog-footer">
                    <button type="button" class="button-secondary" @click="$refs.moveDialog.close()" x-text="$t('Close')"></button>
                </div>
            </div>
        </template>
    </dialog>

    {{-- Category of a product (products view) --}}
    <dialog x-ref="categoryDialog" class="dialog" @close="pickingCategory = null">
        <template x-if="pickingCategory">
            <div class="space-y-4">
                <x-dialog-header close="$refs.categoryDialog.close()" x-text="$t('Category for all “:name”', { name: pickingCategory.name })" />
                <ul class="divide-y divide-stone-200 overflow-hidden rounded-lg border border-stone-200">
                    <template x-for="key in categoryOrder" :key="key">
                        <li>
                            <button type="button" class="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-stone-50" @click="pickCategory(key)"
                                :aria-pressed="key === pickingCategory.category">
                                <span x-text="categoryLabel(key)"></span>
                                <span x-show="key === pickingCategory.category" class="text-emerald-700" aria-hidden="true">✓</span>
                            </button>
                        </li>
                    </template>
                </ul>
                <div class="dialog-footer">
                    <button type="button" class="button-secondary" @click="$refs.categoryDialog.close()" x-text="$t('Close')"></button>
                </div>
            </div>
        </template>
    </dialog>

    {{-- Product photo in full view (resources/js/lightbox.js) --}}
    <dialog x-ref="lightbox" class="m-0 h-dvh max-h-none w-screen max-w-none overflow-hidden bg-transparent p-0 backdrop:bg-black/90"
        @close="$store.lightbox.closed()" :aria-label="$t('Photo')">
        <template x-if="$store.lightbox.image">
            <div class="relative size-full touch-none select-none"
                @pointerdown="$store.lightbox.down($event)" @pointermove="$store.lightbox.move($event)"
                @pointerup="$store.lightbox.up($event)" @pointercancel="$store.lightbox.up($event)" @wheel.prevent="$store.lightbox.wheel($event)">
                <div class="absolute inset-0 grid p-2 pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(0.5rem,env(safe-area-inset-bottom))]"
                    :class="$store.lightbox.gesture || 'transition-transform duration-150 motion-reduce:transition-none'"
                    :style="`transform: ${$store.lightbox.transform}`">
                    {{-- Thumbnail at once (and offline), the large image on top as soon as it is loaded --}}
                    <img :src="imageUrl($store.lightbox.image, 'thumb')" alt="" draggable="false" class="col-start-1 row-start-1 size-full object-contain">
                    <img :src="imageUrl($store.lightbox.image)" alt="" draggable="false" x-show="$store.lightbox.loaded" @load="$store.lightbox.loaded = true"
                        class="col-start-1 row-start-1 size-full object-contain">
                </div>
            </div>
        </template>
        <button type="button" class="absolute top-[max(0.75rem,env(safe-area-inset-top))] right-3 grid size-11 place-items-center rounded-full bg-black/50 text-white"
            @click="$store.lightbox.close()" :aria-label="$t('Close')">
            <svg viewBox="0 0 24 24" class="size-6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>
        </button>
    </dialog>

    {{-- "…" menu of a row (desktop) --}}
    <div x-ref="menu" x-show="menu" x-transition.opacity.duration.100ms role="menu" :style="menu?.style"
        class="fixed z-30 w-52 overflow-hidden rounded-lg border border-stone-200 bg-white py-1 shadow-lg"
        @click.outside="menu = null" @keydown.escape.window="menu = null" @scroll.window="menu = null" @resize.window="menu = null">
        <template x-for="action in menu?.actions ?? []" :key="action.label">
            <button type="button" role="menuitem" class="menu-item" :class="[action.danger && 'text-red-700', action.online && !$store.sync.online && 'opacity-50']" @click="runMenu(action)" x-text="action.label"></button>
        </template>
    </div>

    {{-- New version available (update-notice.js): a small pill above the tab bar, only while the server is reachable
         (not offline, no sync error); «Später» hides it for this session (~12 h). Not while a toast shows; the install hint
         waits while it shows. The wrapper lets taps through, only the pill takes them. --}}
    <div x-show="$store.update.visible && !$store.undo.toast && !$store.notice.text" x-transition.opacity
        data-update-notice class="pointer-events-none fixed inset-x-3 bottom-[calc(0.75rem+var(--tab-bar-space)+var(--item-search-space,0px)+env(safe-area-inset-bottom))] z-30 mx-auto flex max-w-xl justify-center">
        <div role="status" aria-live="polite" class="pointer-events-auto flex max-w-full items-center gap-1 rounded-full bg-emerald-800 py-0.5 pr-1 pl-4 text-sm text-white shadow-lg">
            <span class="min-w-0 truncate" x-text="$t('New version available')"></span>
            <button type="button" class="min-h-11 shrink-0 rounded-full px-3 font-semibold underline" @click="$store.update.reload()" x-text="$t('Reload')"></button>
            <button type="button" class="min-h-11 shrink-0 rounded-full px-3 text-emerald-100" @click="$store.update.later()" x-text="$t('Later')"></button>
        </div>
    </div>

    {{-- Short notices (e.g. offline) --}}
    <div x-show="$store.notice.text" x-transition role="alert" data-notice
        class="fixed inset-x-3 bottom-[calc(0.75rem+var(--tab-bar-space)+var(--item-search-space,0px)+env(safe-area-inset-bottom))] z-50 mx-auto flex max-w-xl items-center gap-3 rounded-lg bg-stone-900 px-4 py-1 text-sm text-white shadow-lg"
        @click="$store.notice.text = null">
        <span class="min-w-0 flex-1 py-2 break-words" x-text="$store.notice.text"></span>
        {{-- Optional action, e.g. «Zuweisen» for a scanned unknown code --}}
        <button type="button" x-show="$store.notice.action" class="-mx-1 min-h-11 shrink-0 px-1 font-semibold text-emerald-300 uppercase"
            @click.stop="$store.notice.run()" x-text="$store.notice.action?.label"></button>
    </div>

    {{-- Undo deletion; also short hints with a second action (Vorrat: «<name> aufgebraucht.» with «Nachkaufen», pantry-hint.js) --}}
    <div x-show="$store.undo.toast" x-transition role="status" aria-live="polite" data-undo-toast
        class="fixed inset-x-3 bottom-[calc(0.75rem+var(--tab-bar-space)+var(--item-search-space,0px)+env(safe-area-inset-bottom))] z-40 mx-auto flex max-w-xl items-center gap-3 rounded-lg bg-stone-900 px-4 py-1 text-sm text-white shadow-lg">
        <span class="min-w-0 flex-1 py-2 break-words line-clamp-2" x-text="$store.undo.toast?.message"></span>
        <button type="button" x-show="$store.undo.toast?.action" class="-mx-1 min-h-11 shrink-0 px-1 font-semibold text-emerald-300 uppercase" @click="$store.undo.runAction()" x-text="$store.undo.toast?.action?.label"></button>
        <button type="button" class="-mx-1 min-h-11 shrink-0 px-1 font-semibold text-emerald-300 uppercase" @click="$store.undo.undo()" x-text="$t('Undo')"></button>
    </div>

</body>
</html>
