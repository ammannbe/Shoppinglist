{{--
    Voice input sheet (resources/js/voice/voice-sheet-area.js, recognizer.js, preview.js, session.js), once in the app
    shell like <x-scan-dialog>. Opened by the microphone of the quick add composer (window event `voice-open`
    { kind, listId }). On top: the target (list or place). Then the opt-in with the privacy text (first use), the
    microphone (aria-pressed; «Antippen | Gedrückt halten» as two chips; «Fertig» only stops), the live transcript (pending sentences grey,
    final ones black, each removable), the preview (neu / mehr / wieder da / entfällt / unverändert, a checkbox per row,
    «Ändern» edits name, amount and unit), «Tippen statt sprechen» (same parsing, offline too) and the footer
    «Verwerfen» / «Übernehmen (n neu · m geändert · k entfallen)». Errors of the microphone like the camera's
    (`micTexts`). aria-live announces one short summary per sentence. Offline the microphone is greyed out with
    <x-offline-tip key="voice-mic">; a ready preview can still be applied (RxDB only).
    Vorrat (package 3): the mode (Einräumen | Aufbrauchen | Inventur), the scope (a place or «Alle Orte», then «Neue
    Einträge in»), the AI's reading («liest …»; a notice when the local reading was used), a row «welcher?» for a name
    that fits several items, and in the Inventur the separate block «nicht Genanntes entfernen» (default off, an own
    confirmation before «Übernehmen»).
    Transcript repair («Meintest du …?», repair.js and the AI's corrections): uncertain words underlined in «Erkannt», a
    row from a correction shows «Sanft → Senf?» (✓/✕), several candidates as a question, unsure rows «bitte prüfen» and
    unticked.
--}}
<dialog x-data="voiceSheet({ itemsOf: (id) => itemsOf(id), units: () => unitNames, lists: () => lists,
        products: () => $store.data.products.map((product) => product.name),
        insert: (listId, fields) => insertItemInto(listId, fields), patch: (id, patch) => patchItem(id, patch),
        getItem: (id) => findItem(id), remove: (ids) => removeItems(ids), categoryOf: (name) => categoryOf(name), categoryLabel: (key) => categoryLabel(key),
        addUnit: (name) => rememberUnit(name) })"
    x-ref="dialog" class="dialog w-[min(32rem,calc(100vw-1rem))]" @close="closed()" @voice-open.window="openSheet($event.detail)"
    data-voice-sheet :data-phase="phase" aria-labelledby="voice-sheet-title">
    <div class="space-y-4">
        <x-dialog-header close="close()" id="voice-sheet-title" x-text="$t('Voice input')" />

        {{-- Vorrat: the mode (Einräumen | Aufbrauchen | Inventur), the scope and the place of new items in «Alle Orte» --}}
        <template x-if="session && pantry">
            <div class="space-y-3" data-voice-pantry>
                <div class="grid grid-cols-3 overflow-hidden rounded-lg border border-stone-300" role="group" :aria-label="$t('Mode')">
                    <template x-for="mode in modes" :key="mode.value">
                        <button type="button" class="min-h-11 border-l border-stone-300 px-1.5 py-1 text-sm leading-tight first:border-l-0"
                            :class="session.mode === mode.value ? 'bg-emerald-700 font-medium text-white' : 'bg-white text-stone-700 hover:bg-stone-50'"
                            :aria-pressed="session.mode === mode.value" :data-voice-mode="mode.value" @click="setMode(mode.value)" x-text="mode.label"></button>
                    </template>
                </div>
                <label class="flex items-center gap-2">
                    <span class="w-24 shrink-0 text-sm text-stone-600" x-text="$t('Area')"></span>
                    <select class="field h-11 min-w-0 flex-1" data-voice-scope @change="setScope($event.target.value)">
                        <option value="all" :selected="session.scope === 'all'" x-text="$t('All places')"></option>
                        <template x-for="place in places" :key="place.id">
                            <option :value="place.id" :selected="place.id === session.scope" x-text="place.name"></option>
                        </template>
                    </select>
                </label>
                <template x-if="session.scope === 'all'">
                    <label class="flex items-center gap-2">
                        <span class="w-24 shrink-0 text-sm text-stone-600" x-text="$t('New items in')"></span>
                        <select class="field h-11 min-w-0 flex-1" data-voice-target @change="chooseTarget($event.target.value)">
                            <option value="" disabled :selected="!session.target" x-text="$t('Choose a place')"></option>
                            <template x-for="place in places" :key="place.id">
                                <option :value="place.id" :selected="place.id === session.target" x-text="place.name"></option>
                            </template>
                        </select>
                    </label>
                </template>
            </div>
        </template>

        {{-- Target: the list the changes go to --}}
        <template x-if="session && !pantry && targets.length > 1">
            <label class="flex items-center gap-2">
                <span class="shrink-0 text-sm text-stone-600" x-text="pantry ? $t('Place') : $t('List')"></span>
                <select class="field h-11 min-w-0 flex-1" data-voice-target @change="chooseTarget($event.target.value)">
                    <template x-for="option in targets" :key="option.id">
                        <option :value="option.id" :selected="option.id === session.target" x-text="option.name"></option>
                    </template>
                </select>
            </label>
        </template>
        <p x-show="session && !pantry && targets.length <= 1 && target" class="text-sm font-medium text-stone-600" x-text="target ? $t('Add to :place', { place: target.name }) : ''"></p>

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

        {{-- Microphone: a tap starts/stops («Antippen»); «Gedrückt halten» records while pressed and sends on release. The
             press captures the pointer and blocks the touch gestures of the browser (touch-action none, no callout or text
             selection, no context menu on a long press), so a long press or a small move does not cancel it. --}}
        <template x-if="phase === 'ready' || phase === 'listening'">
            <div class="flex flex-col items-center gap-2 py-2" data-voice-controls>
                <div class="relative" data-offline-anchor>
                    <x-offline-tip key="voice-mic" />
                    <span class="pointer-events-none absolute inset-0 rounded-full bg-emerald-200 transition-transform duration-100 motion-reduce:transition-none" aria-hidden="true"
                        :class="holdMode && holding && 'bg-red-200'"
                        :style="(holdMode ? holding : phase === 'listening') ? `transform: scale(${1.08 + Math.min(0.25, level * 4)})` : 'transform: scale(1)'"></span>
                    <button type="button" class="relative flex size-18 touch-none items-center justify-center rounded-full text-white shadow-md select-none [-webkit-touch-callout:none] [-webkit-user-select:none]"
                        :class="[(holdMode ? holding : phase === 'listening') ? 'bg-red-600' : 'bg-emerald-700', !$store.sync.online && 'opacity-50']"
                        :aria-pressed="holdMode ? holding : phase === 'listening'" :aria-disabled="$store.sync.online && !busy ? null : 'true'"
                        :aria-label="holdMode ? (holding ? $t('Release to send') : $t('Hold to talk')) : (phase === 'listening' ? $t('Stop recording') : $t('Start recording'))"
                        data-voice-mic :data-holding="holding" @click="!holdMode && toggleListening()"
                        @pointerdown="holdStart($event)" @pointerup="release()" @pointercancel="release()" @lostpointercapture="release()"
                        @touchstart="holdMode && $event.preventDefault()" @contextmenu="holdMode && $event.preventDefault()"
                        @keydown.space.prevent="holdMode && press()" @keyup.space.prevent="holdMode && release()">
                        <x-spinner x-show="busy" />
                        <svg x-show="!busy" viewBox="0 0 24 24" class="pointer-events-none size-8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                            <rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>
                        </svg>
                    </button>
                </div>
                <p class="min-h-5 text-center text-sm text-stone-600" data-voice-status aria-live="polite"
                    x-text="holdMode
                        ? (holding ? $t('Recording … release to send.') : (holdHint || $t('Hold the microphone while you speak. Releasing sends it.')))
                        : (phase === 'listening' ? (speaking ? $t('Listening …') : $t('Speak, sentence by sentence.')) : $t('Tap the microphone and speak.'))"></p>
                {{-- How the microphone works: tap (start/stop, pauses split the sentences) or hold (device only) --}}
                <div class="flex flex-wrap items-center justify-center gap-2">
                    <div class="flex gap-2" role="group" :aria-label="$t('Recording mode')" data-voice-hold-mode>
                        <button type="button" class="chip" :aria-pressed="!holdMode" @click="setHoldMode(false)" data-voice-tap x-text="$t('Tap to talk')"></button>
                        <button type="button" class="chip" :aria-pressed="holdMode" @click="setHoldMode(true)" data-voice-hold x-text="$t('Hold to talk')"></button>
                    </div>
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
                            {{-- Uncertain words of the transcript repair (repair.js) underlined, with the suggestion --}}
                            <span x-show="sentence.status === 'final'" class="min-w-0 flex-1 text-stone-900">
                                {{-- No whitespace between the parts: «Sanft.» stays one word --}}
                                <template x-for="(segment, index) in sentence.segments ?? []" :key="index"><span :class="segment.mark && 'underline decoration-amber-500 decoration-wavy decoration-2 underline-offset-4'" :data-voice-uncertain="segment.mark ? '' : null" :title="segment.mark ? $t('Uncertain, maybe “:name”', { name: segment.mark.meant }) : null"><span x-text="segment.text"></span><span x-show="segment.mark" class="sr-only" x-text="segment.mark ? ` (${$t('Uncertain, maybe “:name”', { name: segment.mark.meant })})` : ''"></span></span></template>
                            </span>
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

        <p x-show="thinking" class="flex items-center gap-2 text-sm text-stone-500" role="status" data-voice-thinking><x-spinner /><span x-text="$t('Reading what you said …')"></span></p>
        <p x-show="notice" class="notice text-sm" role="status" data-voice-notice x-text="notice"></p>

        {{-- Preview: one row per product, ticked ones are applied --}}
        <template x-if="rows.length">
            <section class="space-y-1" data-voice-preview>
                <h3 class="section-title" x-text="$t('Preview')"></h3>
                <ul class="divide-y divide-stone-200 rounded-lg border border-stone-200 bg-white">
                    <template x-for="row in rows" :key="row.key">
                        <li class="px-2" :class="row.review && 'bg-amber-50'" :data-change="row.change" :data-review="row.review ? 'true' : null" data-voice-row>
                            {{-- Several items fit the name (two places, similar names): which one? --}}
                            <template x-if="row.change === 'choose'">
                                <label class="flex min-h-11 flex-wrap items-center gap-2 py-1" data-voice-choose>
                                    <span class="min-w-0 flex-1 text-sm"><span x-text="row.name"></span> <span class="text-stone-500" x-text="$t('which one?')"></span></span>
                                    <select class="field h-11 min-w-0 flex-1" @change="chooseItem(row.key, $event.target.value)" :aria-label="$t('Which entry is “:name”?', { name: row.name })">
                                        <option value="" selected disabled x-text="$t('Pick one')"></option>
                                        <template x-for="option in row.options" :key="option.id">
                                            <option :value="option.id" x-text="`${option.name}${amount(option) ? ` (${amount(option)})` : ''} · ${places.find((place) => place.id === option.shopping_list_id)?.name ?? ''}`"></option>
                                        </template>
                                    </select>
                                </label>
                            </template>
                            <template x-if="editing?.key !== row.key && row.change !== 'choose'">
                                <div>
                                <div class="flex min-h-11 items-center gap-2">
                                    <button type="button" role="checkbox" :aria-checked="row.selected" :disabled="row.change === 'same'" class="flex min-h-11 min-w-0 flex-1 items-center gap-3 text-left disabled:opacity-60" @click="toggleRow(row.key)">
                                        <span class="flex size-5 shrink-0 items-center justify-center rounded border" :class="row.selected ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-stone-400'" aria-hidden="true">
                                            <svg x-show="row.selected" viewBox="0 0 20 20" class="size-4" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M5 10l3.5 3.5L15 7"/></svg>
                                        </span>
                                        <span class="min-w-0 flex-1">
                                            <span class="block truncate">
                                                <span x-show="amount(row)" class="text-stone-500" x-text="amount(row)"></span>
                                                <span x-text="row.name"></span>
                                            </span>
                                            {{-- Notiz (`note`, like the item rows): what goes with the item, e.g. «laktosefrei» --}}
                                            <span x-show="row.note" class="block truncate text-xs text-stone-500" data-voice-note x-text="row.note"></span>
                                            {{-- Which existing entry and why (same name, synonym, general name, AI); a new one: what was said --}}
                                            <span x-show="matchLabel(row)" class="block text-xs break-words text-stone-500" data-voice-match :data-reason="row.match ?? ''" x-text="matchLabel(row)"></span>
                                            <span x-show="row.change === 'new' && row.said && row.said !== row.name" class="block truncate text-xs text-stone-500" data-voice-said
                                                x-text="row.said ? $t('Said: “:said”', { said: row.said }) : ''"></span>
                                            <span x-show="row.parts" class="block text-xs text-sky-800" data-voice-parts
                                                x-text="row.parts ? $t(':parts added up', { parts: row.parts.map((part) => amount(part) || '1').join(' + ') }) : ''"></span>
                                            <span x-show="row.result && amount(row.result) !== amount(row)" class="block text-xs text-stone-500" x-text="row.result ? $t('→ :amount', { amount: amount(row.result) || '1' }) : ''"></span>
                                        </span>
                                        <span x-show="row.review && !row.correction?.heard && row.unitStatus?.status !== 'new'" class="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800" data-voice-review x-text="$t('please check')"></span>
                                        <span class="shrink-0 rounded-full px-2 py-0.5 text-xs font-medium"
                                            :class="{ 'bg-emerald-100 text-emerald-800': row.change === 'new', 'bg-sky-100 text-sky-800': ['more', 'reopen', 'set'].includes(row.change), 'bg-amber-100 text-amber-800': ['gone', 'less'].includes(row.change), 'bg-stone-100 text-stone-600': row.change === 'same' }"
                                            x-text="changeLabel(row)"></span>
                                    </button>
                                    <button x-show="row.change !== 'same'" type="button" class="icon-button size-11 text-stone-500" @click="editRow(row.key)" :aria-label="$t('Change “:name”', { name: row.name })" :title="$t('Change')">
                                        <svg viewBox="0 0 24 24" class="size-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4"/></svg>
                                    </button>
                                </div>
                                {{-- Added up («2 + 1 zusammengezählt»): back to the amount said last. A unit the app does not know: never
                                     created silently, «Als neue Einheit anlegen» or the nearest known unit (the row stays unticked until then). --}}
                                <template x-if="row.parts || row.unitStatus?.status === 'new'">
                                    <div class="flex flex-wrap items-center gap-2 pb-2 pl-8 text-sm" data-voice-row-actions>
                                        <button x-show="row.parts" type="button" class="touch-target text-xs font-medium text-emerald-800 underline" @click="splitRow(row.key)" data-voice-split
                                            x-text="$t('Do not add up')"></button>
                                        <template x-if="row.unitStatus?.status === 'new' && !row.unitStatus.decision">
                                            <div class="flex flex-wrap items-center gap-2" data-voice-unit-new>
                                                <span class="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800" x-text="$t('New unit “:unit”', { unit: row.unitStatus.unit })"></span>
                                                <button type="button" class="chip" @click="createUnit(row)" data-voice-unit-create x-text="$t('Create as new unit')"></button>
                                                <button x-show="row.unitStatus.suggestion" type="button" class="chip" @click="chooseUnit(row, row.unitStatus.suggestion)" data-voice-unit-map
                                                    x-text="row.unitStatus.suggestion ? $t('Change to “:unit”', { unit: row.unitStatus.suggestion }) : ''"></button>
                                            </div>
                                        </template>
                                        <template x-if="row.unitStatus?.decision">
                                            <p class="flex flex-wrap items-center gap-x-2 text-xs text-stone-500" data-voice-unit-decided>
                                                <span x-text="row.unitStatus.decision === '__create' ? $t('New unit “:unit” will be created', { unit: row.unitStatus.unit }) : $t('Unit “:unit” instead of “:said”', { unit: row.unitStatus.decision, said: row.unitStatus.unit })"></span>
                                                <button type="button" class="touch-target font-medium text-emerald-800 underline" @click="chooseUnit(row, null)" x-text="$t('Change')"></button>
                                            </p>
                                        </template>
                                    </div>
                                </template>
                                {{-- «Meintest du …?»: a row from a repaired word (repair.js, or the AI's correction). Unsure: the chip
                                     «Sanft → Senf?» with ✓/✕, several candidates as a question; sure or decided: «statt «Sanft»» with
                                     the way back. The pencil edits as usual; nothing is applied before «Übernehmen». --}}
                                <template x-if="row.correction?.heard">
                                    <div class="flex flex-wrap items-center gap-2 pb-2 pl-8 text-sm" data-voice-correction :data-decision="row.correction.decision ?? ''">
                                        <template x-if="row.review && row.correction.alternatives.length < 2">
                                            <div class="flex flex-wrap items-center gap-2">
                                                <span class="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800" data-voice-review x-text="$t('please check')"></span>
                                                <span class="text-stone-700" x-text="correctionLabel(row)"></span>
                                                <button type="button" class="chip" @click="acceptCorrection(row)" :aria-label="$t('Use “:name”', { name: row.correction.meant })" data-voice-accept>✓ <span x-text="$t('Yes')"></span></button>
                                                <button type="button" class="chip" @click="revertCorrection(row)" :aria-label="$t('Keep “:name”', { name: row.correction.heard })" data-voice-revert>✕ <span x-text="$t('No, as heard')"></span></button>
                                            </div>
                                        </template>
                                        <template x-if="row.review && row.correction.alternatives.length > 1">
                                            <div class="flex flex-wrap items-center gap-2" data-voice-ambiguous>
                                                <span class="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800" data-voice-review x-text="$t('please check')"></span>
                                                <span class="text-stone-700" x-text="$t('Did you mean')"></span>
                                                <template x-for="(name, index) in row.correction.alternatives" :key="name">
                                                    <span class="flex items-center gap-2">
                                                        <span x-show="index > 0" class="text-stone-500" x-text="$t('or')"></span>
                                                        <button type="button" class="chip" @click="pickCorrection(row, name)" x-text="name"></button>
                                                        <span x-show="index === row.correction.alternatives.length - 1" class="-ml-1 text-stone-700">?</span>
                                                    </span>
                                                </template>
                                                <button type="button" class="chip" @click="revertCorrection(row)" :aria-label="$t('Keep “:name”', { name: row.correction.heard })" x-text="$t('None of these')"></button>
                                            </div>
                                        </template>
                                        <template x-if="!row.review">
                                            <p class="flex flex-wrap items-center gap-x-2 text-xs text-stone-500">
                                                <span x-text="row.correction.decision === 'revert' ? $t('Kept as heard (suggestion “:name”)', { name: row.correction.meant }) : $t('Instead of “:heard”', { heard: row.correction.heard })"></span>
                                                <button type="button" class="touch-target font-medium text-emerald-800 underline" data-voice-undo-correction
                                                    @click="row.correction.decision ? undoCorrection(row) : revertCorrection(row)"
                                                    x-text="row.correction.decision === 'revert' ? $t('Use “:name”', { name: row.correction.meant }) : $t('Keep “:name”', { name: row.correction.heard })"></button>
                                            </p>
                                        </template>
                                    </div>
                                </template>
                                </div>
                            </template>
                            <template x-if="editing?.key === row.key">
                                {{-- Name and unit with the shared suggestions (suggest.js: products, the app's and the user's units), the Notiz --}}
                                <form class="flex flex-wrap items-end gap-2 py-2" @submit.prevent="saveEdit()" data-voice-edit>
                                    <label class="min-w-0 flex-[2_1_8rem] text-xs text-stone-600"><span x-text="$t('Name')"></span>
                                        <span class="relative block" @click.outside="close()" x-data="suggestField({ source: 'product', get: () => editing.name, set: (value) => editing.name = value })">
                                            <input class="field w-full" x-model="editing.name" required autocomplete="off" autocorrect="off"
                                                role="combobox" aria-autocomplete="list" aria-controls="voice-edit-name-suggestions" :aria-expanded="visible"
                                                :aria-activedescendant="active >= 0 ? `voice-edit-name-suggestions-${active}` : null"
                                                @input="input()" @blur="blur()" @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)"
                                                @keydown.enter="enter($event)" @keydown.escape="if (visible) { $event.preventDefault(); $event.stopPropagation(); close() }">
                                            <x-suggestions id="voice-edit-name-suggestions" />
                                        </span></label>
                                    <label class="w-20 text-xs text-stone-600"><span x-text="$t('Amount')"></span>
                                        <input class="field w-full" x-model="editing.amount" inputmode="decimal"></label>
                                    <label class="w-24 text-xs text-stone-600"><span x-text="$t('Unit')"></span>
                                        <span class="relative block" @click.outside="close()"
                                            x-data="suggestField({ source: 'unit', get: () => editing.unit ?? '', set: (value) => editing.unit = value, units: () => unitNames })">
                                            <input class="field w-full" x-model="editing.unit" autocomplete="off" autocorrect="off" autocapitalize="off"
                                                role="combobox" aria-autocomplete="list" aria-controls="voice-edit-unit-suggestions" :aria-expanded="visible"
                                                :aria-activedescendant="active >= 0 ? `voice-edit-unit-suggestions-${active}` : null"
                                                @input="input()" @focus="input()" @blur="blur()" @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)"
                                                @keydown.enter="enter($event)" @keydown.escape="if (visible) { $event.preventDefault(); $event.stopPropagation(); close() }">
                                            <x-suggestions id="voice-edit-unit-suggestions" />
                                        </span></label>
                                    <label class="w-full text-xs text-stone-600"><span x-text="$t('Note')"></span>
                                        <input class="field w-full" x-model="editing.note" maxlength="255" autocomplete="off" data-voice-edit-note
                                            :placeholder="$t('e.g. lactose-free')"></label>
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

        {{-- Inventur: not mentioned items of the scope as «Aufgebraucht» (never deleted), off by default, own confirmation --}}
        <template x-if="session && pantry && session.mode === 'inventory'">
            <section class="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3" data-voice-removal>
                <label class="flex cursor-pointer items-start gap-3">
                    <input type="checkbox" class="mt-1 size-4 accent-emerald-700" :checked="session.removal" @change="setRemoval($event.target.checked)" data-voice-removal-toggle>
                    <span>
                        <span class="block text-sm font-medium" x-text="$t('Inventory (remove what was not mentioned)')"></span>
                        <span class="block text-xs text-stone-600" x-text="$t('Open items of the area you did not mention are proposed as used up. Nothing is deleted.')"></span>
                    </span>
                </label>
                <template x-if="session.removal">
                    <div class="space-y-2">
                        <template x-if="categories.length > 1">
                            <label class="flex items-center gap-2">
                                <span class="shrink-0 text-sm text-stone-600" x-text="$t('Only')"></span>
                                <select class="field h-11 min-w-0 flex-1" @change="setCategory($event.target.value)" data-voice-category>
                                    <option value="" :selected="!session.category" x-text="$t('All categories')"></option>
                                    <template x-for="category in categories" :key="category.value">
                                        <option :value="category.value" :selected="category.value === session.category" x-text="category.label"></option>
                                    </template>
                                </select>
                            </label>
                        </template>
                        <p x-show="!missing.length" class="text-sm text-stone-600" x-text="$t('Everything open was mentioned.')"></p>
                        <ul x-show="missing.length" class="divide-y divide-amber-200" data-voice-missing>
                            <template x-for="row in missing" :key="row.key">
                                <li>
                                    <button type="button" role="checkbox" :aria-checked="row.selected" class="flex min-h-11 w-full items-center gap-3 text-left" @click="toggleRow(row.key)">
                                        <span class="flex size-5 shrink-0 items-center justify-center rounded border" :class="row.selected ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-stone-400'" aria-hidden="true">
                                            <svg x-show="row.selected" viewBox="0 0 20 20" class="size-4" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M5 10l3.5 3.5L15 7"/></svg>
                                        </span>
                                        <span class="min-w-0 flex-1 truncate"><span x-show="amount(row)" class="text-stone-500" x-text="amount(row)"></span> <span x-text="row.name"></span></span>
                                        <span class="shrink-0 text-xs text-amber-800" x-text="$t('→ used up')"></span>
                                    </button>
                                </li>
                            </template>
                        </ul>
                        <label x-show="summary.missing" class="flex cursor-pointer items-start gap-3 pt-1">
                            <input type="checkbox" class="mt-1 size-4 accent-emerald-700" x-model="removalConfirmed" data-voice-removal-confirm>
                            <span class="text-sm font-medium" x-text="$t('Yes, mark :count not mentioned items as used up', { count: summary.missing })"></span>
                        </label>
                    </div>
                </template>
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
            <button type="button" class="button" :disabled="applyBlocked" @click="apply()" data-voice-apply :aria-label="applyLabel">
                <span class="flex flex-col items-center leading-tight">
                    <span x-text="$t('Apply')"></span>
                    <span class="text-xs font-normal opacity-90" x-text="applyCounts"></span>
                </span>
            </button>
        </div>
    </div>
</dialog>
