@props(['id' => null, 'idExpr' => null, 'placement' => 'below'])

{{--
    Dropdown of a suggestField (resources/js/suggest.js), placed next to its input
    (role="combobox", aria-controls = $id) inside a relative wrapper. $idExpr: a JS expression for the id
    instead (one field per row of an x-for). $placement `above`: opens upwards (the quick add composer sits on top of
    the keyboard), as high as the visible viewport allows (`--composer-room`, set by the composer).
    pointerdown/mousedown are prevented so the input keeps the focus (and the keyboard stays open).
    Width: the content box of the surrounding box (`data-suggest-box`, the composer card or the dialog), not only the
    field, with the usual gap to the window edges (`fit`/`fitSuggestions`, measured when it opens and on resize).
--}}
<ul @if ($idExpr) :id="{{ $idExpr }}" @else id="{{ $id }}" @endif role="listbox" x-show="visible" x-cloak
    x-effect="visible && fit($el)" @resize.window="visible && fit($el)"
    @class([
        'absolute inset-x-0 z-20 overflow-y-auto rounded-lg border border-stone-200 bg-white py-1 shadow-lg',
        'top-full mt-1 max-h-[min(22rem,50dvh)]' => $placement !== 'above',
        'bottom-full mb-1 max-h-[min(18rem,calc(var(--composer-room,100dvh)-9rem))]' => $placement === 'above',
    ])>
    <template x-for="(option, index) in options" :key="`${option.kind}:${option.name}`">
        <li @if ($idExpr) :id="`${ {{ $idExpr }} }-${index}`" @else :id="`{{ $id }}-${index}`" @endif role="option" :aria-selected="index === active"
            class="flex cursor-pointer items-center gap-2 px-3 py-2.5"
            :class="index === active ? 'bg-stone-100' : 'hover:bg-stone-50'"
            @pointerdown.prevent @mousedown.prevent @click="pick(option)">
            <img x-show="option.kind === 'store' && option.icon" :src="option.icon" alt="" class="h-6 w-auto max-w-20 shrink-0 rounded bg-white object-contain">
            <span x-show="option.kind === 'store' && option.code && !option.icon" class="grid h-5 min-w-5 shrink-0 place-items-center rounded bg-orange-100 px-1 text-xs font-semibold text-orange-800" x-text="option.code"></span>
            <span class="min-w-0 flex-1 truncate" x-text="option.name"></span>
            {{-- In season in Switzerland this month (/me season) --}}
            <svg x-show="option.seasonal" viewBox="0 0 24 24" fill="none" class="size-4 shrink-0 text-emerald-600" role="img" :aria-label="$t('In season')">
                <title x-text="$t('In season')"></title>
                <path d="M11 20A7 7 0 0 1 4 13c0-5 4-9 16-9 0 12-4 16-9 16Z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
                <path d="M4 20c4-4 7-7 11-10" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
            </svg>
            <span x-show="option.kind === 'unit' && source === 'item'" class="shrink-0 rounded-full bg-stone-100 px-2 py-0.5 text-xs text-stone-600" x-text="$t('Unit')"></span>
            <span x-show="option.onList" class="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800" x-text="$t('on the list')"></span>
        </li>
    </template>
</ul>
