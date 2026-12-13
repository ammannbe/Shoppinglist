{{--
    Offers pool (#/offers, «Alle Aktionen», resources/js/offers.js + pure helpers offers-list.js): own offers and the ones
    other users shared, read by the AI or entered by hand. The week planner takes them. Needs a connection («Aktion
    hinzufügen» and «Aktionen einlesen» are greyed out offline with the tooltip). Sorted by discount (default, like the
    planner's ranking), name (natural order) or end date; every shop group shows its first 5 offers until «Alle n zeigen»
    (all with a search or filter). Row actions («Auf Liste», «Bearbeiten», «Ausschliessen») are in the «…» of the row.
--}}
<section x-show="route.view === 'offers'" class="space-y-4" x-data="offersPool({ storeLabel: (tag) => storeLabel(tag) })">
    <p class="sr-only" role="status" x-text="busy ?? ''"></p>

    <div class="flex items-center gap-2">
        <p class="min-w-0 flex-1 text-sm text-stone-500" x-text="loaded ? intro : ''"></p>
        <button type="button" class="icon-button" :disabled="busy" @click="load()" :aria-label="$t('Reload')" :title="$t('Reload')">
            <x-spinner x-show="busyKey === 'load'" />
            <svg x-show="busyKey !== 'load'" viewBox="0 0 24 24" class="size-5"><path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
    </div>
    <x-planner-error key="load" />

    {{-- Both need a connection: offline greyed out (aria-disabled, still clickable), a tap shows the tooltip --}}
    <div class="grid grid-cols-2 gap-2">
        <span class="relative flex" data-offline-anchor>
            <x-offline-tip key="add" align="start" />
            <button type="button" class="button w-full" :class="!$store.sync.online && 'opacity-50'" :aria-disabled="$store.sync.online ? null : 'true'"
                @click="startForm()" x-text="$t('Add offer')"></button>
        </span>
        <span class="relative flex" data-offline-anchor>
            <x-offline-tip key="read" align="end" />
            <button type="button" class="button-secondary w-full" :class="!$store.sync.online && !reading && 'opacity-50'" :aria-disabled="($store.sync.online || reading) ? null : 'true'"
                :aria-expanded="reading" @click="toggleReading()" x-text="$t('Read offers')"></button>
        </span>
    </div>
    <div x-show="reading" x-cloak class="rounded-xl border border-stone-200 bg-white p-4">
        <x-offer-reader />
    </div>

    <template x-if="loaded && offers.length">
        <div class="space-y-3">
            <input x-model="search" type="search" class="field w-full" autocomplete="off" :placeholder="$t('Search offers')" :aria-label="$t('Search offers')">
            <div x-show="stores.length > 1" class="flex flex-wrap gap-2" role="group" :aria-label="$t('Filter by shop')">
                <button type="button" class="pill" :aria-pressed="!storeFilter.length"
                    :class="storeFilter.length ? 'border-stone-300 bg-white' : 'border-emerald-700 bg-emerald-700 text-white'"
                    @click="storeFilter = []" x-text="$t('All shops')"></button>
                <template x-for="store in stores" :key="store">
                    <button type="button" class="pill max-w-40" :aria-pressed="storeFilter.includes(store)"
                        :class="storeFilter.includes(store) ? 'border-orange-600 bg-orange-600 text-white' : 'border-stone-300 bg-white'"
                        @click="toggleStore(store)"><span class="truncate" x-text="storeLabel(store)"></span></button>
                </template>
            </div>
            {{-- Filter chips with counts of the matching offers, only when there are some (or pressed) --}}
            <div x-show="chips.excluded || chips.own || onlyExcluded || onlyOwn" class="flex flex-wrap gap-2" role="group" :aria-label="$t('Filter')">
                <button type="button" x-show="chips.excluded || onlyExcluded" class="chip" :aria-pressed="onlyExcluded ? 'true' : 'false'" @click="onlyExcluded = !onlyExcluded">
                    <span x-text="$t('Excluded')"></span>
                    <span class="section-count" x-text="chips.excluded"></span>
                </button>
                <button type="button" x-show="chips.own || onlyOwn" class="chip" :aria-pressed="onlyOwn ? 'true' : 'false'" @click="onlyOwn = !onlyOwn">
                    <span x-text="$t('Only own')"></span>
                    <span class="section-count" x-text="chips.own"></span>
                </button>
            </div>
            <x-sort-select x-show="shown.length > 1" value="offerSort" change="offerSort = $event.target.value" sorts="offerSorts" label="offerSortLabel" />
        </div>
    </template>

    <p x-show="regionHint.length" x-cloak class="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">
        <span x-text="$t('Offers of all regions are shown for :shops.', { shops: regionHint.join(', ') })"></span>
        <span x-text="$t('The week planner only uses the national ones until you choose your region.')"></span>
        <a href="#/offer-settings" class="touch-target underline" x-text="$t('Choose your region')"></a>
    </p>

    <p x-show="loaded && !shown.length" class="py-6 text-center text-stone-500" x-text="offers.length ? $t('No offers found.') : $t('No offers yet.')"></p>

    {{-- Per shop (open, collapsible), the first offers until «Alle n zeigen»; own offers of a shop can be deleted at once --}}
    <template x-for="group in groups" :key="group.store">
        <details open class="group/shop overflow-hidden rounded-xl border border-stone-200 bg-white" :data-shop="group.store">
            <summary class="flex cursor-pointer list-none items-center gap-3 px-4 py-3">
                <span class="min-w-0 flex-1">
                    <span class="block truncate font-medium" :class="shopOff(group.store) && 'text-stone-500'" x-text="storeLabel(group.store)"></span>
                    <span class="block truncate text-xs text-stone-500" x-text="$t(group.total === 1 ? ':count offer' : ':count offers', { count: group.total })"></span>
                    {{-- Shop switched off in the settings: the planner leaves its offers out --}}
                    <span x-show="shopOff(group.store)" class="mt-1 inline-block rounded-full bg-stone-100 px-2 py-0.5 text-xs text-stone-600" x-text="$t('Switched off for the planner')"></span>
                </span>
                <button type="button" x-show="group.all.some((offer) => offer.own)" class="touch-target inline-flex shrink-0 items-center gap-1.5 text-sm text-stone-500 underline"
                    :disabled="busy" @click.prevent.stop="removeStore(group)">
                    <x-spinner x-show="busyKey === `store:${group.store}`" />
                    <span x-text="$t('Delete own')"></span>
                </button>
                <span class="text-stone-400 transition-transform group-open/shop:rotate-90" aria-hidden="true">›</span>
            </summary>
            <ul class="divide-y divide-stone-100 border-t border-stone-200">
                <template x-for="offer in group.offers" :key="offer.id">
                    <li class="flex items-center gap-2 py-2 pr-2 pl-4" :data-offer-state="stateOf(offer)">
                        <div class="min-w-0 flex-1">
                            <span class="block truncate" :class="stateOf(offer) === 'excluded' ? 'text-stone-400 line-through' : stateOf(offer) !== 'active' && 'text-stone-500'" x-text="offer.name"></span>
                            <span class="block truncate text-xs text-stone-500" x-text="details(offer)"></span>
                            {{-- Used by the week planner or not (App\Offers\OfferSelection); exclusions are a preference (row menu) --}}
                            <span x-show="stateOf(offer) === 'excluded' || stateOf(offer) === 'other-region' || (offer.own && !offer.shared)" class="mt-0.5 flex flex-wrap items-center gap-1 text-xs">
                                <span x-show="stateOf(offer) === 'excluded'" class="rounded-full bg-amber-100 px-2 py-0.5 text-amber-900" x-text="$t('Excluded')"></span>
                                <span x-show="stateOf(offer) === 'other-region'" class="rounded-full bg-stone-100 px-2 py-0.5 text-stone-600" x-text="$t('Not used by the planner')"></span>
                                <span x-show="offer.own && !offer.shared" class="rounded-full bg-stone-100 px-2 py-0.5 text-stone-600" x-text="$t('Private')"></span>
                            </span>
                        </div>
                        {{-- Discount badge («−30 %» or the text, e.g. «2 für 1») --}}
                        <span x-show="badgeOf(offer)" class="max-w-24 shrink-0 truncate rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums"
                            :class="stateOf(offer) === 'active' ? 'bg-orange-100 text-orange-800' : 'bg-stone-100 text-stone-500'" x-text="badgeOf(offer)?.text"></span>
                        <button type="button" class="icon-button text-stone-500" @click="openMenu($el, offerActions(offer, (each) => openOfferToList(each)))"
                            :aria-label="$t('Actions for :name', { name: offer.name })" :title="$t('More')">
                            <svg viewBox="0 0 24 24" class="size-5" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>
                        </button>
                    </li>
                </template>
            </ul>
            <button type="button" x-show="group.more" class="block min-h-11 w-full border-t border-stone-200 px-4 text-left text-sm font-medium text-emerald-800 hover:bg-stone-50"
                @click="expand(group.store)" x-text="$t('Show all :count', { count: group.total })"></button>
        </details>
    </template>
    <p x-show="error && errorKey?.startsWith('store:')" class="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800" role="alert" x-text="error"></p>

    {{-- Add or edit an own offer --}}
    <dialog x-ref="offerDialog" class="dialog" @close="form = null">
        <template x-if="form">
            <form @submit.prevent="saveForm()" class="space-y-3">
                <x-dialog-header close="$refs.offerDialog.close()" x-text="form.id ? $t('Edit offer') : $t('Add offer')" />
                <label class="block">
                    <span class="label" x-text="$t('Product')"></span>
                    <input x-model="form.name" class="field w-full" maxlength="255" required>
                </label>
                <div class="flex gap-3">
                    <label class="block min-w-0 w-1/2">
                        <span class="label" x-text="$t('Shop')"></span>
                        <input x-model="form.store" class="field w-full" maxlength="255" list="offer-stores">
                        <datalist id="offer-stores">
                            <template x-for="store in choosableStores" :key="store.id">
                                <option :value="storeTag(store)" x-text="store.name"></option>
                            </template>
                        </datalist>
                    </label>
                    <label class="block min-w-0 w-1/2">
                        <span class="label" x-text="$t('Brand')"></span>
                        <input x-model="form.brand" class="field w-full" maxlength="255">
                    </label>
                </div>
                {{-- Shops with regional offers: new offers default to the user's region --}}
                <template x-if="regionsOf(form.store).length">
                    <label class="block" x-init="if (!form.id && !form.region) form.region = chosenRegion(form.store) ?? ''">
                        <span class="label" x-text="$t('Region')"></span>
                        <select x-model="form.region" class="field w-full">
                            <option value="" x-text="$t('All regions')"></option>
                            <template x-for="[key, name] in regionsOf(form.store)" :key="key">
                                <option :value="key" x-text="name" :selected="form.region === key"></option>
                            </template>
                        </select>
                    </label>
                </template>
                <div class="flex gap-3">
                    <label class="block min-w-0 w-1/3">
                        <span class="label" x-text="$t('Discount')"></span>
                        <input x-model="form.discount" class="field w-full" maxlength="100" placeholder="−30 %">
                    </label>
                    <label class="block min-w-0 w-1/3">
                        <span class="label" x-text="$t('Price')"></span>
                        <input x-model="form.price" class="field w-full" inputmode="decimal">
                    </label>
                    <label class="block min-w-0 w-1/3">
                        <span class="label" x-text="$t('Instead of')"></span>
                        <input x-model="form.regular_price" class="field w-full" inputmode="decimal">
                    </label>
                </div>
                <div class="flex gap-3">
                    <label class="block min-w-0 w-1/2">
                        <span class="label" x-text="$t('Valid from')"></span>
                        <input x-model="form.valid_from" type="date" class="field w-full">
                    </label>
                    <label class="block min-w-0 w-1/2">
                        <span class="label" x-text="$t('Valid until')"></span>
                        <input x-model="form.valid_until" type="date" class="field w-full" :min="form.valid_from || null">
                    </label>
                </div>
                <label class="flex items-center gap-2 text-sm">
                    <input type="checkbox" class="size-4 accent-emerald-700" x-model="form.shared">
                    <span x-text="$t('Share with all users')"></span>
                </label>
                <x-planner-error key="form" />
                {{-- «Löschen» (own offers) as text action above the footer --}}
                <button type="button" x-show="form.id" class="inline-flex min-h-11 items-center gap-2 text-sm text-red-700 underline" :disabled="busy" @click="remove(form)">
                    <x-spinner x-show="busyKey === `delete:${form.id}`" />
                    <span x-text="$t('Delete')"></span>
                </button>
                <div class="dialog-footer pt-1">
                    <button type="button" class="button-secondary" @click="$refs.offerDialog.close()" x-text="$t('Cancel')"></button>
                    <button class="button inline-flex items-center gap-2" :disabled="busy">
                        <x-spinner x-show="busyKey === 'form'" />
                        <span x-text="label('form', $t('Save'))"></span>
                    </button>
                </div>
                <p x-show="error && errorKey.startsWith('delete:')" class="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800" role="alert" x-text="error"></p>
            </form>
        </template>
    </dialog>
</section>
