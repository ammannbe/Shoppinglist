@props(['uid'])

{{-- «Sortieren» of the shown list or place (shared per list, shopping_lists.item_sort): an icon with a dropdown in the
     row of the view switcher (<x-header-popover>), the dot when the sort is not «Eigene»; «Sortierung zurücksetzen»
     sets «Eigene» again. Replaces the former «Sortierung: …» line above the items. --}}
<x-header-popover name="sort" :uid="$uid" {{ $attributes }} label="$t('Sort: :sort', { sort: sortLabel(itemSort) })" active="itemSort !== 'manual'">
    <x-slot:icon>
        <svg viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4"/></svg>
    </x-slot:icon>
    <p class="popover-heading" x-text="$t('Sort')"></p>
    <template x-for="sort in itemSorts" :key="sort">
        <button type="button" role="menuitemradio" class="popover-item" :aria-checked="(sort === itemSort).toString()" @click="setItemSort(sort); close(true)">
            <svg viewBox="0 0 24 24" class="size-5 shrink-0 text-emerald-700" :class="sort === itemSort || 'invisible'" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7"/></svg>
            <span class="min-w-0 truncate" x-text="sortLabel(sort)"></span>
        </button>
    </template>
    <div class="my-1 border-t border-stone-100" role="separator"></div>
    <button type="button" role="menuitem" data-popover-reset class="popover-item text-stone-600" :aria-disabled="(itemSort === 'manual').toString()"
        @click="itemSort !== 'manual' && (setItemSort('manual'), close(true))" x-text="$t('Reset sorting')"></button>
</x-header-popover>
