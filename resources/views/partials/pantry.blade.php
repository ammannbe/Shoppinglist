{{--
    Vorrat (#/pantry, resources/js/pantry-area.js). The switcher on top (<x-view-switcher>, like the lists and the Menüplan)
    shows «Alle Orte» (#/pantry) or one place (#/pantry/<id>), remembered on this device (shoppinglist.pantry-view,
    navigation.js; default «Alle Orte», a place gone falls back to it); «Neuer Ort …» as last option opens the name popup
    (<x-name-dialog>, the new place is selected). The «…» right of the switcher: in «Alle Orte» only «Orte verwalten»
    (#/pantry/manage, partials/manage-lists.blade.php: order, rename, share, delete, new place), for a shown place its
    actions (rename, share (owner), delete or leave; listActions).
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
    view: () => (route.view === 'pantry' ? route.id : null) })">
    <x-view-switcher x-show="route.view === 'pantry' && $store.data.loaded" class="mb-5" label="$t('Place')"
        value="viewOf('pantry')" views="placeViewOptions" choose="chooseView('pantry', view)"
        actions="[{ id: 'new', label: $t('New place …'), run: () => startNewPlace() }]"
        menu="allPlaces ? allMenu('pantry') : shownPlace ? listActions(shownPlace) : []"
        menu-label="shownPlace ? $t('Actions for :name', { name: shownPlace.name }) : $t('More')"
        shared="sharedLine(shownPlace)" />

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
</div>
