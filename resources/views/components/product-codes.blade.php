@props(['name'])
{{--
    Codes (barcodes) of a product name (`name`: JS expression, the stored name), product-codes-area.js: own ones
    can be bound to a shop and removed, the household members' are read only («von …»), the public standard codes too
    («Standard · <brand>», phase 6, derived from Open Food Facts; assigning the code to another product overrides it). Adding by typing, pasting,
    a keyboard scanner (the field is marked `data-wedge`, scanner/wedge.js sends `code-scanned`) or the camera
    («Code scannen», scanner/scan-dialog.js, single shot). No <form>: the item edit dialog around it is one; Enter adds.
--}}
<div class="space-y-2" x-data="{ codeText: '', codeStore: '', codeError: '', codeFormat: null,
    async addCode() { this.codeError = await addProductCode({{ $name }}, this.codeText, this.codeStore, this.codeFormat); if (!this.codeError) { this.codeText = ''; this.codeFormat = null; } },
    scan() { scanCode((result) => { this.codeText = result.raw; this.codeFormat = result.format; this.addCode(); }, { title: $t('Scan code for “:name”', { name: {{ $name }} }) }); } }">
    <ul x-show="codesOf({{ $name }}).length" class="divide-y divide-stone-200 rounded-lg border border-stone-200 bg-white">
        <template x-for="row in codesOf({{ $name }})" :key="row.id">
            <li class="flex min-h-11 items-center gap-2 py-1 pl-3" data-code-row :data-code-standard="row.standard ? '' : null">
                <span class="min-w-0 flex-1">
                    <span class="block truncate font-mono text-sm tabular-nums" x-text="row.display"></span>
                    <span class="block truncate text-xs text-stone-500"
                        x-text="[row.format ?? (row.kind === 'other' ? $t('Other code') : null), row.standard ? $t('Standard') : null, row.standard ? row.brand : null, row.own || row.standard ? null : $t('from :email', { email: row.owner_email ?? '?' }), !row.own && row.store ? $t('Only at :shop', { shop: storeLabel(row.store) }) : null].filter(Boolean).join(' · ')"></span>
                </span>
                <template x-if="row.own">
                    <select class="field h-11 w-28 shrink-0 px-2 text-sm sm:w-36" :aria-label="$t('Where the code applies')" @change="setProductCodeStore(row.id, $event.target.value)">
                        <option value="" :selected="!row.store" x-text="$t('Everywhere')"></option>
                        <template x-for="option in codeStoreOptions()" :key="option.tag">
                            <option :value="option.tag" :selected="row.store === option.tag" x-text="option.label"></option>
                        </template>
                        <template x-if="row.store && !codeStoreOptions().some((option) => option.tag === row.store)">
                            <option :value="row.store" selected x-text="storeLabel(row.store)"></option>
                        </template>
                    </select>
                </template>
                <button x-show="row.own" type="button" class="icon-button shrink-0 text-stone-500" @click="removeProductCode(row.id)"
                    :aria-label="$t('Remove code :code', { code: row.display })" :title="$t('Remove code :code', { code: row.display })">✕</button>
            </li>
        </template>
    </ul>
    <p x-show="!codesOf({{ $name }}).length" class="text-sm text-stone-500" x-text="$t('No codes yet. Scan a code or type it.')"></p>
    <div class="flex gap-2">
        <input data-wedge x-model="codeText" class="field h-11 min-w-0 flex-1 font-mono" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"
            inputmode="numeric" maxlength="255" :placeholder="$t('EAN or code')" :aria-label="$t('New code')"
            @input="codeError = ''; codeFormat = null" @keydown.enter.prevent="addCode()" @code-scanned="codeText = $event.detail.raw; codeFormat = null; addCode()">
        <button type="button" class="button-secondary shrink-0" @click="addCode()" :disabled="!codeText.trim()" x-text="$t('Add')"></button>
        {{-- «Code scannen»: camera scanner (single shot), the code is added like a typed one --}}
        <button type="button" class="button-secondary w-11 shrink-0 px-0" data-scan-code @click="scan()" :aria-label="$t('Scan code')" :title="$t('Scan code')"><x-scan-icon /></button>
    </div>
    <label class="flex items-center gap-2 text-sm text-stone-600">
        <span class="shrink-0" x-text="$t('Applies')"></span>
        <select x-model="codeStore" class="field h-11 min-w-0 flex-1 text-sm">
            <option value="" x-text="$t('Everywhere')"></option>
            <template x-for="option in codeStoreOptions()" :key="option.tag">
                <option :value="option.tag" x-text="$t('Only at :shop', { shop: option.label })"></option>
            </template>
        </select>
    </label>
    <p x-show="codeIsInStore(codeText) && !codeStore" class="text-sm text-amber-800" x-text="$t('In-store code: it is only unique within one shop, choose the shop.')"></p>
    <p x-show="codeError" role="alert" class="text-sm text-red-700" x-text="codeError"></p>
</div>
