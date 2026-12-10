@props(['key' => null, 'expression' => null])

{{-- Shown below the button of a long AI request (up to ~2 min) after a few seconds: how long it may take, elapsed time.
    `key`: the request key; `expression`: a JS expression giving it (e.g. per recipe). --}}
<p x-show="busyKey === {{ $expression ?? Js::from($key) }} && busySeconds >= 5" x-cloak class="text-sm text-stone-500" aria-hidden="true"
    x-text="$t('This can take up to 2 minutes, keep the app open. (:time)', { time: `${Math.floor(busySeconds / 60)}:${String(busySeconds % 60).padStart(2, '0')}` })"></p>
