@props(['kind' => 'lists', 'shown', 'targets', 'fixed', 'add'])
@php($pantry = $kind === 'pantry')

{{--
    Quick add (resources/js/quick-add-area.js + quick-add.js): the «+» at the bottom right of the lists tab and of the
    Vorrat (above the tab bar, raised while a toast shows) opens a compact composer docked on top of the on-screen
    keyboard (`visualViewport`, safe area; a <dialog> shown non-modal, so back closes it, layers.js). The field is
    focused within the tap; adding (Enter or «Hinzufügen») clears it and keeps the focus: the buttons prevent
    pointerdown/mousedown, so the keyboard stays open. Above the field: the target, fixed for a list/place shown alone,
    a chip (native select) in «Alle Listen» / «Alle Orte» (default: last used, else the list of the newest item); a
    short confirmation names the list it went to. Suggestions open upwards; the same product open there asks «Erhöhen
    auf …» / «Trotzdem hinzufügen» inside the composer. Closes with ✕, the backdrop, Escape, back, or when the field is
    empty and loses the focus. Props are JS expressions of the page's scope: `shown`, `targets` (lists/places), `fixed`
    (id shown alone or null), `add` (with `listId` and `parsed`). Slots: `store` (before the field, the shop picker of
    the lists), `actions` (after it, the camera of the Vorrat). Every control of the row is `--control-height` (44 px).
    A section's «+» in «Alle …» opens it for its list: window event `quick-add` { kind, listId }.
--}}
<div x-data="quickAdd({ kind: '{{ $kind }}', shown: () => {{ $shown }}, targets: () => {{ $targets }}, fixed: () => {{ $fixed }},
        itemsOf: (id) => itemsOf(id), units: () => unitNames, add: (listId, parsed) => {{ $add }}, update: (id, patch) => patchItem(id, patch) })"
    @quick-add.window="$event.detail.kind === kind && start($event.detail.listId ?? null)">

    <button type="button" x-show="fabVisible && !keyboardOpen" x-transition.opacity data-quick-add-fab class="fab"
        :class="($store.undo.toast || $store.notice.text || $store.update.visible) && 'fab-raised'" @click="start()"
        :aria-label="{{ $pantry ? "\$t('Add to the pantry')" : "\$t('Add item')" }}" :title="{{ $pantry ? "\$t('Add to the pantry')" : "\$t('Add item')" }}">
        <svg viewBox="0 0 24 24" class="size-7" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>
    </button>

    {{-- Backdrop: a tap outside closes --}}
    <div x-show="composing" x-transition.opacity class="fixed inset-0 z-[25] bg-stone-900/15" @click="close()" aria-hidden="true"></div>

    <dialog x-ref="composer" class="composer" :aria-label="{{ $pantry ? "\$t('Add to the pantry')" : "\$t('Add item')" }}"
        :style="{ bottom: inset ? `${inset}px` : null, '--composer-room': room ? `${room}px` : null }"
        @close="closed()" @keydown.escape="escape($event)" @focusout="focusLeft()">
        <div class="composer-card" data-quick-card>
            {{-- Confirmation above the card (never on the keyboard); the live region is always there --}}
            <div class="pointer-events-none absolute inset-x-0 bottom-full mb-2 flex justify-center px-2">
                <p data-quick-status role="status" aria-live="polite" x-show="confirmation" x-transition.opacity
                    class="max-w-full truncate rounded-full bg-emerald-800 px-3 py-1.5 text-sm text-white shadow-lg" x-text="confirmation"></p>
            </div>

            {{-- Target: a list/place shown alone is fixed, «Alle …» offers a chip to change it --}}
            <div class="flex min-h-9 items-center gap-2">
                <template x-if="!fixedId && target">
                    <label class="chip relative max-w-[calc(100%-3.5rem)] cursor-pointer" data-quick-target>
                        <span class="shrink-0 text-stone-500" x-text="{{ $pantry ? "\$t('Place')" : "\$t('List')" }}"></span>
                        <span class="min-w-0 truncate font-medium text-stone-900" x-text="target.name"></span>
                        <span class="shrink-0 text-stone-500" aria-hidden="true">▾</span>
                        <select class="absolute inset-0 cursor-pointer opacity-0" @change="chooseTarget($event.target.value)"
                            :aria-label="{{ $pantry ? "\$t('Place for new items')" : "\$t('List for new items')" }}">
                            <template x-for="option in targetOptions" :key="option.id">
                                <option :value="option.id" :selected="option.id === target.id" x-text="option.name"></option>
                            </template>
                        </select>
                    </label>
                </template>
                <p x-show="fixedId && target" class="min-w-0 truncate text-sm font-medium text-stone-600" x-text="target ? $t('Add to :place', { place: target.name }) : ''"></p>
                <button type="button" class="icon-button ml-auto text-stone-500" data-quick-close @click="close()" :aria-label="$t('Close')" :title="$t('Close')">
                    <svg viewBox="0 0 24 24" class="size-5" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
                </button>
            </div>

            {{-- Same product already open on the target list: the buttons keep the focus in the field --}}
            <template x-if="duplicate">
                <div class="notice mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 py-2" role="status" data-quick-duplicate>
                    <span class="min-w-0 flex-1 basis-full"
                        x-text="$t('“:name” is already on the list.', { name: duplicate.existing.name }) + (amount(duplicate.existing) ? ` (${amount(duplicate.existing)})` : '')"></span>
                    <button type="button" x-show="duplicate.merged !== null" class="min-h-11 font-medium underline" @pointerdown.prevent @mousedown.prevent
                        @click="mergeDuplicate((value) => amount(value))"
                        x-text="$t('Increase to :amount', { amount: amount({ amount: duplicate.merged, unit: duplicate.existing.unit ?? duplicate.parsed.unit }) })"></button>
                    <button type="button" class="min-h-11 font-medium underline" @pointerdown.prevent @mousedown.prevent @click="addDuplicate()" x-text="$t('Add anyway')"></button>
                </div>
            </template>

            <form @submit.prevent="submit()" class="mt-2 flex items-stretch gap-2" data-control-row>
                {{ $store ?? '' }}
                {{-- Picking a suggestion adds the item right away, the amount typed before is kept --}}
                <div class="relative min-w-0 flex-1" @click.outside="close()"
                    x-data="suggestField({ source: 'item', get: () => text, set: (value) => text = value, units: () => unitNames, onPick: () => submit(), openItems: () => targetOpenItems })">
                    <input x-model="text" data-quick-input class="field w-full" autocomplete="off" autocorrect="off" enterkeyhint="send"
                        role="combobox" aria-autocomplete="list" aria-controls="quick-add-suggestions-{{ $kind }}" :aria-expanded="visible"
                        :aria-activedescendant="active >= 0 ? `quick-add-suggestions-{{ $kind }}-${active}` : null"
                        @input="input()" @focus="input()" @blur="blur()" @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)"
                        @keydown.enter="enter($event)" @keydown.escape="visible && $event.stopPropagation(); close()"
                        :placeholder="{{ $pantry ? "\$t('In the pantry, e.g. “6 eggs”')" : "\$t('Add item, e.g. “2 l milk”')" }}"
                        :aria-label="target ? $t('Add to :place', { place: target.name }) : $t('Add item')">
                    <x-suggestions id="quick-add-suggestions-{{ $kind }}" placement="above" />
                </div>
                {{ $actions ?? '' }}
                <button class="button shrink-0 px-3 min-[400px]:px-4" data-quick-submit @pointerdown.prevent @mousedown.prevent :aria-label="$t('Add')">
                    <span class="hidden min-[400px]:inline" x-text="$t('Add')"></span>
                    <svg viewBox="0 0 24 24" class="size-6 min-[400px]:hidden" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>
                </button>
            </form>
        </div>
    </dialog>
</div>
