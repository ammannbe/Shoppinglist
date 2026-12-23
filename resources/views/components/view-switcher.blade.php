@props(['label', 'value', 'views', 'choose', 'actions' => '[]', 'menu' => '[]', 'menuLabel' => "\$t('More')", 'shared' => "''"])

{{-- View switcher on top of a tab page (resources/js/view-switcher.js): a native select (44 px) with the views of the
     tab (a leading option like «Alle Listen», then the entries) and the actions as trailing options («Neue Liste …»),
     the «…» menu of the shown entry on the right (hidden when `menu` is empty) and the «Geteilt mit …» line below.
     Used by the lists (#/), the Vorrat (#/pantry) and the Menüplan (#/recipes). All props are JS expressions of the
     page's scope: `value` the shown view, `views` [{ value, label }], `actions` [{ id, label, run }], `choose` with
     `view`, `menu` the actions of openMenu(), `shared` the line below. The slot adds buttons left of the «…». --}}
<div {{ $attributes->merge(['class' => 'view-switcher']) }}
    x-data="viewSwitcher({ value: () => {{ $value }}, views: () => {{ $views }}, actions: () => {{ $actions }}, choose: (view) => {{ $choose }}, menu: () => {{ $menu }}, shared: () => {{ $shared }} })">
    {{-- relative: the dropdowns of the slot's icons (<x-header-popover>) open below the whole row, right-aligned --}}
    <div class="relative flex items-center gap-2">
        <label class="min-w-0 flex-1">
            <span class="sr-only" x-text="{{ $label }}"></span>
            <select class="field h-11 w-full font-medium" :value="current" @change="changed($event)">
                <template x-for="option in switcherOptions" :key="option.value">
                    <option :value="option.value" :selected="option.value === current" :hidden="option.placeholder === true" x-text="option.label"></option>
                </template>
            </select>
        </label>
        {{-- Optional buttons of the page between the select and the «…» (the Vorrat's scan button) --}}
        {{ $slot }}
        <button type="button" x-show="menuActions.length" class="icon-button text-stone-500" @click="openMenu($el, menuActions)"
            :aria-label="{{ $menuLabel }}" :title="$t('More')">
            <svg viewBox="0 0 24 24" class="size-5" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>
        </button>
    </div>
    <p x-show="sharedText" class="mt-2 truncate text-xs text-stone-500" x-text="sharedText"></p>
</div>
