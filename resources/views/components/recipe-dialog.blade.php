{{--
    Recipe details as dialog (week planner suggestions, Menüplan tab; vertically centered like every `.dialog`): the Alpine component has
    `detail` (the recipe, null when closed) and `shortDate()` and opens `$refs.recipeDialog`. Back closes it
    (resources/js/layers.js). The slot holds the two footer buttons (`.dialog-footer`: secondary left, primary right,
    sharing the width), `extra` optional text actions and errors above them (Entfernen, Importieren …), `meta` optional
    lines below the title, `linked` optional content above the details (Menüplan tab: the items linked to the recipe).
--}}
<dialog x-ref="recipeDialog" class="dialog p-0" @close="detail = null" aria-labelledby="recipe-dialog-title">
    <template x-if="detail">
        <div>
            <div class="sticky top-0 z-10 flex items-start gap-2 border-b border-stone-200 bg-white px-5 py-3">
                <div class="min-w-0 flex-1 space-y-1">
                    <h2 id="recipe-dialog-title" class="text-lg font-semibold leading-snug" x-text="detail.name"></h2>
                    <div class="flex flex-wrap items-center gap-2 text-xs">
                        <span class="rounded-full px-2 py-0.5"
                            :class="$recipeSource(detail.source).badge"
                            x-text="$recipeSource(detail.source).label"></span>
                        <span x-show="detail.servings" class="text-stone-500" x-text="servingsText(detail)"></span>
                        <span x-show="detail.category" class="text-stone-500" x-text="detail.category"></span>
                    </div>
                    {{ $meta ?? '' }}
                </div>
                <button type="button" class="icon-button -mr-2 shrink-0 text-stone-500" @click="$refs.recipeDialog.close()" :aria-label="$t('Close')" :title="$t('Close')">✕</button>
            </div>

            <div class="space-y-4 px-5 py-4 text-sm">
                {{ $linked ?? '' }}
                {{-- Own recipes: the recipe's base (checked, editable); the wanted servings come from the persons --}}
                <x-servings-check recipe="detail" />
                <p x-show="detail.reason" class="text-stone-600" x-text="detail.reason"></p>
                <div x-show="detail.uses_offers?.length || detail.uses_pantry?.length || detail.uses_season?.length" class="space-y-1 text-xs">
                    {{-- Saved recipes: the offers of the day it was planned --}}
                    <p x-show="detail.uses_offers?.length" class="text-orange-800"
                        x-text="(detail.planned_at ? $t('Offers of :date', { date: shortDate(detail.planned_at) }) : $t('Offers')) + ': ' + (detail.uses_offers ?? []).join(', ')"></p>
                    <p x-show="detail.uses_pantry?.length" class="text-emerald-800" x-text="$t('At home') + ': ' + (detail.uses_pantry ?? []).join(', ')"></p>
                    <p x-show="detail.uses_season?.length" class="text-lime-800" x-text="$t('In season') + ': ' + (detail.uses_season ?? []).join(', ')"></p>
                </div>

                {{-- Typed dish without ingredients or preparation (not created yet, or creating failed): the AI creates them once (`needsDetails`, `createDetails`) --}}
                <template x-if="needsDetails(detail)">
                    <section class="space-y-2 rounded-lg border border-stone-200 bg-stone-50 p-3">
                        <p class="flex items-center gap-2 text-stone-600">
                            <x-spinner x-show="busyKey === `details:${detail.id}`" />
                            <span x-text="busyKey === `details:${detail.id}` ? busy : $t('Ingredients and preparation of this dish are not created yet.')"></span>
                        </p>
                        <button type="button" x-show="busyKey !== `details:${detail.id}`" class="button-secondary inline-flex items-center gap-2" :disabled="busy" @click="createDetails(detail)"
                            x-text="error && errorKey === `details:${detail.id}` ? $t('Try again') : $t('Create ingredients and preparation')"></button>
                        <x-planner-wait expression="`details:${detail.id}`" />
                        <p x-show="error && errorKey === `details:${detail.id}`" class="rounded-lg bg-red-50 px-3 py-2 text-red-800" role="alert" x-text="error"></p>
                    </section>
                </template>
                <template x-if="detail.ingredients?.length">
                    <section>
                        <h3 class="mb-1 font-semibold" x-text="$t('Ingredients')"></h3>
                        <ul class="list-disc space-y-0.5 pl-5">
                            <template x-for="(ingredient, index) in detail.ingredients" :key="index">
                                <li x-text="[ingredient.amount, ingredient.unit, ingredient.name].filter((part) => part !== null && part !== undefined && part !== '').join(' ')"></li>
                            </template>
                        </ul>
                    </section>
                </template>
                <template x-if="detail.instructions">
                    <section>
                        <h3 class="mb-1 font-semibold" x-text="$t('Preparation')"></h3>
                        <p class="whitespace-pre-line" x-text="detail.instructions"></p>
                    </section>
                </template>

                {{-- Own recipes: ingredients and preparation are in the recipe app --}}
                <a x-show="detail.url" :href="detail.url" target="_blank" rel="noopener" class="button-secondary inline-flex items-center gap-2"
                    x-text="$t('Open in :name', { name: $store.sync.user?.recipes?.name ?? $t('Recipe app') }) + ' ↗'"></a>
            </div>

            <div class="sticky bottom-0 space-y-2 border-t border-stone-200 bg-white px-5 py-3 text-sm">
                @isset($extra)
                    <div {{ $extra->attributes->merge(['class' => 'flex flex-wrap items-center gap-x-4']) }}>{{ $extra }}</div>
                @endisset
                <div class="dialog-footer">{{ $slot }}</div>
            </div>
        </div>
    </template>
</dialog>
