@props(['recipe'])
{{--
    Servings of an own recipe (recipe app; resources/js/servings-check.js, servings.js): the recipe's base
    («Rezept gerechnet für n Portionen» / «Rezept ergibt 1 Blech», 0.5 steps) and the wanted servings
    («Du brauchst m …», whole numbers; batches in whole units). A warning while the base looks wrong
    (none, <= 1, >= 20, …) with «Stimmt so» and a link to the recipe in the recipe app.
    `recipe`: Alpine expression of the recipe (suggestion or saved recipe). Not shown for other recipes.
--}}
<template x-if="servingsInfo({{ $recipe }})">
    <div class="space-y-2 rounded-lg border p-3 text-sm"
        :class="servingsWarning({{ $recipe }}) ? 'border-amber-300 bg-amber-50' : 'border-stone-200 bg-stone-50'">
        <p x-show="servingsWarning({{ $recipe }})" class="font-medium text-amber-900" x-text="servingsWarning({{ $recipe }})"></p>
        <p x-show="servingsInfo({{ $recipe }}).kind === 'batch'" class="text-stone-600"
            x-text="$t('Baking recipe (:unit): planned in whole units, not in servings.', { unit: servingsInfo({{ $recipe }}).unit })"></p>
        {{-- Reads as a sentence: «Rezept gerechnet für [4] Portionen», «Du brauchst [4] Portionen» --}}
        <label class="flex flex-wrap items-center gap-x-1.5 gap-y-1">
            <span class="text-stone-700" x-text="servingsInfo({{ $recipe }}).kind === 'batch' ? $t('Recipe makes') : $t('Recipe made for')"></span>
            <input type="number" min="0.5" max="1000" step="0.5" inputmode="decimal" class="field w-16 px-1 py-1.5 text-center"
                :value="servingsInfo({{ $recipe }}).base ?? ''" placeholder="?" :disabled="busy || !servingsEditable({{ $recipe }})"
                @change="setServingsBase({{ $recipe }}, $event.target.value)">
            <span class="text-stone-700" x-text="[servingsUnit({{ $recipe }}), servingsPieces({{ $recipe }}, servingsInfo({{ $recipe }}).base)].filter(Boolean).join(' ')"></span>
        </label>
        <label class="flex flex-wrap items-center gap-x-1.5 gap-y-1">
            <span class="text-stone-700" x-text="$t('You need')"></span>
            <input type="number" min="1" max="100" step="1" inputmode="numeric" class="field w-16 px-1 py-1.5 text-center"
                :value="{{ $recipe }}.servings ?? ''" :disabled="busy || !servingsEditable({{ $recipe }})"
                @change="setServingsWanted({{ $recipe }}, $event.target.value)">
            <span class="text-stone-700" x-text="[servingsUnit({{ $recipe }}), servingsPieces({{ $recipe }}, {{ $recipe }}.servings)].filter(Boolean).join(' ')"></span>
        </label>
        <p x-show="servingsFactorText({{ $recipe }})" class="text-xs text-stone-500" x-text="servingsFactorText({{ $recipe }})"></p>
        <div x-show="servingsWarning({{ $recipe }}) && servingsEditable({{ $recipe }})" class="flex flex-wrap items-center gap-x-4 gap-y-2">
            <button type="button" class="button-secondary min-h-11 px-3 py-1.5" :disabled="busy || !servingsInfo({{ $recipe }}).base" @click="confirmServings({{ $recipe }})" x-text="$t('That is right')"></button>
            <a x-show="{{ $recipe }}.url" :href="{{ $recipe }}.url" target="_blank" rel="noopener" class="min-h-11 content-center font-medium text-emerald-800 underline underline-offset-2"
                x-text="$t('Correct in :name', { name: recipeAppName() }) + ' ↗'"></a>
        </div>
        <p x-show="busyKey === `servings:${ {{ $recipe }}.id }`" class="flex items-center gap-2 text-stone-600"><x-spinner /><span x-text="busy"></span></p>
        <p x-show="error && errorKey === `servings:${ {{ $recipe }}.id }`" class="rounded-lg bg-red-50 px-3 py-2 text-red-800" role="alert" x-text="error"></p>
    </div>
</template>
