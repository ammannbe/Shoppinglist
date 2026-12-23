{{--
    Vorrat (#/pantry, resources/js/pantry-area.js). The switcher on top (<x-view-switcher>, like the lists and the Menüplan)
    shows «Alle Orte» (#/pantry) or one place (#/pantry/<id>), remembered on this device (shoppinglist.pantry-view,
    navigation.js; default «Alle Orte», a place gone falls back to it); «Neuer Ort …» as last option opens the name popup
    (<x-name-dialog>, the new place is selected). The «…» right of the switcher: in «Alle Orte» only «Orte verwalten»
    (#/pantry/manage, partials/manage-lists.blade.php: order, rename, share, delete, new place), for a shown place its
    actions (rename, share (owner), delete or leave; listActions); both end with «Inventur starten» (or «Inventur
    fortsetzen» with an open session; inventory-area.js: the scan dialog in the Inventur mode).
    «Alle Orte» and one place are <x-list-sections kind="pantry"> (the same markup and state as «Alle Listen»): the hint
    and the search over all places, then every place as a section with its open items (check = used up), a quick entry,
    the used up items (collapsed, "Restock" in the row actions). The name (`.section-title`) opens the place in this view.
    One place: its quick entry, sorting and dragging (like a list), open items (category headings when sorted by
    category) and used up items; no search. Item rows, the edit dialog, undo and photos are the shared ones of the app
    shell. «Aus Foto erfassen» is a camera icon next to «+» of every place's quick entry (AI assistant only, needs a
    connection: offline greyed out with a tooltip): it reads photos and saves the recognized items into that place.
    Field, «+» and camera are all 44 px high (h-11). The dialogs (restock, place for the photos when the place is gone
    meanwhile) live outside the page section, the restock dialog is also opened from the row actions of a shown place.
--}}
<div x-data="pantryArea({
    lists: () => lists, itemsOf: (id) => itemsOf(id), units: () => unitNames,
    addItem: (listId, fields) => insertItemInto(listId, fields), updateItem: (id, patch) => patchItem(id, patch),
    removeItems: (ids) => removeItems(ids), createList: (name, kind) => insertList(name, kind),
    getItem: (id) => findItem(id), removeList: (id, removed) => removeUnusedList(id, removed),
    view: () => (route.view === 'pantry' ? route.id : null),
    shown: () => route.view === 'pantry',
    scan: { products: () => $store.data.products, addCode: (name, raw, store, format) => addProductCode(name, raw, store, format),
        setCategory: (name, category) => setProductCategory(name, category), categoryOf: (name) => categoryOf(name), amountText: (item) => amount(item),
        chooseProduct: (request) => chooseScanProduct(request), storeTags: () => codeStoreOptions().map((option) => option.tag) } })">
    <x-view-switcher x-show="route.view === 'pantry' && $store.data.loaded" class="mb-5" label="$t('Place')"
        value="viewOf('pantry')" views="placeViewOptions" choose="chooseView('pantry', view)"
        actions="[{ id: 'new', label: $t('New place …'), run: () => startNewPlace() }]"
        menu="allPlaces ? [...allMenu('pantry'), ...(places.length ? [inventoryMenuAction(null)] : [])] : shownPlace ? [...listActions(shownPlace), inventoryMenuAction(shownPlace.id)] : []"
        menu-label="shownPlace ? $t('Actions for :name', { name: shownPlace.name }) : $t('More')"
        shared="sharedLine(shownPlace)">
        {{-- Scan into / out of the Vorrat (pantry-scan-area.js): the scan dialog, continuous, with the mode switch --}}
        <button type="button" x-show="places.length" class="icon-button shrink-0 text-stone-600" data-pantry-scan @click="startPantryScan()"
            :aria-label="shownPlace ? $t('Scan · :place', { place: shownPlace.name }) : $t('Scan pantry')" :title="$t('Scan')"><x-scan-icon /></button>
    </x-view-switcher>

    <x-list-sections kind="pantry" all="allPlaces" x-show="route.view === 'pantry' && $store.data.loaded">
        <x-slot:actions>
            <span x-show="$store.sync.user?.assistant" class="relative inline-flex shrink-0" data-offline-anchor>
                <x-offline-tip key-expr="`photo-${section.list.id}`" align="end" />
                <label class="button-secondary size-11 cursor-pointer px-0 py-0" :class="(photoBusy && 'pointer-events-none opacity-50') || (!$store.sync.online && 'opacity-50')"
                    role="button" tabindex="0" :aria-disabled="($store.sync.online && !photoBusy) ? null : 'true'"
                    :aria-label="$t('Capture from photo')" :title="$t('Photos of the fridge, freezer or pantry')"
                    @click="photoPicked($event, section.list)" @keydown.enter.prevent="$el.click()" @keydown.space.prevent="$el.click()">
                    <input type="file" accept="image/*" multiple class="sr-only" tabindex="-1" :disabled="Boolean(photoBusy)" @change="readPhotos($event, section.list)">
                    <x-spinner x-show="photoBusy === section.list.id" />
                    <svg x-show="photoBusy !== section.list.id" viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="M14.5 4h-5L7.5 6.5H4.5A1.5 1.5 0 0 0 3 8v10a1.5 1.5 0 0 0 1.5 1.5h15A1.5 1.5 0 0 0 21 18V8a1.5 1.5 0 0 0-1.5-1.5h-3z"/><circle cx="12" cy="12.5" r="3.5"/>
                    </svg>
                </label>
            </span>
        </x-slot:actions>
        <p x-show="photoBusy === section.list.id" class="-mt-1 text-sm text-stone-500" role="status" x-text="$t('Looking at the photos …') + ' ' + $t('This can take up to 2 minutes, keep the app open.')"></p>
        <p x-show="photoErrorOf(section.list.id)" class="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800" role="alert" x-text="photoErrorOf(section.list.id)"></p>
    </x-list-sections>

    {{-- Adding to the Vorrat: the «+» opens the composer on top of the keyboard (<x-quick-add kind="pantry">, the same as on the
         lists tab); a place shown alone is the target, «Alle Orte» offers a chip «Ort …» (last used
         `shoppinglist.quick-add-place`, else the place of the newest item). «Aus Foto erfassen» (camera, AI assistant
         only, needs a connection) reads photos into the composer's place; progress and errors show at its section. --}}
    <x-quick-add kind="pantry" shown="route.view === 'pantry' && $store.data.loaded" targets="places"
        fixed="shownPlace ? shownPlace.id : null" add="insertItemInto(listId, parsed)">
        <x-slot:actions>
            <span x-show="$store.sync.user?.assistant && target" class="relative inline-flex shrink-0" data-offline-anchor>
                <x-offline-tip key-expr="`photo-${target?.id}`" align="end" />
                <label class="button-secondary w-11 cursor-pointer px-0 py-0" :class="(photoBusy && 'pointer-events-none opacity-50') || (!$store.sync.online && 'opacity-50')"
                    role="button" tabindex="0" :aria-disabled="($store.sync.online && !photoBusy) ? null : 'true'"
                    :aria-label="$t('Capture from photo')" :title="$t('Photos of the fridge, freezer or pantry')"
                    @click="photoPicked($event, target)" @keydown.enter.prevent="$el.click()" @keydown.space.prevent="$el.click()">
                    <input type="file" accept="image/*" multiple class="sr-only" tabindex="-1" :disabled="Boolean(photoBusy)" @change="readPhotos($event, target); close()">
                    <x-spinner x-show="photoBusy && photoBusy === target?.id" />
                    <svg x-show="!photoBusy || photoBusy !== target?.id" viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="M14.5 4h-5L7.5 6.5H4.5A1.5 1.5 0 0 0 3 8v10a1.5 1.5 0 0 0 1.5 1.5h15A1.5 1.5 0 0 0 21 18V8a1.5 1.5 0 0 0-1.5-1.5h-3z"/><circle cx="12" cy="12.5" r="3.5"/>
                    </svg>
                </label>
            </span>
        </x-slot:actions>
    </x-quick-add>

    {{-- Restock a pantry item: pick the shopping list (several, none used yet) or create one (none exists) --}}
    <dialog x-ref="restockDialog" class="dialog" @close="restockClosed()">
        <template x-if="restocking">
            <div class="space-y-4">
                <x-dialog-header close="$refs.restockDialog.close()" x-text="restocking.title ?? $t('Restock “:name” on', { name: restocking.name })" />
                <p x-show="!restockLists.length" class="text-sm text-stone-600" x-text="$t('You have no shopping list yet.')"></p>
                <ul class="divide-y divide-stone-200 overflow-hidden rounded-lg border border-stone-200">
                    <template x-for="target in restockLists" :key="target.id">
                        <li><button type="button" class="block w-full truncate px-4 py-3 text-left hover:bg-stone-50" @click="restockPick(target.id)" x-text="target.name"></button></li>
                    </template>
                    <li><button type="button" class="block w-full truncate px-4 py-3 text-left text-emerald-800 hover:bg-stone-50" @click="restockPick('')" x-text="'+ ' + $t('New shopping list')"></button></li>
                </ul>
                <div class="dialog-footer">
                    <button type="button" class="button-secondary" @click="$refs.restockDialog.close()" x-text="$t('Close')"></button>
                </div>
            </div>
        </template>
    </dialog>

    {{-- Items recognized on photos: not exactly one place: pick a place (the last used one first) or name a new one --}}
    <dialog x-ref="placeDialog" class="dialog" @close="pantrySaving = null">
        <template x-if="pantrySaving">
            <div class="space-y-4">
                <x-dialog-header close="$refs.placeDialog.close()" x-text="$t('Save into which place?')" />
                <p class="text-sm text-stone-600" x-text="$t(':count recognized: :names', { count: pantrySaving.length, names: pantrySaving.map((entry) => entry.name).join(', ') })"></p>
                <ul x-show="places.length" class="divide-y divide-stone-200 overflow-hidden rounded-lg border border-stone-200">
                    <template x-for="place in savePlaces" :key="place.id">
                        <li><button type="button" class="block w-full truncate px-4 py-3 text-left hover:bg-stone-50" @click="saveInto(place.id)" x-text="place.name"></button></li>
                    </template>
                </ul>
                <p x-show="!places.length" class="text-sm text-stone-600" x-text="$t('You have no place in the pantry yet.')"></p>
                <form @submit.prevent="saveInto('')" class="flex gap-2">
                    <input x-model="newSavePlace" class="field min-w-0 flex-1" maxlength="255" required :placeholder="$t('New place, e.g. fridge')" :aria-label="$t('New place')">
                    <button class="button-secondary shrink-0" x-text="$t('Create and save')"></button>
                </form>
                <div class="dialog-footer">
                    <button type="button" class="button-secondary" @click="$refs.placeDialog.close()" x-text="$t('Cancel')"></button>
                </div>
            </div>
        </template>
    </dialog>

    {{-- Vorrat scan (pantry-scan-area.js) on top of the scan dialog (the camera pauses): «Neues Produkt» for an unknown code
         (Einlagern: name with suggestions, category (guessed), place, amount + unit, «Code merken»), «Produkt zuordnen»
         (Aufbrauchen: only the product), «Neu erfassen» (a second item of a known product) and the place for a new item
         when none is chosen. Name and category are <x-scan-product-fields> (shared with the shopping scan's «Produkt
         zuordnen»); a code of several products asks «Welches Produkt?» first (the app shell's dialog). The Inventur
         (inventory-area.js) uses it for «Produkt zuordnen» of an unknown code (purpose `inventory`: name and category). --}}
    <dialog x-ref="scanProductDialog" class="dialog" @close="scanProductClosed()" data-scan-product-dialog>
        <template x-if="scanProduct">
            <form @submit.prevent="submitScanProduct()" class="space-y-4">
                <x-dialog-header close="closeScanProduct()"
                    x-text="scanProduct.purpose !== 'stock' ? $t('Assign product') : (scanProduct.fixedName ? $t('Put away “:name”', { name: scanProduct.name }) : $t('New product'))" />
                <p class="flex items-center gap-2 font-mono text-sm text-stone-700"><x-barcode-icon class="size-4 shrink-0" /><span class="min-w-0 break-all" x-text="scanProduct.code.display"></span></p>
                {{-- Open Food Facts suggestion (phase 6, opt-in, online): «Vorschlag: … [Übernehmen]», «Daten: Open Food Facts (ODbL)» --}}
                <x-code-suggestion state="scanProduct" changed="scanProductNameChanged()" />
                <x-scan-product-fields state="scanProduct" changed="scanProductNameChanged()" guessed="scanCategoryGuessed()" prefix="scan-product-suggestions"
                    show-name="!scanProduct.fixedName" show-category="scanProduct.purpose !== 'use' && !scanProduct.fixedName" />
                <template x-if="scanProduct.purpose === 'stock'">
                    <div class="space-y-4">
                        <label class="block">
                            <span class="label" x-text="$t('Place')"></span>
                            <select x-model="scanProduct.placeId" class="field h-11 w-full" data-scan-product-place @change="scanProduct.error = ''">
                                <option value="" disabled x-text="$t('Choose a place …')"></option>
                                <template x-for="place in places" :key="place.id">
                                    <option :value="place.id" x-text="place.name" :selected="place.id === scanProduct.placeId"></option>
                                </template>
                            </select>
                        </label>
                        <div class="flex gap-3">
                            <label class="block w-1/2 min-w-0">
                                <span class="label" x-text="$t('Amount')"></span>
                                <input x-model="scanProduct.amount" inputmode="decimal" class="field h-11 w-full" data-scan-product-amount>
                            </label>
                            <label class="block w-1/2 min-w-0">
                                <span class="label" x-text="$t('Unit')"></span>
                                <span class="relative block" @click.outside="close()"
                                    x-data="suggestField({ source: 'unit', get: () => scanProduct.unit ?? '', set: (value) => scanProduct.unit = value, units: () => unitNames })">
                                    <input x-model="scanProduct.unit" class="field h-11 w-full" autocomplete="off" autocorrect="off" autocapitalize="off"
                                        role="combobox" aria-autocomplete="list" aria-controls="scan-unit-suggestions" :aria-expanded="visible"
                                        :aria-activedescendant="active >= 0 ? `scan-unit-suggestions-${active}` : null"
                                        @input="input()" @focus="input()" @blur="blur()" @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)"
                                        @keydown.enter="enter($event)" @keydown.escape="if (visible) { $event.preventDefault(); close() }">
                                    <x-suggestions id="scan-unit-suggestions" />
                                </span>
                            </label>
                        </div>
                    </div>
                </template>
                <label x-show="scanCanRemember()" class="flex min-h-11 items-center gap-3 text-sm">
                    <input type="checkbox" x-model="scanProduct.remember" class="size-5 accent-emerald-700" data-scan-product-remember>
                    <span x-text="$t('Remember the code')"></span>
                </label>
                {{-- In-store code (phase 6, plan 3.6): only unique within one shop, so the shop it applies to is asked
                     (preset: the shop last chosen in a scan dialog); «Überall» stays possible --}}
                <template x-if="scanProduct.inStore && scanProduct.remember && scanCanRemember()">
                    <div class="space-y-1">
                        <label class="flex items-center gap-2 text-sm text-stone-600">
                            <span class="shrink-0" x-text="$t('Applies')"></span>
                            <select x-model="scanProduct.store" class="field h-11 min-w-0 flex-1 text-sm" data-scan-product-store>
                                <option value="" x-text="$t('Everywhere')"></option>
                                <template x-for="option in codeStoreOptions()" :key="option.tag">
                                    <option :value="option.tag" :selected="option.tag === scanProduct.store" x-text="$t('Only at :shop', { shop: option.label })"></option>
                                </template>
                            </select>
                        </label>
                        <p x-show="!scanProduct.store" class="text-sm text-amber-800" x-text="$t('In-store code: it is only unique within one shop, choose the shop.')"></p>
                    </div>
                </template>
                <p x-show="scanProduct.error" role="alert" class="text-sm text-red-700" x-text="scanProduct.error"></p>
                <div class="dialog-footer pt-2">
                    <button type="button" class="button-secondary" @click="closeScanProduct()" x-text="$t('Cancel')"></button>
                    <button class="button" :disabled="!scanProduct.name.trim()" x-text="scanProduct.purpose === 'stock' ? $t('Add') : $t('Assign')"></button>
                </div>
            </form>
        </template>
    </dialog>
</div>
