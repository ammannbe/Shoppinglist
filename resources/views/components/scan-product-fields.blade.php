@props(['state', 'changed', 'guessed', 'prefix', 'showName' => 'true', 'showCategory' => 'true'])

{{-- Name (product suggestions; picking an existing product assigns the code to it) and category (keyword guess
     «(geraten)») of the scan product dialogs: «Neues Produkt» of the Vorrat scan (partials/pantry.blade.php,
     pantry-scan-area.js) and «Produkt zuordnen» of the shopping scan (app.blade.php, shopping-scan-area.js). Props are
     JS expressions of the dialog's scope: `state` the dialog object ({ name, category, categoryTouched }), `changed`
     runs after the name changed, `guessed` whether the category is a guess, `prefix` the id of the suggestion list. --}}
<label x-show="{{ $showName }}" class="block">
    <span class="label" x-text="$t('Name')"></span>
    <span class="relative block" @click.outside="close()"
        x-data="suggestField({ source: 'product', get: () => {{ $state }}.name, set: (value) => { {{ $state }}.name = value; {{ $changed }} } })">
        <input x-model="{{ $state }}.name" data-scan-product-name class="field h-11 w-full" required maxlength="255" autocomplete="off" autocorrect="off" :placeholder="$t('Choose or type a product')"
            role="combobox" aria-autocomplete="list" aria-controls="{{ $prefix }}" :aria-expanded="visible"
            :aria-activedescendant="active >= 0 ? `{{ $prefix }}-${active}` : null"
            @input="input(); {{ $changed }}" @focus="input()" @blur="blur()" @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)"
            @keydown.enter="enter($event)" @keydown.escape="if (visible) { $event.preventDefault(); close() }">
        <x-suggestions :id="$prefix" />
    </span>
</label>
<label x-show="{{ $showCategory }}" class="block">
    <span class="label">
        <span x-text="$t('Category')"></span>
        <span x-show="{{ $guessed }}" class="font-normal text-stone-500" x-text="'(' + $t('guessed') + ')'"></span>
    </span>
    <select x-model="{{ $state }}.category" class="field h-11 w-full" data-scan-product-category @change="{{ $state }}.categoryTouched = true">
        <template x-for="key in categoryOrder" :key="key">
            <option :value="key" x-text="categoryLabel(key)" :selected="key === {{ $state }}.category"></option>
        </template>
    </select>
</label>
