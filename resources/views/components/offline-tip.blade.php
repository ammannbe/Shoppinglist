@props(['key' => null, 'keyExpr' => null, 'align' => 'center'])

{{-- Small tooltip directly above a button that needs a connection (week planner searches): the button is greyed out
     offline (aria-disabled, still clickable), a tap shows «Dafür braucht es eine Internetverbindung.» for a few
     seconds or until the next tap elsewhere (`offlineTip`, `showOfflineTip()` of the planner). The parent needs
     `relative`; the element stays in the document so the live region announces the text. `align`: center (default),
     start (button at the left edge) or end (button at the right edge, e.g. inside a dialog), so the tip is not cut off.
     `key-expr`: an Alpine expression instead of a fixed key (one tip per row, e.g. the camera of every Vorrat place). --}}
@php
    $match = $keyExpr ?? \Illuminate\Support\Js::from($key)->toHtml();
    $position = ['start' => 'left-0', 'end' => 'right-0', 'center' => 'left-1/2 -translate-x-1/2'][$align];
    $arrow = ['start' => 'left-6', 'end' => 'right-6', 'center' => 'left-1/2 -translate-x-1/2'][$align];
@endphp
<p role="status" aria-live="polite"
    class="pointer-events-none absolute bottom-full {{ $position }} z-20 mb-2 w-max max-w-[16rem] rounded-lg bg-stone-900 px-3 py-2 text-center text-sm font-normal text-white shadow-lg transition-opacity duration-150"
    :class="offlineTip === ({{ $match }}) ? 'opacity-100' : 'invisible opacity-0'">
    <span x-text="offlineTip === ({{ $match }}) ? $t('This needs an internet connection.') : ''"></span>
    <span aria-hidden="true" class="absolute top-full {{ $arrow }} border-x-[6px] border-t-[6px] border-x-transparent border-t-stone-900"></span>
</p>
