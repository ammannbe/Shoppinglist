@props(['kind' => 'lists', 'all' => 'true'])
@php($pantry = $kind === 'pantry')
@php($tab = $pantry ? 'pantry' : 'lists')

{{--
    «Alle Listen» (#/, kind lists) and «Alle Orte» (#/pantry, kind pantry): the items of every shopping list resp. place,
    one section per list like the Menüplan's groups (resources/js/list-sections-area.js: `sections`, `sectionEntries`
    and the state of `listSectionsState`). Search on top, then per section: the name as `.section-title` with the open
    count (selects the list/place in the switcher), «Geteilt …» line, quick entry (input + «+», 44 px; the slot
    `actions` adds buttons after «+», e.g. the camera of a place; the default slot goes below the form), the open items
    (shared item row: check, swipe/long press actions, shop badges and recipe links), «Nichts auf der Liste», and the
    done (used up) items collapsed with «Erledigte entfernen» (undo). No dragging here (order in «Listen verwalten»
    and in the list's own view). `all` (JS expression, pantry only): false = one place (#/pantry/<id>) with sorting,
    category headings and dragging, no header and no search.
--}}
<div {{ $attributes->merge(['class' => 'space-y-5']) }}>
    <div x-show="({{ $all }}) && sectionEntries" class="space-y-2">
        @if ($pantry)
            <p class="text-sm text-stone-500" x-text="$t('What you have at home, by place. Tick an item when it is used up.')"></p>
        @endif
        <input x-model="sectionSearch" type="search" class="field h-11 w-full" autocomplete="off" enterkeyhint="search"
            :placeholder="{{ $pantry ? "\$t('Search the pantry')" : "\$t('Search the lists')" }}"
            :aria-label="{{ $pantry ? "\$t('Search the pantry')" : "\$t('Search the lists')" }}">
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
            {{-- Name and open count (.section-title): selects the list/place in this tab's switcher --}}
            <a x-show="{{ $all }}" :href="`{{ $pantry ? '#/pantry/' : '#/list/' }}${section.list.id}`" @click.prevent="chooseView('{{ $tab }}', section.list.id)"
                class="flex min-h-11 min-w-0 items-center gap-2">
                <h2 class="section-title min-w-0">
                    <span class="truncate" x-text="section.list.name"></span>
                    <span class="section-count" x-text="section.openCount" :aria-label="$t(':count open', { count: section.openCount })"></span>
                </h2>
                <svg viewBox="0 0 24 24" class="ml-auto size-5 shrink-0 text-stone-400" aria-hidden="true"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
            </a>
            {{-- Shared: by whom (members) or with whom (owner); own line, the name keeps the space --}}
            <p x-show="({{ $all }}) && sharedLine(section.list)" class="-mt-2 truncate text-xs text-stone-500" x-text="sharedLine(section.list)"></p>

            {{-- Quick entry (suggestions; same product open → merge or add anyway), «+» and the slot's buttons; all 44 px --}}
            <form x-show="!sectionSearching()" @submit.prevent="addToSection(section.list)" class="flex items-start gap-2">
                <div class="relative min-w-0 flex-1" @click.outside="close()"
                    x-data="suggestField({ source: 'item', get: () => sectionTexts[section.list.id] ?? '', set: (value) => sectionTexts[section.list.id] = value, units: () => unitNames, onPick: () => addToSection(section.list), openItems: () => section.open })">
                    <input x-model="sectionTexts[section.list.id]" class="field h-11 w-full" autocomplete="off" autocorrect="off" enterkeyhint="enter"
                        role="combobox" aria-autocomplete="list" :aria-controls="`section-suggestions-${section.list.id}`" :aria-expanded="visible"
                        :aria-activedescendant="active >= 0 ? `section-suggestions-${section.list.id}-${active}` : null"
                        @input="input()" @focus="input()" @blur="blur()" @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)"
                        @keydown.enter="enter($event)" @keydown.escape="close()"
                        :placeholder="$t('Add to :place', { place: section.list.name })" :aria-label="$t('Add to :place', { place: section.list.name })">
                    <x-suggestions id-expr="`section-suggestions-${section.list.id}`" />
                </div>
                <button class="button-secondary size-11 shrink-0 px-0 py-0" :aria-label="$t('Add')" :title="$t('Add')">
                    <svg viewBox="0 0 24 24" class="size-5" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>
                </button>
                {{ $actions ?? '' }}
            </form>
            {{ $slot }}

            {{-- Same product already open in the list --}}
            <template x-if="sectionDuplicate?.listId === section.list.id">
                <div class="notice flex flex-wrap items-center gap-x-4 gap-y-2" role="status">
                    <span class="min-w-0 flex-1 basis-full min-[400px]:basis-auto"
                        x-text="$t('“:name” is already on the list.', { name: sectionDuplicate.existing.name }) + (amount(sectionDuplicate.existing) ? ` (${amount(sectionDuplicate.existing)})` : '')"></span>
                    <button type="button" x-show="sectionDuplicate.merged !== null" class="font-medium underline" @click="mergeSectionDuplicate()"
                        x-text="$t('Increase to :amount', { amount: amount({ amount: sectionDuplicate.merged, unit: sectionDuplicate.existing.unit ?? sectionDuplicate.parsed.unit }) })"></button>
                    <button type="button" class="font-medium underline" @click="addSectionDuplicate()" x-text="$t('Add anyway')"></button>
                    <button type="button" class="ml-auto" @click="sectionDuplicate = null" :aria-label="$t('Close')">✕</button>
                </div>
            </template>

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
                {{-- One place: sorting (shared per place) and dragging like a list, category headings when sorted by category --}}
                <template x-if="!({{ $all }})">
                    <div x-show="section.open.length" class="pt-2">
                        <x-sort-select x-show="section.open.length > 1" value="itemSort" change="setItemSort($event.target.value)" sorts="itemSorts" />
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
