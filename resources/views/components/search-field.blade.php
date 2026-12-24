@props(['model', 'type' => 'search', 'clear' => null, 'end' => null, 'wrapper' => ''])

{{--
    Search field with a clear button (resources/js/search-field.js, a mixin of the root component; every search field
    of the app uses it). The ✕ at the end shows while the field has a value and the on-screen keyboard is not shown
    (`keyboardShown`, tab-bar.js: the field focused and the visual viewport shrunk); with the keyboard up the field
    stays uncluttered (the keyboard has its own clear key). A tap empties the field with an `input` event (x-model and
    @input filters update) and keeps the focus as it was (pointerdown prevented: no keyboard opens, an open one stays);
    `clear` (a JS expression of the page's scope) runs afterwards, e.g. the planner's clearQuery(). 44 px, «Suche
    leeren»; the native cancel button is hidden and the text never runs under the ✕ (padding-inline-end, also RTL;
    app.css `.search-field`). Props: `model` (the x-model expression), `type` (search; «Gericht oder Text» of the
    Menüplan is a text field that also adds), `end` (JS expression: room of a button in the slot at the end, e.g.
    '2.75rem' for the products' scan button, the ✕ sits left of it), `wrapper` (classes of the wrapper, e.g. flex).
    Other attributes go to the input (use x-bind:/x-on: there). No x-data: x-ref and the scope stay the page's.
--}}
<span data-search-field class="search-field relative block {{ $wrapper }}" @if ($end) x-bind:style="{ '--search-end': {{ $end }} }" @endif>
    <input type="{{ $type }}" x-model="{{ $model }}" {{ $attributes->merge(['class' => 'field w-full']) }}>
    <button type="button" class="search-clear" data-search-clear x-show="searchClearShown({{ $model }})"
        @pointerdown.prevent @mousedown.prevent @click="clearSearch($event){{ $clear ? '; '.$clear : '' }}"
        :aria-label="$t('Clear search')" :title="$t('Clear search')">
        <svg viewBox="0 0 24 24" class="size-5" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
    </button>
    {{ $slot }}
</span>
