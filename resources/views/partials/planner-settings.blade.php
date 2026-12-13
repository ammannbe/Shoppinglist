{{--
    Settings of the week planner (partials/planner.blade.php): «Berücksichtigen» (chips Aktionen n / Vorrat n with the
    links «Aktionen für den Planer», «Alle ansehen», the region hint and the season calendar) and «Optionen» (persons,
    number of suggestions, «Auch neue Ideen (KI)», wishes as tags). Included twice: on the page (`$popup` false: while
    no results are shown) and in the popup «Planer-Einstellungen» (`$popup` true: with results; SETTINGS_POPUP in
    planner-state.js decides). Only one of both is rendered at a time (x-if), the ids get a suffix anyway. Links close
    the popup first (`followLink`).
--}}
@php($suffix = $popup ? '-popup' : '')
<section class="space-y-2" aria-labelledby="planner-consider{{ $suffix }}">
    <h2 id="planner-consider{{ $suffix }}" class="section-title" x-text="$t('Consider')"></h2>
    <div class="flex flex-wrap items-center gap-2">
        <button type="button" class="chip" :aria-pressed="use_offers ? 'true' : 'false'" @click="use_offers = !use_offers">
            <span aria-hidden="true" x-text="use_offers ? '✓' : '○'"></span>
            <span x-text="$t('Offers')"></span>
            <span x-show="offerCount !== null" class="tabular-nums opacity-80" x-text="offerCount"></span>
        </button>
        <button type="button" class="chip" :aria-pressed="use_pantry ? 'true' : 'false'" @click="use_pantry = !use_pantry">
            <span aria-hidden="true" x-text="use_pantry ? '✓' : '○'"></span>
            <span x-text="$t('Pantry')"></span>
            <span class="tabular-nums opacity-80" x-text="pantryCount"></span>
        </button>
        {{-- Season calendar of the recipe app (the suggestions prefer foods in season) --}}
        <a x-show="recipes?.url" :href="`${recipes?.url}/season`" target="_blank" rel="noopener"
            class="ml-auto inline-flex min-h-11 items-center gap-1 text-sm text-lime-800 underline underline-offset-2">
            <svg viewBox="0 0 24 24" fill="none" class="size-4 shrink-0" aria-hidden="true">
                <path d="M11 20A7 7 0 0 1 4 13c0-5 4-9 16-9 0 12-4 16-9 16Z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
                <path d="M4 20c4-4 7-7 11-10" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
            </svg>
            <span x-text="$t('Season')"></span>
            <span aria-hidden="true">↗&#xFE0E;</span>
        </a>
    </div>
    <div class="flex flex-wrap gap-x-4 text-sm">
        <a href="#/offer-settings" @click="followLink($event)" class="inline-flex min-h-11 items-center text-emerald-800 underline underline-offset-2" x-text="$t('Offers for the planner') + ' →'"></a>
        <a href="#/offers" @click="followLink($event)" class="inline-flex min-h-11 items-center text-emerald-800 underline underline-offset-2" x-text="$t('View all') + ' →'"></a>
    </div>
    <p x-show="use_offers && needsRegion.length" class="text-sm text-amber-800">
        <span x-text="$t('Choose your region for :shops to get their regional offers.', { shops: needsRegion.map((tag) => storeLabel(tag)).join(', ') })"></span>
        <a href="#/offer-settings" @click="followLink($event)" class="touch-target font-medium underline underline-offset-2" x-text="$t('Choose region')"></a>
    </p>
</section>

{{-- Options: overriding one keeps it as the default (preferences.planner). Compact number fields (64 × 40 px, not
     primary controls); rows 40 px with 8 px between them. --}}
<section @class(['space-y-2', 'rounded-xl border border-stone-200 bg-white px-4 py-3' => ! $popup, 'pt-2' => $popup]) aria-labelledby="planner-options{{ $suffix }}">
    <h2 id="planner-options{{ $suffix }}" @class(['section-title', 'sr-only' => ! $popup]) x-text="$t('Options')"></h2>
    <label class="flex items-center justify-between gap-3">
        <span class="text-sm font-medium" x-text="$t('For how many people?')"></span>
        <input x-model.number="persons" type="number" min="1" max="20" inputmode="numeric" class="field h-10 w-16 px-2 py-1 text-center">
    </label>
    <label class="flex items-center justify-between gap-3">
        <span class="text-sm font-medium" x-text="$t('How many suggestions?')"></span>
        <input x-model.number="count" type="number" min="1" max="10" inputmode="numeric" class="field h-10 w-16 px-2 py-1 text-center">
    </label>
    {{-- Own recipes only (off) or also AI ideas (on): only with a connected recipe app (without one the suggestions
         are AI ideas). A light switch (role=switch, .switch) --}}
    <div x-show="chooseSource" class="flex items-center justify-between gap-3">
        <span class="min-h-11 flex-1 cursor-pointer content-center text-sm font-medium" id="planner-ideas{{ $suffix }}" @click="ideas = !ideas" x-text="$t('Also new ideas (AI)')"></span>
        <button type="button" role="switch" class="switch" :aria-checked="ideas ? 'true' : 'false'" aria-labelledby="planner-ideas{{ $suffix }}" @click="ideas = !ideas">
            <span class="switch-knob" aria-hidden="true"></span>
        </button>
    </div>
    {{-- Wishes as tags (wish-tags.js): chosen presets and own wishes as pills with ✕ in the field; Enter or a comma
         makes the typed text a tag, Backspace in the empty field removes the last one; presets not chosen below as
         quick-add pills. Stored as before: `wishes` (preset keys) + `wish_text` (own ones, comma separated). --}}
    <div class="space-y-2 pt-1">
        <label for="planner-wish{{ $suffix }}" class="block text-sm font-medium" x-text="$t('Wishes')"></label>
        <div class="flex min-h-11 cursor-text flex-wrap items-center gap-2 rounded-lg border border-stone-300 bg-white px-2 py-1 focus-within:border-emerald-600"
            @click="if ($event.target === $el) $el.querySelector('input').focus()">
            <template x-for="tag in wishTagList" :key="tag.id">
                <button type="button" class="chip chip-selected max-w-full pr-2.5" @click="removeWishTag(tag)" :aria-label="$t('Remove :name', { name: tag.label })" :title="$t('Remove :name', { name: tag.label })">
                    <span class="truncate" x-text="tag.label"></span>
                    <span aria-hidden="true" class="text-xs text-emerald-700">✕</span>
                </button>
            </template>
            <input id="planner-wish{{ $suffix }}" x-model="wishInput" class="h-9 min-w-36 flex-1 bg-transparent px-1 text-base outline-none placeholder:text-stone-400" maxlength="100"
                autocomplete="off" enterkeyhint="done" :placeholder="wishTagList.length ? $t('Another wish') : $t('Other wishes, e.g. with rice')"
                @input="wishTyped()" @keydown="wishKeydown($event)" @blur="commitWishInput()">
        </div>
        <div x-show="wishPresetsLeft.length" class="flex flex-wrap gap-2" role="group" :aria-label="$t('Add a wish')">
            <template x-for="wish in wishPresetsLeft" :key="wish.key">
                <button type="button" class="chip" @click="toggleWish(wish.key)" :aria-label="$t('Add the wish :name', { name: $t(wish.label) })">
                    <span aria-hidden="true" class="text-stone-500">+</span>
                    <span x-text="$t(wish.label)"></span>
                </button>
            </template>
        </div>
    </div>
</section>
