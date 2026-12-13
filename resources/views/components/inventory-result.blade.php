{{--
    Result view of the Inventur (docs/barcode-scanning-plan.md 4.7; phase 5) inside the scan dialog
    (<x-scan-dialog>, `session.inventory` of resources/js/inventory-area.js; the diff is scanner/inventory.js).
    «Gescannt n», then the sections as `.section-title` + `.section-count`: «Gefunden» (count → «wird n», weight/volume
    «vorhanden»), «Neu» (checkbox, default ticked; in «Alle Orte» the place for new items), «Fehlt» (checkbox, ticked
    when the name has a code, else «kein Code: von Hand prüfen»; a ticked item is «Aufgebraucht» or, with the chip
    «Nachkaufen», «Aufgebraucht + Nachkaufen»; bulk «Alle nachkaufen» / «Keine nachkaufen») and the unknown codes
    («Produkt zuordnen», «Ignorieren»). Rows and controls are 44 px; counters update live.
--}}
<section class="space-y-4 border-t border-stone-200 pt-4" data-inventory
    x-data="{ get diff() { return session.inventory.view(); }, inv: session.inventory }">
    <p class="text-sm font-medium text-stone-800" aria-live="polite" data-inventory-scanned
        x-text="$t('Scanned :count', { count: diff.scanned }) + ' · ' + $t('Found :found · New :new · Missing :missing', { found: diff.found.length, new: diff.added.length, missing: diff.missing.length })"></p>
    <p x-show="!diff.scanned && !diff.missing.length" class="text-sm text-stone-500" x-text="$t('Nothing scanned yet. Scan everything in the place.')"></p>

    {{-- Gefunden: scanned and open in the scope --}}
    <div x-show="diff.found.length" class="space-y-1" data-inventory-section="found">
        <h3 class="section-title flex items-center gap-2"><span x-text="$t('Found')"></span><span class="section-count" x-text="diff.found.length"></span></h3>
        <ul class="divide-y divide-stone-100">
            <template x-for="row in diff.found" :key="row.key">
                <li class="flex min-h-11 items-center gap-2 py-1 text-sm" data-inventory-row="found" :data-name="row.name">
                    <span class="min-w-0 flex-1 break-words">
                        <span class="font-medium" x-text="row.name"></span>
                        <span x-show="row.kind === 'piece'" class="text-stone-700" x-text="row.patch ? $t(':count (app: :app)', { count: row.count, app: row.app }) : row.count"></span>
                        <span x-show="inv.all() && !row.several" class="text-xs text-stone-500" x-text="inv.placeName(row.item.shopping_list_id)"></span>
                    </span>
                    <span class="max-w-[45%] shrink-0 text-right text-xs text-stone-600"
                        x-text="row.patch ? $t('→ becomes :count', { count: row.count }) : (row.several ? $t('present in :count entries', { count: row.items.length }) : (row.kind === 'measure' ? $t('present') : $t('correct')))"></span>
                </li>
            </template>
        </ul>
    </div>

    {{-- Neu: scanned, not open in the scope (used up ones are opened again) --}}
    <div x-show="diff.added.length" class="space-y-1" data-inventory-section="new">
        <h3 class="section-title flex items-center gap-2"><span x-text="$t('New')"></span><span class="section-count" x-text="diff.added.length"></span></h3>
        <label x-show="inv.all() && diff.added.some((row) => !row.reopen)" class="flex items-center gap-2 py-1">
            <span class="shrink-0 text-sm text-stone-600" x-text="$t('New items go to')"></span>
            <select class="field h-11 min-w-0 flex-1" data-inventory-target @change="inv.target.set($event.target.value)">
                <option value="" disabled :selected="!inv.target.value" x-text="$t('Choose a place …')"></option>
                <template x-for="option in inv.target.options" :key="option.value">
                    <option :value="option.value" :selected="option.value === inv.target.value" x-text="option.label"></option>
                </template>
            </select>
        </label>
        <ul class="divide-y divide-stone-100">
            <template x-for="row in diff.added" :key="row.key">
                <li data-inventory-row="new" :data-name="row.name">
                    <label class="flex min-h-11 cursor-pointer items-center gap-3 py-1 text-sm">
                        <input type="checkbox" class="size-5 shrink-0 accent-emerald-700" :checked="row.ticked" @change="inv.toggle(row)">
                        <span class="min-w-0 flex-1 break-words">
                            <span class="font-medium" x-text="row.name"></span> <span class="text-stone-700" x-text="row.count"></span>
                            <span class="block text-xs" :class="row.ticked && !row.placeId ? 'text-amber-800' : 'text-stone-600'"
                                x-text="!row.ticked ? $t('not added') : row.reopen ? $t('→ back in “:place”', { place: inv.placeName(row.placeId) }) : row.placeId ? (inv.all() ? $t('→ add to “:place”', { place: inv.placeName(row.placeId) }) : $t('→ add')) : $t('→ choose a place')"></span>
                        </span>
                    </label>
                </li>
            </template>
        </ul>
    </div>

    {{-- Fehlt: open in the scope, not scanned; «Aufgebraucht» or «Aufgebraucht + Nachkaufen» (decision 6) --}}
    <div x-show="diff.missing.length" class="space-y-1" data-inventory-section="missing">
        <h3 class="section-title flex items-center gap-2"><span x-text="$t('Missing')"></span><span class="section-count" x-text="diff.missing.length"></span></h3>
        <div x-show="inv.restockState().ticked" class="flex flex-wrap gap-2 py-1" role="group" :aria-label="$t('Restock missing items')">
            <button type="button" class="chip" :aria-pressed="inv.restockState().all" @click="inv.restockAll(true)" data-inventory-restock-all x-text="$t('Restock all')"></button>
            <button type="button" class="chip" :aria-pressed="inv.restockState().none" @click="inv.restockAll(false)" data-inventory-restock-none x-text="$t('Restock none')"></button>
        </div>
        <ul class="divide-y divide-stone-100">
            <template x-for="row in diff.missing" :key="row.key">
                <li class="flex items-center gap-2" data-inventory-row="missing" :data-name="row.item.name" :data-ticked="row.ticked ? 'true' : 'false'" :data-restock="row.restock ? 'true' : 'false'">
                    <label class="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 py-1 text-sm">
                        <input type="checkbox" class="size-5 shrink-0 accent-emerald-700" :checked="row.ticked" @change="inv.toggle(row)">
                        <span class="min-w-0 flex-1 break-words">
                            <span class="font-medium" x-text="row.item.name"></span>
                            <span class="text-stone-700" x-text="inv.amountText(row.item)"></span>
                            <span x-show="inv.all()" class="text-xs text-stone-500" x-text="inv.placeName(row.item.shopping_list_id)"></span>
                            <span x-show="!row.hasCode" class="block text-xs text-amber-800" x-text="$t('no code: check by hand')"></span>
                            <span x-show="row.ticked" class="block text-xs text-stone-600" x-text="row.restock ? $t('→ used up + restock') : $t('→ used up')"></span>
                        </span>
                    </label>
                    <button type="button" x-show="row.ticked" class="chip shrink-0" :aria-pressed="row.restock" @click="inv.restock(row)"
                        :aria-label="$t('Restock :name', { name: row.item.name })" x-text="$t('Restock')"></button>
                </li>
            </template>
        </ul>
    </div>

    {{-- Unknown codes of the session --}}
    <div x-show="diff.unknown.length" class="space-y-1" data-inventory-section="unknown">
        <h3 class="section-title flex items-center gap-2"><span x-text="$t('Unknown codes')"></span><span class="section-count" x-text="diff.unknown.length"></span></h3>
        <ul class="divide-y divide-stone-100">
            <template x-for="entry in diff.unknown" :key="entry.kind + entry.code">
                <li class="space-y-1 py-1.5 text-sm" data-inventory-row="unknown" :data-code="entry.code">
                    <p class="flex min-h-11 items-center gap-2 font-mono"><x-barcode-icon class="size-4 shrink-0" /><span class="min-w-0 break-all" x-text="entry.display"></span></p>
                    <div class="flex flex-wrap gap-2 pl-6">
                        <button type="button" class="chip" @click="inv.assign(entry)" x-text="$t('Assign product')"></button>
                        <button type="button" class="chip" @click="inv.ignore(entry)" x-text="$t('Ignore')"></button>
                    </div>
                </li>
            </template>
        </ul>
    </div>

    <p x-show="inv.error()" role="alert" class="text-sm text-red-700" x-text="inv.error()"></p>
</section>
