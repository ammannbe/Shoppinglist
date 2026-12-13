{{--
    Camera scan dialog (resources/js/scanner/scan-dialog.js, `openScanner({ mode, title, continuous, onResult })`),
    once in the app shell. States: loading («Scanner wird geladen …» the first time, then «Kamera wird gestartet …»),
    scanning (preview + aiming frame; the scan line stops with reduced motion), found (green frame, the code and its
    format), unavailable (reason + how to allow it), paused. Torch, zoom and the camera switch only when the camera
    offers them. Manual entry (check digit) is always there; its field takes keyboard-wedge scans (`data-wedge`).
    A caller's session (continuous flows, phase 3: the Vorrat scan, pantry-scan-area.js; phase 4: the shopping scan,
    shopping-scan-area.js) adds the mode switch, the target select and the shop chip on top, the result rows below the
    preview (newest first, «Rückgängig» per row, the last result announced by an aria-live region) and a summary line;
    phase 5 (the Inventur, inventory-area.js) adds a title function, «Kamera aus» (state `off`), a «…» menu inside the
    dialog, the result view (<x-inventory-result>) and an own footer.
--}}
<dialog x-data="scanDialog" class="dialog" @close="closed()" data-scan-dialog
    :data-state="state" :data-detector="detectorKind" :data-stats="stats ? JSON.stringify(stats) : null" aria-labelledby="scan-dialog-title">
    <div class="space-y-4">
        <x-dialog-header close="close()" id="scan-dialog-title" x-text="session?.title ? session.title() : (options.title || $t('Scan code'))" />

        {{-- Session on top: mode switch (segmented, 44 px) and the target (e.g. the place for new items) --}}
        <template x-if="session">
            <div class="space-y-3" data-scan-session>
                <div x-show="session.modes?.length" class="grid grid-cols-3 overflow-hidden rounded-lg border border-stone-300" role="group" :aria-label="session.modeLabel">
                    <template x-for="mode in session.modes" :key="mode.value">
                        <button type="button" class="min-h-11 border-l border-stone-300 px-1.5 py-1 text-sm leading-tight first:border-l-0"
                            :class="session.mode === mode.value ? 'bg-emerald-700 font-medium text-white' : 'bg-white text-stone-700 hover:bg-stone-50'"
                            :aria-pressed="session.mode === mode.value" :data-scan-mode="mode.value" @click="session.setMode(mode.value)" x-text="mode.label"></button>
                    </template>
                </div>
                <template x-if="session.targets">
                    <label class="flex items-center gap-2">
                        <span class="shrink-0 text-sm text-stone-600" x-text="session.targets.label"></span>
                        <select class="field h-11 min-w-0 flex-1" data-scan-target @change="session.targets.set($event.target.value)">
                            <option value="" disabled :selected="!session.targets.value" x-text="session.targets.placeholder"></option>
                            <template x-for="option in session.targets.options" :key="option.value">
                                <option :value="option.value" :selected="option.value === session.targets.value" x-text="option.label"></option>
                            </template>
                        </select>
                    </label>
                </template>
                {{-- Current shop (shopping scan): «Laden: M ▾», a native select on top of the chip; scopes in-store codes --}}
                <template x-if="session.shop">
                    <div class="flex">
                        <label class="chip cursor-pointer" data-scan-shop :title="session.shop.label">
                            <span class="truncate" x-text="session.shop.text()"></span>
                            <svg viewBox="0 0 20 20" class="size-4 shrink-0 text-stone-500" fill="currentColor" aria-hidden="true"><path d="M5.5 7.5 10 12l4.5-4.5z"/></svg>
                            <select class="absolute inset-0 size-full cursor-pointer opacity-0" :aria-label="session.shop.label" @change="session.shop.set($event.target.value)">
                                <template x-for="option in session.shop.options" :key="option.value">
                                    <option :value="option.value" :selected="option.value === session.shop.value" x-text="option.label"></option>
                                </template>
                            </select>
                        </label>
                    </div>
                </template>
                {{-- Inventur (phase 5): «Kamera aus» (a keyboard-wedge scanner types into the code field below) and the
                     session's «…» («Inventur verwerfen»); the menu lives inside the dialog (the app's menu is below the top layer) --}}
                <template x-if="session.camera || session.menu?.length">
                    <div class="flex items-center gap-2" data-scan-session-controls>
                        <button x-show="session.camera" type="button" class="chip" :aria-pressed="state === 'off'" @click="toggleCamera()"
                            data-scan-camera-toggle x-text="$t('Camera off')"></button>
                        <span class="flex-1"></span>
                        <div x-show="session.menu?.length" class="relative" x-data="{ menuOpen: false }" @click.outside="menuOpen = false"
                            @keydown.escape="if (menuOpen) { $event.preventDefault(); $event.stopPropagation(); menuOpen = false }">
                            <button type="button" class="icon-button text-stone-500" aria-haspopup="menu" :aria-expanded="menuOpen" :aria-label="session.menuLabel"
                                :title="$t('More')" @click="menuOpen = !menuOpen" data-scan-session-menu>
                                <svg viewBox="0 0 24 24" class="size-5" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>
                            </button>
                            <div x-show="menuOpen" x-transition.opacity.duration.100ms role="menu" class="absolute top-full right-0 z-10 mt-1 min-w-52 overflow-hidden rounded-lg border border-stone-200 bg-white py-1 shadow-lg">
                                <template x-for="action in session.menu" :key="action.label">
                                    <button type="button" role="menuitem" class="menu-item" :class="action.danger && 'text-red-700'" @click="menuOpen = false; action.run()" x-text="action.label"></button>
                                </template>
                            </div>
                        </div>
                    </div>
                </template>
            </div>
        </template>

        {{-- Camera switched off by the session («Kamera aus»): the code field and keyboard-wedge scanners stay --}}
        <p x-show="state === 'off'" class="rounded-lg bg-stone-100 px-4 py-3 text-sm text-stone-700" data-scan-camera-off
            x-text="$t('Camera off. Scan with a USB or Bluetooth scanner or type the code.')"></p>

        {{-- Preview: 4:3 box, the video covers it; the frame marks the decoded region (scan-dialog.js FRAME) --}}
        <div x-show="state !== 'off'" class="relative aspect-[4/3] overflow-hidden rounded-lg bg-stone-900 text-stone-100" data-scan-preview>
            <video x-ref="video" class="absolute inset-0 size-full object-cover" x-show="['scanning', 'found', 'paused'].includes(state)"
                playsinline muted autoplay disablepictureinpicture aria-hidden="true"></video>

            <div x-show="['scanning', 'found'].includes(state)" class="pointer-events-none absolute inset-0 grid place-items-center">
                <div class="relative h-[55%] w-[80%] rounded-md border-2 shadow-[0_0_0_100vmax_rgb(0_0_0/0.35)] transition-colors"
                    :class="state === 'found' ? 'border-emerald-400 bg-emerald-400/20' : 'border-white/90'">
                    <div x-show="state === 'scanning'" class="scan-line absolute inset-x-2 top-1/2 h-0.5 rounded bg-red-500/80"></div>
                </div>
            </div>

            <div x-show="state === 'loading'" class="absolute inset-0 grid place-items-center p-4 text-center text-sm" role="status">
                <span class="flex items-center gap-2">
                    <x-spinner class="size-5" />
                    <span x-text="loadingWhat === 'scanner' ? $t('Loading scanner …') : $t('Starting camera …')"></span>
                </span>
            </div>

            <div x-show="state === 'paused'" class="absolute inset-0 grid place-items-center bg-stone-900/70 p-4 text-center text-sm">
                <button type="button" class="button-secondary" @click="resume()" x-text="$t('Continue scanning')"></button>
            </div>

            <template x-if="state === 'unavailable' && unavailable">
                <div class="absolute inset-0 flex flex-col items-center justify-center gap-2 overflow-y-auto bg-stone-100 p-4 text-center text-stone-800" role="alert" data-scan-unavailable :data-reason="reason">
                    <p class="font-medium" x-text="$t(unavailable.title)"></p>
                    <p class="text-sm" x-text="$t(unavailable.text)"></p>
                    <p x-show="unavailable.help" class="text-sm text-stone-600" x-text="unavailable.help ? $t(unavailable.help) : ''"></p>
                    <button x-show="unavailable.retry" type="button" class="button-secondary mt-1" @click="retry()" x-text="$t('Try again')"></button>
                </div>
            </template>
        </div>

        {{-- Camera controls, only what the camera offers --}}
        <div x-show="state === 'scanning' && (torch || zoomLevels || canSwitch)" class="flex flex-wrap items-center gap-2" data-scan-controls>
            <button x-show="torch" type="button" class="chip" :aria-pressed="torchOn" @click="toggleTorch()" data-scan-torch
                x-text="$t('Light')" :aria-label="torchOn ? $t('Turn the light off') : $t('Turn the light on')"></button>
            <template x-if="zoomLevels">
                <span class="flex gap-2" role="group" :aria-label="$t('Zoom')" data-scan-zoom>
                    <template x-for="level in zoomLevels" :key="level">
                        <button type="button" class="chip" :aria-pressed="zoom === level" @click="setZoom(level)" x-text="`${level}×`"></button>
                    </template>
                </span>
            </template>
            <button x-show="canSwitch" type="button" class="chip" @click="switchCamera()" x-text="$t('Switch camera')" data-scan-switch></button>
        </div>

        {{-- Result of a hit: the code (short form) and its format --}}
        <p x-show="result && !session" aria-live="polite" class="flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900" data-scan-result>
            <span aria-hidden="true">✓</span>
            <span class="min-w-0 break-all font-mono" x-text="result?.display ?? ''"></span>
            <span class="shrink-0 text-xs text-emerald-800" x-text="result ? [result.label ?? (result.kind === 'other' ? $t('Other code') : null), result.link ? $t('GS1 Digital Link') : null].filter(Boolean).join(' · ') : ''"></span>
        </p>
        <p x-show="state === 'scanning' && !result && !session?.rows?.length" class="text-sm text-stone-500" x-text="$t('Hold the code inside the frame.')"></p>

        {{-- Session results: newest first; every change can be undone; further actions as chips --}}
        <template x-if="session">
            <div>
                <p class="sr-only" aria-live="polite" x-text="session.announcement"></p>
                <ul x-show="session.rows.length" class="max-h-60 space-y-1.5 overflow-y-auto" data-scan-rows :aria-label="$t('Scanned')">
                    <template x-for="(row, index) in session.rows" :key="row.id">
                        <li class="rounded-lg px-3 py-1 text-sm" :class="index === 0 && !row.undone ? 'bg-emerald-50 text-emerald-950' : 'bg-stone-50 text-stone-800'"
                            :data-scan-row="row.kind" :data-undone="row.undone ? 'true' : null">
                            <div class="flex items-center gap-2">
                                <span class="w-4 shrink-0 text-center font-medium" aria-hidden="true" x-text="row.icon"></span>
                                <span class="min-w-0 flex-1 py-2 break-words" :class="row.undone && 'text-stone-400 line-through'" x-text="row.text"></span>
                                <button type="button" x-show="row.undo && !row.undone" class="-mr-1 min-h-11 shrink-0 px-1 font-medium text-emerald-800" @click="session.undo(row)" x-text="$t('Undo')"></button>
                            </div>
                            <div x-show="row.actions.length && !row.undone" class="flex flex-wrap gap-2 pb-2 pl-6">
                                <template x-for="action in row.actions" :key="action.label">
                                    <button type="button" class="chip" @click="session.run(row, action)" x-text="action.label"></button>
                                </template>
                            </div>
                        </li>
                    </template>
                </ul>
            </div>
        </template>

        {{-- Manual entry: always there (also without a camera), takes keyboard-wedge scans --}}
        <form class="space-y-1" @submit.prevent="submitManual()">
            <label for="scan-manual" class="label" x-text="$t('Type the code')"></label>
            <div class="flex gap-2">
                <input id="scan-manual" data-wedge x-model="manual" class="field h-11 min-w-0 flex-1 font-mono" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"
                    inputmode="numeric" maxlength="255" :placeholder="$t('EAN or code')" @input="manualError = ''"
                    @code-scanned="submitManual($event.detail.raw)" :aria-invalid="manualError || manualState === 'check' ? 'true' : null">
                <button class="button-secondary shrink-0" :disabled="manualState === 'empty'" x-text="$t('OK')"></button>
            </div>
            <p x-show="manualError === 'check' || manualState === 'check'" role="alert" class="text-sm text-red-700" x-text="$t('The check digit is wrong. Please check the code.')"></p>
            <p x-show="manualError === 'invalid'" role="alert" class="text-sm text-red-700" x-text="$t('This is not a valid code.')"></p>
            <p x-show="state === 'unavailable'" class="text-xs text-stone-500" x-text="$t('USB and Bluetooth scanners work too: they type the code into this field.')"></p>
        </form>

        {{-- Inventur (phase 5, inventory-area.js): «Gescannt n» and the sections Gefunden / Neu / Fehlt / unknown codes --}}
        <template x-if="session?.inventory">
            <x-inventory-result />
        </template>

        {{-- Shopping scan: «Offen: n · Erledigt: m» of the target list, live --}}
        <template x-if="session?.summary">
            <p class="text-sm text-stone-600" data-scan-summary x-text="session.summary()"></p>
        </template>

        {{-- A session's own footer (Inventur: «Später weiter» / «Inventur abschliessen»), otherwise «Fertig» / «Schliessen» --}}
        <template x-if="session?.footer">
            {{-- Sticky at the bottom of the scrolling dialog: the result view gets long --}}
            <div class="dialog-footer sticky -bottom-5 z-10 -mx-5 -mb-5 border-t border-stone-200 bg-white px-5 pt-3 pb-5" data-scan-footer>
                <button type="button" class="button-secondary" @click="session.footer.secondary.run()" x-text="session.footer.secondary.label"></button>
                <button type="button" class="button" :disabled="session.footer.primary.disabled()" @click="session.footer.primary.run()" x-text="session.footer.primary.label"></button>
            </div>
        </template>
        <div x-show="!session?.footer" class="dialog-footer">
            <button type="button" class="button-secondary" @click="close()" x-text="options.continuous ? $t('Done scanning') : $t('Close')"></button>
        </div>
    </div>
</dialog>
