@props(['recipe'])
{{--
    Servings of an own recipe (recipe app; resources/js/servings-check.js, servings.js): the recipe's base
    («Rezept für [n] Portionen» / «Rezept ergibt [1] Blech» / «Rezept ergibt [46] Stück», 0.5 steps) and the factor of the amounts.
    The wanted servings are not asked here: they are the persons of the planner («Für wie viele Personen?»),
    of the plan sheet or of the week plan entry (`recipe.servings`). A warning while the base looks wrong
    (none, <= 1, >= 20, …) with «Stimmt so» and a link to the recipe in the recipe app.
    Deliberately quiet: one muted small line with a compact number field (16 px text so iOS does not zoom on
    focus), the factor, batch hint and warning as small lines below it; no box.
    `recipe`: Alpine expression of the recipe (suggestion or saved recipe). Not shown for other recipes.
--}}
<template x-if="servingsInfo({{ $recipe }})">
    <div class="space-y-1 text-sm text-stone-500">
        {{-- Reads as a sentence: «Rezept für [4] Portionen · Zutaten × 2»; the label wraps the field --}}
        <p class="flex flex-wrap items-center gap-x-1.5 gap-y-1">
            <label class="inline-flex flex-wrap items-center gap-x-1.5">
                <span x-text="servingsFixed({{ $recipe }}) ? $t('Recipe makes') : $t('Recipe made for')"></span>
                <input type="number" min="0.5" max="1000" step="0.5" inputmode="decimal"
                    class="field h-8 w-14 px-1 py-0 text-center text-stone-800 disabled:bg-transparent"
                    :class="servingsWarning({{ $recipe }}) && 'border-amber-400'"
                    :value="servingsInfo({{ $recipe }}).base ?? ''" placeholder="?" :disabled="busy || !servingsEditable({{ $recipe }})"
                    @change="setServingsBase({{ $recipe }}, $event.target.value)">
                <span x-text="[servingsUnit({{ $recipe }}), servingsPieces({{ $recipe }}, servingsInfo({{ $recipe }}).base)].filter(Boolean).join(' ')"></span>
            </label>
            <span x-show="servingsFactorText({{ $recipe }})" x-text="'· ' + servingsFactorText({{ $recipe }})"></span>
        </p>
        <p x-show="servingsInfo({{ $recipe }}).kind === 'batch'" class="text-xs"
            x-text="$t('Baking recipe (:unit): planned in whole units, not in servings.', { unit: servingsInfo({{ $recipe }}).unit })"></p>
        <p x-show="servingsInfo({{ $recipe }}).kind === 'yield'" class="text-xs"
            x-text="$t('Yield (:unit): planned as a multiple of the recipe, not per person.', { unit: servingsUnit({{ $recipe }}) })"></p>
        <p x-show="servingsWarning({{ $recipe }})" class="text-amber-800" x-text="servingsWarning({{ $recipe }})"></p>
        <p x-show="servingsWarning({{ $recipe }}) && servingsEditable({{ $recipe }})" class="flex flex-wrap items-center gap-x-4">
            <button type="button" class="min-h-9 font-medium text-emerald-800 underline underline-offset-2 disabled:opacity-50"
                :disabled="busy || !servingsInfo({{ $recipe }}).base" @click="confirmServings({{ $recipe }})" x-text="$t('That is right')"></button>
            <a x-show="{{ $recipe }}.url" :href="{{ $recipe }}.url" target="_blank" rel="noopener" class="inline-flex min-h-9 items-center text-emerald-800 underline underline-offset-2"
                x-text="$t('Correct in :name', { name: recipeAppName() }) + ' ↗'"></a>
        </p>
        <p x-show="busyKey === `servings:${ {{ $recipe }}.id }`" class="flex items-center gap-2"><x-spinner /><span x-text="busy"></span></p>
        <p x-show="error && errorKey === `servings:${ {{ $recipe }}.id }`" class="rounded-lg bg-red-50 px-3 py-2 text-red-800" role="alert" x-text="error"></p>
    </div>
</template>
