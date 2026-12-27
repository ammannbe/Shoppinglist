{{--
    Search of «Alle Listen» (#/), one list (#/list/<id>), «Alle Orte» (#/pantry) or one place (#/pantry/<id>)
    (resources/js/item-search.js, a mixin of the root
    component): the magnifier left of the «+» (<x-quick-add search="…">) opens this bar, docked at the bottom like the
    quick add composer (a non-modal <dialog>: back closes it, layers.js; on top of the on-screen keyboard,
    `itemSearchInset` from `watchViewport`; above the tab bar while the keyboard is closed, toasts move above it with
    `--item-search-space`). Typing filters the rows of the shown view live (every word, accents ignored, done or used
    up matches shown; «Alle …» across all lists/places); the shared search field keeps its ✕ («Suche leeren», hidden while the
    keyboard is shown), the ✕ on the right («Suche schliessen»), Escape and back close the bar and clear the search, an
    empty field that loses the focus closes it too. Enter (enterkeyhint «search») only hides the keyboard. Once in the
    app shell, root scope (x-ref).
--}}
<dialog x-ref="itemSearch" class="composer" data-item-search :aria-label="list ? $t('Search “:name”', { name: list.name }) : route.view === 'pantry' ? $t('Search the pantry') : $t('Search the lists')"
    :style="{ bottom: itemSearchInset ? `${itemSearchInset}px` : null }"
    @close="itemSearchClosed()" @keydown.escape.prevent="closeItemSearch()" @focusout="itemSearchBlurred()">
    <form class="composer-card flex items-center gap-2 pt-3" role="search" data-control-row @submit.prevent="$event.target.querySelector('input')?.blur()">
        {{-- The label as a variable: a component tag's attribute must not contain double quotes --}}
        @php($searchLabel = "list ? \$t('Search “:name”', { name: list.name }) : route.view === 'pantry' ? \$t('Search the pantry') : \$t('Search the lists')")
        <x-search-field model="itemQuery" wrapper="min-w-0 flex-1" data-item-search-input autocomplete="off" autocorrect="off" enterkeyhint="search"
            x-bind:placeholder="{{ $searchLabel }}" x-bind:aria-label="{{ $searchLabel }}" />
        <button type="button" class="icon-button m-0 shrink-0 text-stone-500" data-item-search-close @pointerdown.prevent @mousedown.prevent @click="closeItemSearch()"
            :aria-label="$t('Close search')" :title="$t('Close search')">
            <svg viewBox="0 0 24 24" class="size-5" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
        </button>
    </form>
</dialog>
