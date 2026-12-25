{{-- Settings and install instructions (part of the app shell, available offline). --}}
<section x-show="route.view === 'settings'" class="space-y-6">
    {{-- Logged in: "Manage account" at the bottom (partials/account.blade.php) --}}
    <div x-show="!loggedIn">
        <h2 class="mb-2 text-sm font-medium text-stone-600" x-text="$t('Account')"></h2>
        <p class="rounded-lg border border-stone-200 bg-white p-4">
            <span x-text="$t('Log in to sync your lists across devices and share them.')"></span>
            <a href="/login" data-online class="font-medium underline" x-text="$t('Log in')"></a>
            {{-- AUTH_LOCAL_REGISTRATION=false: the provider's signup or no link (App\Auth\Registration) --}}
            @if ($registerUrl = App\Auth\Registration::url())
                · <a href="{{ $registerUrl }}" data-online class="font-medium underline" x-text="$t('Register')"></a>
            @endif
        </p>
    </div>

    <div class="divide-y divide-stone-200 overflow-hidden rounded-lg border border-stone-200 bg-white">
        {{-- Households page is server rendered (needs a connection) --}}
        <a x-show="loggedIn" href="/households" data-online class="flex items-center justify-between gap-3 p-4 hover:bg-stone-50">
            <span>
                <span class="block">
                    <span x-text="`🏠 ${$t('Households')}`"></span>
                    <span x-show="$store.sync.user?.household_invitations" class="ml-1 rounded-full bg-emerald-700 px-2 py-0.5 text-xs text-white"
                        x-text="$store.sync.user?.household_invitations === 1 ? $t('1 invitation') : $t(':count invitations', { count: $store.sync.user?.household_invitations })"></span>
                </span>
                <span class="block text-sm text-stone-500" x-text="households.length
                    ? households.map((household) => household.name).join(', ')
                    : $t('Share lists with your family or flat in one go')"></span>
            </span>
            <span aria-hidden="true">›</span>
        </a>
        {{-- Products, units and shops suggested when adding items --}}
        <a href="#/products" class="flex items-center justify-between gap-3 p-4 hover:bg-stone-50">
            <span>
                <span class="block" x-text="`🥕 ${$t('Products')}`"></span>
                <span class="block text-sm text-stone-500" x-text="$t('Own products, photos, import and export')"></span>
            </span>
            <span aria-hidden="true">›</span>
        </a>
        <a href="#/units" class="flex items-center justify-between gap-3 p-4 hover:bg-stone-50">
            <span>
                <span class="block" x-text="`⚖️ ${$t('Units')}`"></span>
                <span class="block text-sm text-stone-500" x-text="$t('Suggested after the amount')"></span>
            </span>
            <span aria-hidden="true">›</span>
        </a>
        <a href="#/stores" class="flex items-center justify-between gap-3 p-4 hover:bg-stone-50">
            <span>
                <span class="block" x-text="`🏪 ${$t('Shops')}`"></span>
                <span class="block text-sm text-stone-500" x-text="$t('Own shops and which standard shops are offered')"></span>
            </span>
            <span aria-hidden="true">›</span>
        </a>
        <a href="#/categories" class="flex items-center justify-between gap-3 p-4 hover:bg-stone-50">
            <span>
                <span class="block" x-text="`🧺 ${$t('Categories')}`"></span>
                <span class="block text-sm text-stone-500" x-text="$t('Order when sorting by category')"></span>
            </span>
            <span aria-hidden="true">›</span>
        </a>
        {{-- Offers the week planner uses: own sub page #/offer-settings (needs an account, the counts a connection) --}}
        <a x-show="loggedIn" href="#/offer-settings" class="flex items-center justify-between gap-3 p-4 hover:bg-stone-50">
            <span>
                <span class="block" x-text="`🏷️ ${$t('Offers for the planner')}`"></span>
                <span class="block text-sm text-stone-500" x-text="$t('Shops and region the week planner takes offers from')"></span>
            </span>
            <span aria-hidden="true">›</span>
        </a>
        <a href="#/install" class="flex items-center justify-between gap-3 p-4 hover:bg-stone-50">
            <span>
                <span class="block" x-text="`📲 ${$t('Install app')}`"></span>
                <span class="block text-sm text-stone-500" x-text="$store.install.installed ? $t('The app is installed on this device.') : $t('How to add :app to your home screen or dock')"></span>
            </span>
            <span aria-hidden="true">›</span>
        </a>
    </div>

    <div class="grid gap-4 min-[480px]:grid-cols-2">
        <label class="block">
            <span class="mb-2 block text-sm font-medium text-stone-600" x-text="$t('Language')"></span>
            <select class="field w-full" @change="setLocale($event.target.value)">
                <template x-for="(label, code) in $store.i18n.locales" :key="code">
                    <option :value="code" x-text="label" :selected="code === $store.i18n.locale"></option>
                </template>
            </select>
        </label>
        {{-- Country of the standard shops offered in the shop choice --}}
        <label class="block">
            <span class="mb-2 block text-sm font-medium text-stone-600" x-text="$t('Country of the shops')"></span>
            <select class="field w-full" @change="$store.prefs.set('country', $event.target.value)">
                <template x-for="option in [{ value: 'CH', label: $t('Switzerland') }, { value: 'DE', label: $t('Germany') }, { value: 'AT', label: $t('Austria') }]" :key="option.value">
                    <option :value="option.value" x-text="option.label" :selected="option.value === country"></option>
                </template>
            </select>
        </label>
    </div>

    <fieldset>
        <legend class="mb-2 text-sm font-medium text-stone-600" x-text="$t('Swipe or long press')"></legend>
        <div class="divide-y divide-stone-200 overflow-hidden rounded-lg border border-stone-200 bg-white">
            <template x-for="option in [
                { value: 'swipe', label: $t('Swipe left'), hint: $t('Edit, share and delete appear next to the row.') },
                { value: 'longpress', label: $t('Long press'), hint: $t('A menu with edit, share and delete opens.') },
            ]" :key="option.value">
                <label class="flex cursor-pointer items-start gap-3 p-4 hover:bg-stone-50">
                    <input type="radio" name="row-actions" class="mt-1 accent-emerald-700" :value="option.value"
                        :checked="$store.prefs.row_actions === option.value" @change="$store.prefs.set('row_actions', option.value)">
                    <span>
                        <span class="block" x-text="option.label"></span>
                        <span class="block text-sm text-stone-500" x-text="option.hint"></span>
                    </span>
                </label>
            </template>
        </div>
    </fieldset>

    {{-- «Barcode-Scanner»: keyboard-wedge scanners (scanner/wedge.js, on by default; off as an escape hatch), the
         beep of the camera scanner (scanner/scan-dialog.js, `scan_sound`, on by default), the Open Food Facts lookup of
         unknown codes (code-lookup.js, `code_lookup`, opt-in, off by default) and the ODbL attribution of the lookup and
         of the standard product codes (database/data/standard-product-codes.csv) --}}
    <fieldset data-settings-scanner>
        <legend class="mb-2 text-sm font-medium text-stone-600" x-text="$t('Barcode scanner')"></legend>
        <div class="divide-y divide-stone-200 overflow-hidden rounded-lg border border-stone-200 bg-white">
            <label class="flex cursor-pointer items-start gap-3 p-4 hover:bg-stone-50">
                <input type="checkbox" class="mt-1 size-4 accent-emerald-700" :checked="$store.prefs.scan_wedge !== false" @change="$store.prefs.set('scan_wedge', $event.target.checked)">
                <span>
                    <span class="block" x-text="$t('USB and Bluetooth scanners')"></span>
                    <span class="block text-sm text-stone-500" x-text="$t('USB and Bluetooth scanners type the code like a keyboard: a scan opens the product, in a code field it adds the code.')"></span>
                </span>
            </label>
            <label class="flex cursor-pointer items-start gap-3 p-4 hover:bg-stone-50">
                <input type="checkbox" class="mt-1 size-4 accent-emerald-700" :checked="$store.prefs.scan_sound !== false" @change="$store.prefs.set('scan_sound', $event.target.checked)" data-scan-sound>
                <span>
                    <span class="block" x-text="$t('Beep when scanning')"></span>
                    <span class="block text-sm text-stone-500" x-text="$t('A short beep when the camera has read a code. Phones that can vibrate also vibrate briefly.')"></span>
                </span>
            </label>
            <label class="flex cursor-pointer items-start gap-3 p-4 hover:bg-stone-50">
                <input type="checkbox" class="mt-1 size-4 accent-emerald-700" :checked="$store.prefs.code_lookup === true" @change="$store.prefs.set('code_lookup', $event.target.checked)" data-code-lookup>
                <span>
                    <span class="block" x-text="$t('Look up unknown codes at Open Food Facts')"></span>
                    <span class="block text-sm text-stone-500" x-text="$t('Suggests a name for a code the app does not know yet. Only the code is sent, from our server.')"></span>
                </span>
            </label>
            <p class="p-4 text-sm text-stone-500" data-off-attribution>
                <span x-text="$t('Data:')"></span>
                <a href="https://world.openfoodfacts.org" target="_blank" rel="noopener noreferrer" class="touch-target underline">Open Food Facts</a>
                (<a href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noopener noreferrer" class="touch-target underline">ODbL</a>).
                <span x-text="$t('The codes of the standard products also come from Open Food Facts.')"></span>
            </p>
        </div>
    </fieldset>

    {{-- Voice input (opt-in, AGENTS.md «Voice input»): the provider in the privacy text comes from `/me` `voice` --}}
    <template x-if="loggedIn && $store.sync.user?.voice">
        <fieldset>
            <legend class="mb-2 text-sm font-medium text-stone-600" x-text="$t('Voice input')"></legend>
            <div class="overflow-hidden rounded-lg border border-stone-200 bg-white">
                <label class="flex cursor-pointer items-start gap-3 p-4 hover:bg-stone-50">
                    <input type="checkbox" class="mt-1 size-4 accent-emerald-700" :checked="$store.prefs.voice_input === true" data-voice-setting
                        @change="$store.prefs.set('voice_input', $event.target.checked); $store.sync.user.voice = { ...$store.sync.user.voice, enabled: $event.target.checked }">
                    <span>
                        <span class="block" x-text="$t('Voice input')"></span>
                        <span class="block text-sm text-stone-500" x-text="$t('Your recording goes to the AI provider for recognition (currently :provider) and is not stored. Recognised sentences and the names of the entries in the chosen area are sent along for the interpretation.', { provider: $store.sync.user.voice.provider ?? '' })"></span>
                    </span>
                </label>
            </div>
        </fieldset>
    </template>

    {{-- News (ANNOUNCEMENTS_DRIVER=account-manager): the list, push and email; push and email need consent. Same block
         in Shoppinglist and Chorelist, only the push control differs (Shoppinglist: this device's subscription,
         Chorelist: the notification kind "announcement"). --}}
    <template x-if="loggedIn && $store.announcements.enabled">
        <div>
            <h2 class="mb-2 text-sm font-medium text-stone-600" x-text="`🔔 ${$t('News')}`"></h2>
            <div class="divide-y divide-stone-200 overflow-hidden rounded-lg border border-stone-200 bg-white">
                <a href="#/news" class="flex items-center justify-between gap-3 p-4 hover:bg-stone-50">
                    <span>
                        <span class="block" x-text="$t('News')"></span>
                        <span class="block text-sm text-stone-500" x-text="$store.announcements.unread
                            ? $t(':count unread', { count: $store.announcements.unread })
                            : $t('New features, hints and maintenance notices')"></span>
                    </span>
                    <span aria-hidden="true">›</span>
                </a>
                {{-- Push: a subscribed device is the consent (only used for announcements) --}}
                <label x-show="$store.sync.user?.announcements?.push_key" class="flex items-center justify-between gap-3 p-4" :class="$store.push.supported && 'cursor-pointer'">
                    <span>
                        <span class="block" x-text="$t('News by push')"></span>
                        <span class="block text-sm text-stone-500" x-text="!$store.push.supported
                            ? (isIos && !$store.install.installed
                                ? $t('On iPhone and iPad, push notifications only work once the app is added to the home screen (iOS 16.4 or newer).')
                                : $t('This browser does not support push notifications.'))
                            : (!$store.push.subscribed && $store.push.permission === 'denied'
                                ? $t('Notifications are blocked. Allow them in the settings of the browser or device.')
                                : $t('Get news as push notification.'))"></span>
                    </span>
                    <input type="checkbox" class="size-5 shrink-0 accent-emerald-700" :checked="$store.push.subscribed"
                        :disabled="!$store.push.supported || $store.push.busy || (!$store.push.subscribed && !$store.sync.online)"
                        @change="await ($event.target.checked ? enablePush() : disablePush()); $event.target.checked = $store.push.subscribed">
                </label>
                <label class="block space-y-2 p-4">
                    <span class="block" x-text="$t('News by email')"></span>
                    <select class="field w-full" :disabled="busy || !$store.sync.online" @change="setAnnouncementEmails($event.target.value)">
                        <template x-for="option in [
                            { value: 'all', label: $t('All news') },
                            { value: 'maintenance', label: $t('Only maintenance notices') },
                            { value: 'none', label: $t('No emails') },
                        ]" :key="option.value">
                            <option :value="option.value" x-text="option.label" :selected="($store.sync.user?.announcements?.emails ?? 'maintenance') === option.value"></option>
                        </template>
                    </select>
                    <span class="block text-sm text-stone-500" x-text="$t('Every email has a link to unsubscribe.')"></span>
                </label>
            </div>
        </div>
    </template>

    {{-- AI configured, but not unlocked for this account (Entitlements, shoppinglist.ai) --}}
    <p x-show="loggedIn && $store.sync.user?.assistant_locked" class="notice" x-text="$t('The AI features are not enabled for your account.')"></p>

    {{-- Connection to the recipe app (week planner); connecting is a server page --}}
    <template x-if="recipeApp && loggedIn">
        <div>
            <h2 class="mb-2 text-sm font-medium text-stone-600" x-text="`📖 ${recipeApp.name}`"></h2>
            <div class="space-y-3 rounded-lg border border-stone-200 bg-white p-4 text-sm">
                <template x-if="recipeApp.connected">
                    <div class="flex flex-wrap items-center justify-between gap-3">
                        <span class="min-w-0 break-all" x-text="$t('Connected as :account', { account: recipeApp.account?.email ?? recipeApp.account?.name ?? '' })"></span>
                        <button type="button" class="button-secondary shrink-0" :disabled="busy" @click="disconnectRecipes()" x-text="$t('Disconnect')"></button>
                    </div>
                </template>
                <template x-if="!recipeApp.connected">
                    <div class="space-y-3">
                        {{-- Expired: the recipe app refused the refresh token (RecipesClient), connecting again renews it --}}
                        <p x-show="recipeApp.expired" class="font-medium text-amber-800" x-text="$t('The connection to :name has expired.', { name: recipeApp.name })"></p>
                        <p class="text-stone-600" x-text="$t('Connect your account so the week planner suggests your recipes and can save new ones.')"></p>
                        <a href="/recipes/connect" data-online class="button inline-block" x-text="recipeApp.expired ? $t('Connect again') : $t('Connect with :name', { name: recipeApp.name })"></a>
                    </div>
                </template>
            </div>
        </div>
    </template>

    @include('partials.account')
</section>

{{--
    Offers the week planner uses («Aktionen für den Planer», #/offer-settings, a sub page of the settings like products and shops;
    App\Offers\OfferSelection, resources/js/offers.js offerSettings): shops on/off, region of regional shops
    (Migros cooperatives), the region hint and the link to the offers page #/offers. Choices are preferences.
    The former section link #/settings/offers is redirected here.
--}}
<section x-show="route.view === 'offer-settings'" class="space-y-4">
    <p x-show="!loggedIn" class="notice">
        <span x-text="$t('Log in to sync your lists across devices and share them.')"></span>
        <a href="/login" data-online class="font-medium underline" x-text="$t('Log in')"></a>
    </p>
    <template x-if="loggedIn">
        <div x-data="offerSettings({ storeLabel: (tag) => storeLabel(tag) })">
            <div class="divide-y divide-stone-200 overflow-hidden rounded-lg border border-stone-200 bg-white">
                <p class="flex items-center gap-2 p-4 text-sm text-stone-600">
                    <x-spinner x-show="busyKey === 'summary'" />
                    <span class="min-w-0 flex-1" x-text="summary
                        ? (summary.count === 1 ? $t('The week planner uses 1 current offer of the shops switched on.') : $t('The week planner uses :count current offers of the shops switched on.', { count: summary.count }))
                        : $t('The week planner uses all current offers of the shops switched on.')"></span>
                </p>
                {{-- Offline: a neutral notice (the numbers shown are the last loaded ones), other errors in red --}}
                <div x-show="error && errorKey === 'summary'" class="p-4">
                    <p x-show="offlineError" class="notice" role="status" x-text="summary ? $t('No connection: the numbers are from the last load.') : error"></p>
                    <p x-show="!offlineError" class="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800" role="alert" x-text="error"></p>
                </div>
                <template x-for="shop in shops" :key="shop.tag">
                    <label class="flex cursor-pointer items-center gap-3 p-4 hover:bg-stone-50">
                        <input type="checkbox" class="size-5 accent-emerald-700" :checked="!shop.off" @change="toggleShop(shop.tag)">
                        <span class="min-w-0 flex-1">
                            <span class="block truncate" :class="shop.off && 'text-stone-500'" x-text="shop.label"></span>
                            <span class="block text-sm text-stone-500" x-text="shop.off
                                ? $t('Switched off')
                                : $t(shop.count === 1 ? ':count offer' : ':count offers', { count: shop.count })"></span>
                            <span x-show="shop.needsRegion && !shop.off" class="block text-sm text-amber-800" x-text="$t('Only national offers until you choose your region.')"></span>
                        </span>
                    </label>
                </template>
                {{-- Region per shop with regional offers: national offers plus the region's; none chosen: national only --}}
                <template x-for="(regions, tag) in country === 'CH' ? shopRegions : {}" :key="tag">
                    <label class="block p-4">
                        <span class="mb-2 block text-sm font-medium text-stone-600" x-text="$t('Region of :shop', { shop: storeLabel(tag) })"></span>
                        <select class="field w-full" @change="setRegion(tag, $event.target.value)">
                            <option value="" x-text="$t('No region (national offers only)')" :selected="!$store.prefs.regions?.[tag]"></option>
                            <template x-for="(name, key) in regions" :key="key">
                                <option :value="key" x-text="name" :selected="$store.prefs.regions?.[tag] === key"></option>
                            </template>
                        </select>
                    </label>
                </template>
                <a href="#/offers" class="flex items-center justify-between gap-3 p-4 hover:bg-stone-50">
                    <span>
                        <span class="block" x-text="$t('All offers')"></span>
                        <span class="block text-sm text-stone-500" x-text="$t('Browse, exclude single offers, read your own')"></span>
                    </span>
                    <span aria-hidden="true">›</span>
                </a>
            </div>
        </div>
    </template>
</section>

{{-- Install instructions (offline available, part of the app shell) --}}
<section x-show="route.view === 'install'" class="space-y-6">
    <p class="text-stone-600" x-text="$t('Installed, :app starts like an app from the home screen, in full screen and without a connection.')"></p>

    <div class="rounded-lg border border-stone-200 bg-white p-4">
        <h2 class="mb-3 font-semibold" x-text="`${$t('This device')}: ${$store.install.current.name}`"></h2>
        <p x-show="$store.install.installed" class="text-emerald-700" x-text="$t('The app is installed on this device.')"></p>
        <template x-if="!$store.install.installed">
            <div>
                <button type="button" x-show="$store.install.prompt" class="button mb-4 w-full" @click="$store.install.install()" x-text="$t('Install now')"></button>
                <ol class="list-decimal space-y-1 pl-5">
                    <template x-for="text in $store.install.current.steps" :key="text"><li x-text="$t(text)"></li></template>
                </ol>
                <p x-show="$store.install.current.note" class="mt-3 text-sm text-stone-500" x-text="$t($store.install.current.note ?? '')"></p>
            </div>
        </template>
    </div>

    <div>
        <h2 class="mb-2 text-sm font-medium text-stone-600" x-text="$t('Other devices and browsers')"></h2>
        <div class="divide-y divide-stone-200 overflow-hidden rounded-lg border border-stone-200 bg-white">
            <template x-for="[id, platform] in $store.install.others" :key="id">
                <details class="group/details">
                    <summary class="flex cursor-pointer list-none items-center justify-between px-4 py-3 hover:bg-stone-50">
                        <span x-text="platform.name"></span>
                        <span class="transition-transform group-open/details:rotate-90" aria-hidden="true">›</span>
                    </summary>
                    <div class="px-4 pb-4">
                        <ol class="list-decimal space-y-1 pl-5 text-sm">
                            <template x-for="text in platform.steps" :key="text"><li x-text="$t(text)"></li></template>
                        </ol>
                        <p x-show="platform.note" class="mt-2 text-sm text-stone-500" x-text="$t(platform.note ?? '')"></p>
                    </div>
                </details>
            </template>
        </div>
    </div>
</section>

{{-- Order of the categories when the items are sorted by category (preferences.category_order) --}}
<section x-show="route.view === 'categories'" class="space-y-4">
    <p class="text-stone-600" x-text="$t('Sort a list by category to find the items faster in the shop. Put the categories in the order you walk through your shop.')"></p>
    <ol class="divide-y divide-stone-200 overflow-hidden rounded-lg border border-stone-200 bg-white">
        <template x-for="(key, index) in categoryOrder" :key="key">
            <li class="flex items-center gap-2 py-1 pr-1 pl-4">
                <span class="min-w-0 flex-1 truncate" x-text="categoryLabel(key)"></span>
                <button type="button" class="grid size-11 place-items-center rounded-lg text-stone-600 hover:bg-stone-100 disabled:opacity-30" :disabled="index === 0"
                    @click="moveCategory(key, -1)" :aria-label="$t('Move :name up', { name: categoryLabel(key) })">▲</button>
                <button type="button" class="grid size-11 place-items-center rounded-lg text-stone-600 hover:bg-stone-100 disabled:opacity-30" :disabled="index === categoryOrder.length - 1"
                    @click="moveCategory(key, 1)" :aria-label="$t('Move :name down', { name: categoryLabel(key) })">▼</button>
            </li>
        </template>
    </ol>
    <button type="button" class="button-secondary" @click="resetCategoryOrder()" x-text="$t('Reset order')"></button>
</section>
