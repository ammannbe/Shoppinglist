{{--
    «Listen verwalten» (#/lists/manage) and «Orte verwalten» (#/pantry/manage): the former overview of the lists as a page
    of its tab, opened from the «…» of «Alle Listen» / «Alle Orte» (back button → that view, navigation.js `backLinkFor`).
    «Neue Liste» / «Neuer Ort» (name popup, the new one is selected), the sort (`preferences.list_sort`, lists only; it
    orders the places too), the rows with open counts and «Geteilt …» (hold and move or drag: manual order, personal
    `position`), row actions (rename, share (owner), delete or leave; listActions). A tap on a row selects the list/place
    in its tab (back to the tab's entry, `tabStep`).
--}}
<section x-show="manageTab && $store.data.loaded" class="space-y-4">
    <div class="flex items-center gap-2">
        <button type="button" class="button inline-flex items-center gap-2" @click="manageTab === 'pantry' ? startNewPlace() : startNewList()">
            <svg viewBox="0 0 24 24" class="size-5" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>
            <span x-text="manageTab === 'pantry' ? $t('New place') : $t('New list')"></span>
        </button>
        <x-sort-select x-show="manageTab === 'lists' && manageEntries.length > 1" class="ml-auto mb-0!" value="$store.prefs.list_sort" change="$store.prefs.set('list_sort', $event.target.value)" />
    </div>

    <p x-show="!manageEntries.length" class="py-8 text-center text-stone-500"
        x-text="manageTab === 'pantry' ? $t('No place yet. Add one, e.g. fridge, freezer or cellar.') : $t('No lists yet.')"></p>

    {{-- Hold a row and move it (touch) or drag it (mouse) to change the order. --}}
    <ul x-show="manageEntries.length" class="divide-y divide-stone-200 overflow-hidden rounded-lg border border-stone-200 bg-white" @row-move="moveRow('lists', $event.detail, manageEntries)">
        <template x-for="item in manageEntries" :key="item.id">
            <x-swipe-row actions="listActions(item)" x-bind:data-sort-id="item.id">
                <a :href="manageTab === 'pantry' ? `#/pantry/${item.id}` : `#/list/${item.id}`" @click.prevent="chooseView(manageTab, item.id)"
                    class="flex min-w-0 flex-1 items-center gap-3 py-3 pl-4 pointer-coarse:pr-4 pointer-fine:pr-3" draggable="false">
                    <span class="min-w-0 flex-1">
                        <span class="block truncate font-medium" x-text="item.name"></span>
                        <span x-show="sharedLine(item)" class="block truncate text-xs text-stone-500" x-text="sharedLine(item)"></span>
                    </span>
                    <span class="rounded-full bg-stone-100 px-2 py-0.5 text-sm tabular-nums text-stone-600" x-text="openCount(item.id)" :aria-label="$t(':count open', { count: openCount(item.id) })"></span>
                </a>
            </x-swipe-row>
        </template>
    </ul>
</section>
