@props(['key'])

{{-- Small tooltip directly above a button that needs a connection (week planner searches): the button is greyed out
     offline (aria-disabled, still clickable), a tap shows «Dafür braucht es eine Internetverbindung.» for a few
     seconds or until the next tap elsewhere (`offlineTip`, `showOfflineTip()` of the planner). The parent needs
     `relative`; the element stays in the document so the live region announces the text. --}}
<p role="status" aria-live="polite"
    class="pointer-events-none absolute bottom-full left-1/2 z-20 mb-2 w-max max-w-[16rem] -translate-x-1/2 rounded-lg bg-stone-900 px-3 py-2 text-center text-sm font-normal text-white shadow-lg transition-opacity duration-150"
    :class="offlineTip === @js($key) ? 'opacity-100' : 'invisible opacity-0'">
    <span x-text="offlineTip === @js($key) ? $t('This needs an internet connection.') : ''"></span>
    <span aria-hidden="true" class="absolute top-full left-1/2 -translate-x-1/2 border-x-[6px] border-t-[6px] border-x-transparent border-t-stone-900"></span>
</p>
