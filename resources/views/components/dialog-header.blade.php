@props(['close'])
{{--
    Title row of a dialog with the ✕ (every dialog has one; forms keep «Abbrechen», other dialogs «Schliessen»).
    `close`: Alpine expression that closes the dialog, e.g. "$refs.addDialog.close()". Other attributes go to the
    <h2> (x-text, id …).
--}}
<div class="flex items-start gap-2">
    <h2 {{ $attributes->merge(['class' => 'min-w-0 flex-1 text-lg font-semibold leading-snug']) }}>{{ $slot }}</h2>
    <button type="button" class="icon-button -mt-2 -mr-2 shrink-0 text-stone-500" @click="{{ $close }}" :aria-label="$t('Close')" :title="$t('Close')">✕</button>
</div>
