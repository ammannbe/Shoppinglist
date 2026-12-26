@props(['kind' => 'lists', 'all' => 'true'])
@php($pantry = $kind === 'pantry')
@php($tab = $pantry ? 'pantry' : 'lists')

{{--
    «Alle Listen» (#/, kind lists) and «Alle Orte» (#/pantry, kind pantry): the items of every shopping list resp. place,
    one section per list like the Menüplan's groups (resources/js/list-sections-area.js: `sections`, `sectionEntries`
    and the state of `listSectionsState`). Search on top, then per section: the name as `.section-title` with the open
    count (selects the list/place in the switcher) and a «+» (44 px) that opens the quick add composer for this list
    (window event `quick-add`, <x-quick-add>; no inline entry per section any more), «Geteilt …» line, the default slot
    (e.g. the photo progress of a place), the open items
    (shared item row: check, swipe/long press actions, shop badges and recipe links), «Nichts auf der Liste», and the
    done (used up) items collapsed with «Erledigte entfernen» (undo). No dragging here (order in «Listen verwalten»
    and in the list's own view). `all` (JS expression, pantry only): false = one place (#/pantry/<id>) with category
    headings and dragging (the sort is the icon in the switcher row), no header and no search field (its search is the
    magnifier bar of the app shell, item-search.js).
--}}
<div {{ $attributes->merge(['class' => 'space-y-5']) }}>
    <div x-show="({{ $all }}) && sectionEntries" class="space-y-2">
        @if ($pantry)
            <p class="text-sm text-stone-500" x-text="$t('What you have at home, by place. Tick an item when it is used up.')"></p>
        @endif
        {{-- The label as a variable: a component tag's attribute must not contain double quotes --}}
        @php($searchLabel = $pantry ? "\$t('Search the pantry')" : "\$t('Search the lists')")
        <x-search-field model="sectionSearch" class="h-11" autocomplete="off" enterkeyhint="search"
            x-bind:placeholder="{{ $searchLabel }}" x-bind:aria-label="{{ $searchLabel }}" />
    </div>

    {{-- Empty states: nothing yet (with the create popup), no match, a place of the route unknown on this device --}}
    <div x-show="sectionEmpty({{ $all }}) === 'none'" class="space-y-3 py-6 text-center">
        <p class="text-stone-500" x-text="{{ $pantry ? "\$t('No place yet. Add one, e.g. fridge, freezer or cellar.')" : "\$t('No lists yet.')" }}"></p>
        <button type="button" class="button" @click="{{ $pantry ? 'startNewPlace()' : 'startNewList()' }}" x-text="{{ $pantry ? "\$t('New place …')" : "\$t('New list …')" }}"></button>
    </div>
    <p x-show="sectionEmpty({{ $all }}) === 'nothing-found'" class="py-6 text-center text-stone-500"
        x-text="{{ $pantry ? "\$t('Nothing found in the pantry.')" : "\$t('Nothing found on the lists.')" }}"></p>
    @if ($pantry)
        {{-- A place unknown on this device (not synced yet): waits for the sync, then the switcher falls back to «Alle Orte» --}}
        <p x-show="sectionEmpty({{ $all }}) === 'missing'" class="py-6 text-center text-stone-500" x-text="$t('This place does not exist (anymore).')"></p>
    @endif

    <template x-for="section in sections" :key="section.list.id">
        <section class="space-y-2" :aria-label="section.list.name">
            {{-- Name and open count (.section-title): selects the list/place in this tab's switcher; «+» adds to it (composer) --}}
            <div x-show="{{ $all }}" class="flex items-center gap-1">
                <a :href="`{{ $pantry ? '#/pantry/' : '#/list/' }}${section.list.id}`" @click.prevent="chooseView('{{ $tab }}', section.list.id)"
                    class="flex min-h-11 min-w-0 flex-1 items-center gap-2">
                    <h2 class="section-title min-w-0">
                        <span class="truncate" x-text="section.list.name"></span>
                        <span class="section-count" x-text="section.openCount" :aria-label="$t(':count open', { count: section.openCount })"></span>
                    </h2>
                    <svg viewBox="0 0 24 24" class="ml-auto size-5 shrink-0 text-stone-400" aria-hidden="true"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
                </a>
                <button type="button" class="icon-button m-0 text-emerald-800" data-section-add
                    @click="$dispatch('quick-add', { kind: '{{ $tab }}', listId: section.list.id })"
                    :aria-label="$t('Add to :place', { place: section.list.name })" :title="$t('Add to :place', { place: section.list.name })">
                    <svg viewBox="0 0 24 24" class="size-6" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round"/></svg>
                </button>
            </div>
            {{-- Shared: by whom (members) or with whom (owner); own line, the name keeps the space --}}
            <p x-show="({{ $all }}) && sharedLine(section.list)" class="-mt-2 truncate text-xs text-stone-500" x-text="sharedLine(section.list)"></p>

            {{ $slot }}

            <p x-show="!section.open.length && !sectionSearching()" class="py-2 text-sm text-stone-500"
                x-text="{{ $pantry ? "\$t('Nothing at home yet.')" : "\$t('Nothing on the list.')" }}"></p>

            {{-- Open items: check = done (Vorrat: used up), tap edits; restock, move, delete in the row actions. No dragging. --}}
            <ul x-show="({{ $all }}) && section.open.length" class="divide-y divide-stone-200 overflow-hidden rounded-lg border border-stone-200 bg-white">
                <template x-for="item in section.open" :key="item.id">
                    <x-swipe-row actions="itemActions(item)">
                        <x-item-row />
                    </x-swipe-row>
                </template>
            </ul>
            @if ($pantry)
                {{-- One place: dragging like a list (sorting: the icon in the switcher row, shared per place), category
                     headings when sorted by category --}}
                <template x-if="!({{ $all }})">
                    <div x-show="section.open.length">
                        <div class="space-y-4">
                            <template x-for="group in openGroupsOf(section.open)" :key="group.key ?? 'all'">
                                <div>
                                    <h2 x-show="group.key" class="mb-1.5 text-sm font-medium text-stone-600" x-text="categoryLabel(group.key)"></h2>
                                    <ul class="divide-y divide-stone-200 overflow-hidden rounded-lg border border-stone-200 bg-white" @row-move="moveRow('items', $event.detail, group.items)">
                                        <template x-for="item in group.items" :key="item.id">
                                            <x-swipe-row actions="itemActions(item)" x-bind:data-sort-id="item.id">
                                                <x-item-row />
                                            </x-swipe-row>
                                        </template>
                                    </ul>
                                </div>
                            </template>
                        </div>
                    </div>
                </template>
            @endif

            {{-- Done (used up) items, collapsed (shown while searching). Rows are only built while shown (x-if): hidden
                 ones made the app start slowly, done items pile up. --}}
            <div x-show="section.done.length">
                <div class="flex items-center justify-between">
                    <button type="button" class="min-h-11 text-sm font-medium text-stone-600" @click="toggleSectionDone(section.list.id)" :aria-expanded="sectionDoneVisible(section.list.id)"
                        x-text="`${ {{ $pantry ? "\$t('Used up')" : "\$t('Done')" }} } (${section.done.length}) ${sectionDoneVisible(section.list.id) ? '▾' : '▸'}`"></button>
                    <button type="button" x-show="sectionDoneVisible(section.list.id) && !sectionSearching()" class="min-h-11 text-sm text-stone-600 underline" @click="clearSectionDone(section)"
                        x-text="{{ $pantry ? "\$t('Clear used up')" : "\$t('Clear done')" }}"></button>
                </div>
                <template x-if="sectionDoneVisible(section.list.id)">
                    <ul class="mt-1 divide-y divide-stone-200 overflow-hidden rounded-lg border border-stone-200 bg-white">
                        <template x-for="item in section.done" :key="item.id">
                            <x-swipe-row actions="itemActions(item)" class="text-stone-400">
                                <x-item-row done />
                            </x-swipe-row>
                        </template>
                    </ul>
                </template>
            </div>
        </section>
    </template>
</div>
