@props(['name', 'label', 'active' => 'false', 'uid' => null])
@php($panelId = 'popover-'.$name.($uid ? '-'.$uid : ''))

{{--
    Icon button with a dropdown in the row of the view switcher (resources/js/header-popover.js): «Filtern» and
    «Sortieren» of a list (lists tab) and of a place (Vorrat); meant to be the same in Chorelist. Props: `name` (data
    attribute, `data-popover="sort"`), `uid` (unique panel id when the same popover is in two tabs), `label` (JS
    expression, names the current choice), `active` (JS expression, true shows the dot: the choice differs from the
    default). Slot `icon`: the SVG; default slot: the entries (`role="menuitemradio|menuitemcheckbox|menuitem"`,
    `.popover-item`, the reset entry last with `data-popover-reset`). The panel opens below the closest positioned
    ancestor (the switcher row), right-aligned, so it never leaves the screen. Escape and a tap outside close it;
    ↑/↓/Home/End move between the entries.
--}}
<div {{ $attributes->merge(['class' => 'shrink-0']) }} data-popover="{{ $name }}" x-data="headerPopover()"
    @keydown.escape.window="open && close(true)" @click.outside="close()">
    <button type="button" x-ref="trigger" class="icon-button relative text-stone-600" aria-haspopup="menu" :aria-expanded="open.toString()"
        aria-controls="{{ $panelId }}" @click="toggle()" @keydown.down.prevent="show(0)" @keydown.up.prevent="show()"
        :aria-label="{{ $label }}" :title="{{ $label }}">
        {{ $icon }}
        <span x-show="{{ $active }}" data-popover-dot class="absolute top-2 right-2 size-2.5 rounded-full bg-emerald-600 ring-2 ring-stone-50" aria-hidden="true"></span>
    </button>
    <div x-show="open" x-cloak x-transition.opacity.duration.100ms id="{{ $panelId }}" x-ref="panel" role="menu" :aria-label="{{ $label }}"
        class="absolute top-full right-0 z-30 mt-2 w-72 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-xl border border-stone-200 bg-white py-1 text-base shadow-lg"
        @keydown="keydown($event)">
        {{ $slot }}
    </div>
</div>
