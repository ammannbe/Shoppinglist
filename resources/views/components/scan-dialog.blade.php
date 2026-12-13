{{--
    Camera scan dialog (resources/js/scanner/scan-dialog.js, `openScanner({ mode, title, continuous, onResult })`),
    once in the app shell. States: loading («Scanner wird geladen …» the first time, then «Kamera wird gestartet …»),
    scanning (preview + aiming frame; the scan line stops with reduced motion), found (green frame, the code and its
    format), unavailable (reason + how to allow it), paused. Torch, zoom and the camera switch only when the camera
    offers them. Manual entry (check digit) is always there; its field takes keyboard-wedge scans (`data-wedge`).
--}}
<dialog x-data="scanDialog" class="dialog" @close="closed()" data-scan-dialog
    :data-state="state" :data-detector="detectorKind" :data-stats="stats ? JSON.stringify(stats) : null" aria-labelledby="scan-dialog-title">
    <div class="space-y-4">
        <x-dialog-header close="close()" id="scan-dialog-title" x-text="options.title || $t('Scan code')" />

        {{-- Preview: 4:3 box, the video covers it; the frame marks the decoded region (scan-dialog.js FRAME) --}}
        <div class="relative aspect-[4/3] overflow-hidden rounded-lg bg-stone-900 text-stone-100" data-scan-preview>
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
        <p x-show="result" aria-live="polite" class="flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900" data-scan-result>
            <span aria-hidden="true">✓</span>
            <span class="min-w-0 break-all font-mono" x-text="result?.display ?? ''"></span>
            <span class="shrink-0 text-xs text-emerald-800" x-text="result ? [result.label ?? (result.kind === 'other' ? $t('Other code') : null), result.link ? $t('GS1 Digital Link') : null].filter(Boolean).join(' · ') : ''"></span>
        </p>
        <p x-show="state === 'scanning' && !result" class="text-sm text-stone-500" x-text="$t('Hold the code inside the frame.')"></p>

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

        <div class="dialog-footer">
            <button type="button" class="button-secondary" @click="close()" x-text="options.continuous ? $t('Done scanning') : $t('Close')"></button>
        </div>
    </div>
</dialog>
