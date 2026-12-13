{{--
    Vorrat (#/pantry, resources/js/pantry-area.js): «Ort hinzufügen» on top (like the new list on the lists page),
    then every pantry list is a place («Ort», e.g. fridge, freezer) shown as a section with its open items (check =
    used up), a quick entry, the used up items (collapsed, "Restock" in the row actions) and a search over all places.
    The name (`.section-title`) opens the place as list page (#/list/<id>: rename, share, sort, delete); next to it «…»
    with the list actions (rename, share, delete or leave). Item rows, the edit dialog, undo and photos are the shared
    ones of the app shell. «Aus Foto erfassen» is a camera icon next to «+» of every place's quick entry (AI assistant
    only, needs a connection: offline greyed out with a tooltip): it reads photos and saves the recognized items into
    that place. Field, «+» and camera are all 44 px high (h-11). The dialogs (restock, place for the photos when the
    place is gone meanwhile) live outside the page section, the restock dialog is also opened from the list page.
--}}
<div x-data="pantryArea({
    lists: () => lists, itemsOf: (id) => itemsOf(id), units: () => unitNames,
    addItem: (listId, fields) => insertItemInto(listId, fields), updateItem: (id, patch) => patchItem(id, patch),
    removeItems: (ids) => removeItems(ids), createList: (name, kind) => insertList(name, kind) })">
    <section x-show="route.view === 'pantry'" class="space-y-6">
        {{-- New place (a list of kind pantry), on top like the new list on the lists page --}}
        <form @submit.prevent="createPlace()" class="flex gap-2">
            <input x-model="newPlaceName" class="field h-11 min-w-0 flex-1" maxlength="255" :placeholder="$t('New place, e.g. fridge')" :aria-label="$t('New place')" enterkeyhint="done">
            <button class="button shrink-0 px-3 min-[400px]:px-4" :aria-label="$t('Add place')">
                <span class="hidden min-[400px]:inline" x-text="$t('Add place')"></span>
                <svg viewBox="0 0 24 24" class="size-6 min-[400px]:hidden" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>
            </button>
        </form>

        <div x-show="places.length" class="space-y-2">
            <p class="text-sm text-stone-500" x-text="$t('What you have at home, by place. Tick an item when it is used up.')"></p>
            <input x-model="pantrySearch" type="search" class="field w-full" autocomplete="off" :placeholder="$t('Search the pantry')" :aria-label="$t('Search the pantry')">
        </div>

        <p x-show="!places.length" class="py-6 text-center text-stone-500" x-text="$t('No place yet. Add one, e.g. fridge, freezer or cellar.')"></p>
        <p x-show="pantrySearching && !pantrySections.length" class="py-6 text-center text-stone-500" x-text="$t('Nothing found in the pantry.')"></p>

        <template x-for="section in pantrySections" :key="section.place.id">
            <section class="space-y-2" :aria-label="section.place.name">
                {{-- Name and count (.section-title); opens the place (list page). «…»: rename, share (owner), delete or leave (listActions) --}}
                <div class="flex items-center gap-1">
                    <a :href="`#/list/${section.place.id}`" class="flex min-h-11 min-w-0 flex-1 items-center gap-2">
                        <h2 class="section-title min-w-0">
                            <span class="truncate" x-text="section.place.name"></span>
                            <span class="section-count" x-text="section.openCount" :aria-label="$t(':count open', { count: section.openCount })"></span>
                        </h2>
                        <svg viewBox="0 0 24 24" class="ml-auto size-5 shrink-0 text-stone-400" aria-hidden="true"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
                    </a>
                    <button type="button" class="icon-button shrink-0 text-stone-500" @click="openMenu($el, listActions(section.place))"
                        :aria-label="$t('Actions for :name', { name: section.place.name })" :title="$t('More')">
                        <svg viewBox="0 0 24 24" class="size-5" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>
                    </button>
                </div>
                {{-- Shared: by whom (members) or with whom (owner); own line, the name keeps the space --}}
                <p x-show="section.place.is_owner === false || section.place.members?.length || section.place.households?.length"
                    class="-mt-2 truncate text-xs text-stone-500" x-text="section.place.is_owner === false
                        ? $t('Shared by :email', { email: section.place.owner_email ?? '' })
                        : $t('Shared with :emails', { emails: [...(section.place.households ?? []).map((household) => household.name), ...(section.place.members ?? [])].join(', ') })"></p>

                {{-- Quick entry into this place (suggestions like the list page, no shop), «+» and the camera icon («Aus Foto
                     erfassen», AI assistant: the recognized items go into this place); all three 44 px high --}}
                <form x-show="!pantrySearching" @submit.prevent="addToPlace(section.place)" class="flex items-start gap-2">
                    <div class="relative min-w-0 flex-1" @click.outside="close()"
                        x-data="suggestField({ source: 'item', get: () => placeTexts[section.place.id] ?? '', set: (value) => placeTexts[section.place.id] = value, units: () => unitNames, onPick: () => addToPlace(section.place), openItems: () => section.open })">
                        <input x-model="placeTexts[section.place.id]" class="field h-11 w-full" autocomplete="off" autocorrect="off" enterkeyhint="enter"
                            role="combobox" aria-autocomplete="list" :aria-controls="`place-suggestions-${section.place.id}`" :aria-expanded="visible"
                            :aria-activedescendant="active >= 0 ? `place-suggestions-${section.place.id}-${active}` : null"
                            @input="input()" @focus="input()" @blur="blur()" @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)"
                            @keydown.enter="enter($event)" @keydown.escape="close()"
                            :placeholder="$t('Add to :place', { place: section.place.name })" :aria-label="$t('Add to :place', { place: section.place.name })">
                        <x-suggestions id-expr="`place-suggestions-${section.place.id}`" />
                    </div>
                    <button class="button-secondary size-11 shrink-0 px-0 py-0" :aria-label="$t('Add')" :title="$t('Add')">
                        <svg viewBox="0 0 24 24" class="size-5" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>
                    </button>
                    <span x-show="$store.sync.user?.assistant" class="relative inline-flex shrink-0" data-offline-anchor>
                        <x-offline-tip key-expr="`photo-${section.place.id}`" align="end" />
                        <label class="button-secondary size-11 cursor-pointer px-0 py-0" :class="(photoBusy && 'pointer-events-none opacity-50') || (!$store.sync.online && 'opacity-50')"
                            role="button" tabindex="0" :aria-disabled="($store.sync.online && !photoBusy) ? null : 'true'"
                            :aria-label="$t('Capture from photo')" :title="$t('Photos of the fridge, freezer or pantry')"
                            @click="photoPicked($event, section.place)" @keydown.enter.prevent="$el.click()" @keydown.space.prevent="$el.click()">
                            <input type="file" accept="image/*" multiple class="sr-only" tabindex="-1" :disabled="Boolean(photoBusy)" @change="readPhotos($event, section.place)">
                            <x-spinner x-show="photoBusy === section.place.id" />
                            <svg x-show="photoBusy !== section.place.id" viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                                <path d="M14.5 4h-5L7.5 6.5H4.5A1.5 1.5 0 0 0 3 8v10a1.5 1.5 0 0 0 1.5 1.5h15A1.5 1.5 0 0 0 21 18V8a1.5 1.5 0 0 0-1.5-1.5h-3z"/><circle cx="12" cy="12.5" r="3.5"/>
                            </svg>
                        </label>
                    </span>
                </form>
                <p x-show="photoBusy === section.place.id" class="-mt-1 text-sm text-stone-500" role="status" x-text="$t('Looking at the photos …') + ' ' + $t('This can take up to 2 minutes, keep the app open.')"></p>
                <p x-show="photoErrorOf(section.place.id)" class="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800" role="alert" x-text="photoErrorOf(section.place.id)"></p>

                {{-- Same product already open in the place --}}
                <template x-if="placeDuplicate?.placeId === section.place.id">
                    <div class="notice flex flex-wrap items-center gap-x-4 gap-y-2" role="status">
                        <span class="min-w-0 flex-1 basis-full min-[400px]:basis-auto"
                            x-text="$t('“:name” is already on the list.', { name: placeDuplicate.existing.name }) + (amount(placeDuplicate.existing) ? ` (${amount(placeDuplicate.existing)})` : '')"></span>
                        <button type="button" x-show="placeDuplicate.merged !== null" class="font-medium underline" @click="mergePlaceDuplicate()"
                            x-text="$t('Increase to :amount', { amount: amount({ amount: placeDuplicate.merged, unit: placeDuplicate.existing.unit ?? placeDuplicate.parsed.unit }) })"></button>
                        <button type="button" class="font-medium underline" @click="addPlaceDuplicate()" x-text="$t('Add anyway')"></button>
                        <button type="button" class="ml-auto" @click="placeDuplicate = null" :aria-label="$t('Close')">✕</button>
                    </div>
                </template>

                <p x-show="!section.open.length && !pantrySearching" class="py-2 text-sm text-stone-500" x-text="$t('Nothing at home yet.')"></p>

                {{-- Open items: check = used up, tap edits; restock, move, delete in the row actions (order: in the place) --}}
                <ul x-show="section.open.length" class="divide-y divide-stone-200 overflow-hidden rounded-lg border border-stone-200 bg-white">
                    <template x-for="item in section.open" :key="item.id">
                        <x-swipe-row actions="itemActions(item)">
                            <x-item-row />
                        </x-swipe-row>
                    </template>
                </ul>

                {{-- Used up items, collapsed (shown while searching) --}}
                <div x-show="section.used.length">
                    <div class="flex items-center justify-between">
                        <button type="button" class="min-h-11 text-sm font-medium text-stone-600" @click="toggleUsed(section.place.id)" :aria-expanded="usedVisible(section.place.id)"
                            x-text="`${$t('Used up')} (${section.used.length}) ${usedVisible(section.place.id) ? '▾' : '▸'}`"></button>
                        <button type="button" x-show="usedVisible(section.place.id) && !pantrySearching" class="min-h-11 text-sm text-stone-600 underline" @click="clearUsed(section)" x-text="$t('Clear used up')"></button>
                    </div>
                    <ul x-show="usedVisible(section.place.id)" class="mt-1 divide-y divide-stone-200 overflow-hidden rounded-lg border border-stone-200 bg-white">
                        <template x-for="item in section.used" :key="item.id">
                            <x-swipe-row actions="itemActions(item)" class="text-stone-400">
                                <x-item-row done />
                            </x-swipe-row>
                        </template>
                    </ul>
                </div>
            </section>
        </template>
    </section>

    {{-- Restock a pantry item: pick the shopping list (several, none used yet) or create one (none exists) --}}
    <dialog x-ref="restockDialog" class="dialog" @close="restocking = null">
        <template x-if="restocking">
            <div class="space-y-4">
                <x-dialog-header close="$refs.restockDialog.close()" x-text="$t('Restock “:name” on', { name: restocking.name })" />
                <p x-show="!restockLists.length" class="text-sm text-stone-600" x-text="$t('You have no shopping list yet.')"></p>
                <ul class="divide-y divide-stone-200 overflow-hidden rounded-lg border border-stone-200">
                    <template x-for="target in restockLists" :key="target.id">
                        <li><button type="button" class="block w-full truncate px-4 py-3 text-left hover:bg-stone-50" @click="restockTo(restocking, target.id)" x-text="target.name"></button></li>
                    </template>
                    <li><button type="button" class="block w-full truncate px-4 py-3 text-left text-emerald-800 hover:bg-stone-50" @click="restockTo(restocking, '')" x-text="'+ ' + $t('New shopping list')"></button></li>
                </ul>
                <div class="flex justify-end">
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
                <div class="flex justify-end">
                    <button type="button" class="button-secondary" @click="$refs.placeDialog.close()" x-text="$t('Cancel')"></button>
                </div>
            </div>
        </template>
    </dialog>
</div>
