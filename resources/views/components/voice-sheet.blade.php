{{--
    Voice input sheet (resources/js/voice/voice-sheet-area.js, recognizer.js, preview.js, session.js), once in the app
    shell like <x-scan-dialog>. Opened by the microphone of the quick add composer (window event `voice-open`
    { kind, listId }). On top: the target (list or place). Then the opt-in with the privacy text (first use), the
    microphone (aria-pressed; hold-to-talk as a chip; «Fertig» only stops), the live transcript (pending sentences grey,
    final ones black, each removable), the preview (neu / mehr / wieder da / entfällt / unverändert, a checkbox per row,
    «Ändern» edits name, amount and unit), «Tippen statt sprechen» (same parsing, offline too) and the footer
    «Verwerfen» / «Übernehmen (n neu · m geändert · k entfallen)». Errors of the microphone like the camera's
    (`micTexts`). aria-live announces one short summary per sentence. Offline the microphone is greyed out with
    <x-offline-tip key="voice-mic">; a ready preview can still be applied (RxDB only).
--}}
<dialog x-data="voiceSheet({ itemsOf: (id) => itemsOf(id), units: () => unitNames, lists: () => lists,
        products: () => $store.data.products.map((product) => product.name),
        insert: (listId, fields) => insertItemInto(listId, fields), patch: (id, patch) => patchItem(id, patch),
        getItem: (id) => findItem(id), remove: (ids) => removeItems(ids) })"
    x-ref="dialog" class="dialog w-[min(32rem,calc(100vw-1rem))]" @close="closed()" @voice-open.window="openSheet($event.detail)"
    data-voice-sheet :data-phase="phase" aria-labelledby="voice-sheet-title">
    <div class="space-y-4">
        <x-dialog-header close="close()" id="voice-sheet-title" x-text="$t('Voice input')" />

        {{-- Target: the list or place the changes go to --}}
        <template x-if="session && targets.length > 1">
            <label class="flex items-center gap-2">
                <span class="shrink-0 text-sm text-stone-600" x-text="pantry ? $t('Place') : $t('List')"></span>
                <select class="field h-11 min-w-0 flex-1" data-voice-target @change="chooseTarget($event.target.value)">
                    <template x-for="option in targets" :key="option.id">
                        <option :value="option.id" :selected="option.id === session.target" x-text="option.name"></option>
                    </template>
                </select>
            </label>
        </template>
        <p x-show="session && targets.length <= 1 && target" class="text-sm font-medium text-stone-600" x-text="target ? $t('Add to :place', { place: target.name }) : ''"></p>

        {{-- First use: the opt-in with the privacy text (the provider comes from the server's configuration) --}}
        <template x-if="phase === 'intro'">
            <div class="space-y-3 rounded-lg bg-stone-100 p-4" data-voice-intro>
                <p class="font-medium" x-text="$t('Speak instead of typing')"></p>
                <p class="text-sm text-stone-700" x-text="$t('Say what you have or need, sentence by sentence, e.g. “drei Eier, ein halbes Kilo Mehl”. You see everything first and decide what is applied.')"></p>
                <p class="text-sm text-stone-700" data-voice-privacy x-text="privacyText"></p>
                <button type="button" class="button w-full" @click="enable()" data-voice-enable x-text="$t('Turn on voice input')"></button>
                <p class="text-xs text-stone-500" x-text="$t('You can turn it off again in the settings.')"></p>
            </div>
        </template>

        {{-- Microphone not available (like the camera of the scan dialog) --}}
        <template x-if="phase === 'unavailable' && unavailable">
            <div class="space-y-2 rounded-lg bg-stone-100 p-4 text-center" role="alert" data-voice-unavailable :data-reason="reason">
                <p class="font-medium" x-text="$t(unavailable.title)"></p>
                <p class="text-sm" x-text="$t(unavailable.text)"></p>
                <p x-show="unavailable.help" class="text-sm text-stone-600" x-text="unavailable.help ? $t(unavailable.help) : ''"></p>
                <button x-show="unavailable.retry" type="button" class="button-secondary" @click="retry()" x-text="$t('Try again')"></button>
                <p class="text-xs text-stone-500" x-text="$t('Typing below works without the microphone.')"></p>
            </div>
        </template>

        {{-- Microphone: a tap starts/stops; hold-to-talk records while pressed --}}
        <template x-if="phase === 'ready' || phase === 'listening'">
            <div class="flex flex-col items-center gap-2 py-2" data-voice-controls>
                <div class="relative" data-offline-anchor>
                    <x-offline-tip key="voice-mic" />
                    <span class="pointer-events-none absolute inset-0 rounded-full bg-emerald-200 transition-transform duration-100 motion-reduce:transition-none" aria-hidden="true"
                        :style="phase === 'listening' ? `transform: scale(${1 + Math.min(0.25, level * 4)})` : 'transform: scale(1)'"></span>
                    <button type="button" class="relative flex size-18 items-center justify-center rounded-full text-white shadow-md"
                        :class="[phase === 'listening' ? 'bg-red-600' : 'bg-emerald-700', !$store.sync.online && 'opacity-50']"
                        :aria-pressed="phase === 'listening' || holding" :aria-disabled="$store.sync.online && !busy ? null : 'true'"
                        :aria-label="holdMode ? $t('Hold to talk') : (phase === 'listening' ? $t('Stop recording') : $t('Start recording'))"
                        data-voice-mic @click="!holdMode && toggleListening()"
                        @pointerdown="holdMode && ($event.preventDefault(), press())" @pointerup="release()" @pointerleave="release()" @pointercancel="release()"
                        @keydown.space.prevent="holdMode && !holding && press()" @keyup.space.prevent="holdMode && release()">
                        <x-spinner x-show="busy" />
                        <svg x-show="!busy" viewBox="0 0 24 24" class="size-8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                            <rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>
                        </svg>
                    </button>
                </div>
                <p class="min-h-5 text-sm text-stone-600" data-voice-status
                    x-text="phase === 'listening' ? (speaking ? $t('Listening …') : $t('Speak, sentence by sentence.')) : (holdMode ? $t('Hold the microphone while you speak.') : $t('Tap the microphone and speak.'))"></p>
                <div class="flex flex-wrap items-center justify-center gap-2">
                    <button type="button" class="chip" :aria-pressed="holdMode" @click="setHoldMode(!holdMode)" data-voice-hold x-text="$t('Hold to talk')"></button>
                    <button x-show="phase === 'listening'" type="button" class="button-secondary" @click="stopListening('user')" data-voice-done x-text="$t('Finished')"></button>
                </div>
            </div>
        </template>

        {{-- Live transcript: final sentences black (removable), pending ones grey --}}
        <template x-if="transcript.length">
            <section class="space-y-1" :aria-label="$t('Recognised')">
                <h3 class="section-title" x-text="$t('Recognised')"></h3>
                <ul class="max-h-40 space-y-1 overflow-y-auto" data-voice-transcript>
                    <template x-for="sentence in transcript" :key="sentence.id">
                        <li class="flex min-h-9 items-center gap-2 text-sm" :data-status="sentence.status">
                            <span x-show="sentence.status === 'final'" class="min-w-0 flex-1 text-stone-900" x-text="sentence.text"></span>
                            <span x-show="sentence.status === 'pending'" class="min-w-0 flex-1 text-stone-400" x-text="$t('… being recognised')"></span>
                            <span x-show="sentence.status === 'empty'" class="min-w-0 flex-1 text-stone-400" x-text="$t('Nothing recognised')"></span>
                            <span x-show="sentence.status === 'error'" class="min-w-0 flex-1 text-red-700" x-text="$t('Not recognised')"></span>
                            <button x-show="sentence.status === 'final'" type="button" class="icon-button size-9 text-stone-400" @click="removeSentence(sentence.id)"
                                :aria-label="$t('Remove “:text”', { text: sentence.text })" :title="$t('Remove')">✕</button>
                        </li>
                    </template>
                </ul>
            </section>
        </template>

        {{-- Preview: one row per product, ticked ones are applied --}}
        <template x-if="rows.length">
            <section class="space-y-1" data-voice-preview>
                <h3 class="section-title" x-text="$t('Preview')"></h3>
                <ul class="divide-y divide-stone-200 rounded-lg border border-stone-200 bg-white">
                    <template x-for="row in rows" :key="row.key">
                        <li class="px-2" :data-change="row.change" data-voice-row>
                            <template x-if="editing?.key !== row.key">
                                <div class="flex min-h-11 items-center gap-2">
                                    <button type="button" role="checkbox" :aria-checked="row.selected" :disabled="row.change === 'same'" class="flex min-h-11 min-w-0 flex-1 items-center gap-3 text-left disabled:opacity-60" @click="toggleRow(row.key)">
                                        <span class="flex size-5 shrink-0 items-center justify-center rounded border" :class="row.selected ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-stone-400'" aria-hidden="true">
                                            <svg x-show="row.selected" viewBox="0 0 20 20" class="size-4" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M5 10l3.5 3.5L15 7"/></svg>
                                        </span>
                                        <span class="min-w-0 flex-1">
                                            <span class="block truncate">
                                                <span x-show="amount(row)" class="text-stone-500" x-text="amount(row)"></span>
                                                <span x-text="row.name"></span>
                                                <span x-show="row.note" class="text-stone-500" x-text="row.note ? `(${row.note})` : ''"></span>
                                            </span>
                                            <span x-show="row.result && amount(row.result) !== amount(row)" class="block text-xs text-stone-500" x-text="row.result ? $t('→ :amount', { amount: amount(row.result) || '1' }) : ''"></span>
                                        </span>
                                        <span class="shrink-0 rounded-full px-2 py-0.5 text-xs font-medium"
                                            :class="{ 'bg-emerald-100 text-emerald-800': row.change === 'new', 'bg-sky-100 text-sky-800': ['more', 'reopen', 'set'].includes(row.change), 'bg-amber-100 text-amber-800': ['gone', 'less'].includes(row.change), 'bg-stone-100 text-stone-600': row.change === 'same' }"
                                            x-text="changeLabel(row)"></span>
                                    </button>
                                    <button x-show="row.change !== 'same'" type="button" class="icon-button size-11 text-stone-500" @click="editRow(row.key)" :aria-label="$t('Change “:name”', { name: row.name })" :title="$t('Change')">
                                        <svg viewBox="0 0 24 24" class="size-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4"/></svg>
                                    </button>
                                </div>
                            </template>
                            <template x-if="editing?.key === row.key">
                                <form class="flex flex-wrap items-end gap-2 py-2" @submit.prevent="saveEdit()" data-voice-edit>
                                    <label class="min-w-0 flex-[2_1_8rem] text-xs text-stone-600"><span x-text="$t('Name')"></span>
                                        <input class="field w-full" x-model="editing.name" required></label>
                                    <label class="w-20 text-xs text-stone-600"><span x-text="$t('Amount')"></span>
                                        <input class="field w-full" x-model="editing.amount" inputmode="decimal"></label>
                                    <label class="w-24 text-xs text-stone-600"><span x-text="$t('Unit')"></span>
                                        <input class="field w-full" x-model="editing.unit"></label>
                                    <div class="flex w-full gap-2">
                                        <button type="button" class="button-secondary flex-1" @click="editing = null" x-text="$t('Cancel')"></button>
                                        <button class="button flex-1" x-text="$t('Save')"></button>
                                    </div>
                                </form>
                            </template>
                        </li>
                    </template>
                </ul>
            </section>
        </template>

        {{-- Typing instead of speaking: the same parsing (offline too) --}}
        <form class="flex items-stretch gap-2" @submit.prevent="submitTyped()" data-voice-typed>
            <input class="field min-w-0 flex-1" x-model="typed" autocomplete="off" enterkeyhint="send" :aria-label="$t('Type instead of speaking')" :placeholder="$t('Type instead of speaking')">
            <button class="button-secondary shrink-0" :disabled="!typed.trim()" x-text="$t('Add')"></button>
        </form>

        <p x-show="error" class="text-sm text-red-700" role="alert" data-voice-error x-text="error"></p>
        <p class="sr-only" aria-live="polite" data-voice-announcement x-text="announcement"></p>

        <div class="dialog-footer">
            <button type="button" class="button-secondary" @click="discard()" data-voice-discard x-text="$t('Discard')"></button>
            <button type="button" class="button" :disabled="!summary.total || busy" @click="apply()" data-voice-apply :aria-label="applyLabel">
                <span class="flex flex-col items-center leading-tight">
                    <span x-text="$t('Apply')"></span>
                    <span class="text-xs font-normal opacity-90" x-text="applyCounts"></span>
                </span>
            </button>
        </div>
    </div>
</dialog>
