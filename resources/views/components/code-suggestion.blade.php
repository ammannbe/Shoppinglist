@props(['state', 'changed' => ''])

{{-- Open Food Facts suggestion of the «Neues Produkt» dialogs (code-lookup.js, phase 6): «Vorschlag: <Name> (<Marke>)
     [Übernehmen]» with the attribution «Daten: Open Food Facts (ODbL)». Only shown when the opt-in setting is on, the
     device is online and the server had an answer (`state.suggestion`); never blocks the dialog. «Übernehmen» fills
     the name field only (`changed` then recomputes the guessed category). Props are JS expressions of the dialog's
     scope. --}}
<template x-if="{{ $state }}?.suggestion && $store.sync.online">
    <div class="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm" data-scan-suggestion role="status">
        <div class="flex items-center gap-3">
            <p class="min-w-0 flex-1 text-stone-800">
                <span class="text-stone-600" x-text="$t('Suggestion:')"></span>
                <span class="font-medium" data-scan-suggestion-name x-text="{{ $state }}.suggestion.label"></span>
            </p>
            <button type="button" class="button-secondary shrink-0" data-scan-suggestion-take x-show="!{{ $state }}.suggestion.taken"
                @click="takeCodeSuggestion({{ $state }}); {{ $changed }}" x-text="$t('Take over')"></button>
            <span x-show="{{ $state }}.suggestion.taken" class="shrink-0 text-xs text-emerald-800" x-text="$t('Taken over')"></span>
        </div>
        <p class="mt-1 text-xs text-stone-500">
            <span x-text="$t('Data:')"></span>
            <a :href="{{ $state }}.suggestion.url" target="_blank" rel="noopener noreferrer" class="underline">Open Food Facts</a>
            (<a href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noopener noreferrer" class="underline">ODbL</a>)
        </p>
    </div>
</template>
