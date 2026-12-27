<?php

namespace Tests\Feature;

use Tests\TestCase;

/**
 * The cached app shell (resources/views/app.blade.php): floating tab bar, update notice, the Vorrat's quick
 * entry row, the sections of «Alle Listen»/«Alle Orte», the manage pages and the name popup. Behaviour is tested in tests/js (tab-bar, update-notice, navigation); this checks the markup.
 */
class AppShellTest extends TestCase
{
    public function test_the_tabs_are_a_floating_bar_at_the_bottom(): void
    {
        $html = $this->get('/')->assertOk()->getContent();

        $this->assertStringContainsString('data-tab-bar class="tab-bar"', $html);
        $this->assertStringContainsString('x-show="showTabBar"', $html);
        // The tab bar is no longer part of the header.
        $header = substr($html, strpos($html, '<header'), strpos($html, '</header>') - strpos($html, '<header'));
        $this->assertStringNotContainsString('data-tab-bar', $header);
        // Page and toasts keep room for it (update notice, notice, undo toast and the Menüplan's move bar); the page and
        // the install hint also for the «+» of the quick add; the toasts also for the search bar of one list or place.
        $this->assertStringContainsString('pb-[calc(2rem+var(--tab-bar-space)+var(--fab-space,0px)+env(safe-area-inset-bottom))]', $html);
        $this->assertSame(1, substr_count($html, 'bottom-[calc(0.75rem+var(--tab-bar-space)+env(safe-area-inset-bottom))]'));
        $this->assertSame(3, substr_count($html, 'bottom-[calc(0.75rem+var(--tab-bar-space)+var(--item-search-space,0px)+env(safe-area-inset-bottom))]'));
        $this->assertSame(1, substr_count($html, 'bottom-[calc(0.75rem+var(--tab-bar-space)+var(--fab-space,0px)+env(safe-area-inset-bottom))]'));
    }

    public function test_items_are_added_with_the_quick_add_composer(): void
    {
        $html = html_entity_decode($this->get('/')->getContent(), ENT_QUOTES);

        // The «+» and the composer (a non-modal dialog on top of the keyboard) of the lists tab.
        $this->assertStringContainsString('x-data="quickAdd({ kind: \'lists\'', $html);
        $this->assertStringContainsString('data-quick-add-fab class="fab"', $html);
        $this->assertStringContainsString('x-ref="composer" class="composer"', $html);
        // The buttons do not take the focus from the field, so the keyboard stays open.
        $this->assertStringContainsString('data-quick-submit @pointerdown.prevent @mousedown.prevent', $html);
        $this->assertStringContainsString('enterkeyhint="send"', $html);
        $this->assertStringContainsString('<x-suggestions', file_get_contents(resource_path('views/components/quick-add.blade.php')));
        $this->assertStringContainsString('bottom-full mb-1', $html);
        // Every suggestion list spans the surrounding box (dialog, composer card, form), measured when it opens.
        $this->assertSame(substr_count($html, 'role="listbox" x-show="visible"'), substr_count($html, 'x-effect="visible && fit($el)" @resize.window="visible && fit($el)"'));
        $this->assertGreaterThanOrEqual(8, substr_count($html, 'x-effect="visible && fit($el)"'));
        // The shop picker of new items is in the composer, the former quick entry of a list is gone.
        $this->assertStringContainsString(':aria-label="$t(\'Shop for new items\')"', $html);
        $this->assertStringNotContainsString('x-model="newItemText"', $html);
        // The Vorrat has its own composer; the sections of «Alle Listen»/«Alle Orte» open it with their «+» instead of a quick entry each.
        $this->assertStringContainsString('x-data="quickAdd({ kind: \'pantry\'', $html);
        $this->assertSame(2, substr_count($html, 'data-section-add'));
        $this->assertStringContainsString("\$dispatch('quick-add', { kind: 'lists', listId: section.list.id })", $html);
        $this->assertStringContainsString("\$dispatch('quick-add', { kind: 'pantry', listId: section.list.id })", $html);
        $this->assertStringNotContainsString('sectionTexts', $html);
    }

    public function test_one_list_or_place_is_searched_from_a_magnifier_left_of_the_plus(): void
    {
        $html = html_entity_decode($this->get('/')->getContent(), ENT_QUOTES);

        // A magnifier next to the «+» of both composers, for «Alle …» and one list/place with items; both hide while it is open.
        $this->assertSame(2, substr_count($html, 'data-item-search-fab class="fab-search"'));
        $this->assertStringContainsString("search=\"route.view === 'list' ? Boolean(list) && itemsOf(list.id).length > 0 : shownLists.some((entry) => itemsOf(entry.id).length > 0)\"", file_get_contents(resource_path('views/app.blade.php')));
        $this->assertStringContainsString('search="allPlaces ? places.some((place) => itemsOf(place.id).length > 0) : Boolean(shownPlace) && itemsOf(shownPlace.id).length > 0"', file_get_contents(resource_path('views/partials/pantry.blade.php')));
        // Labels: «Alle …» or one list/place.
        $this->assertStringContainsString(":aria-label=\"(route.view === 'list' && list ? list.id : null) ? \$t('Search this list') : \$t('Search the lists')\"", $html);
        $this->assertStringContainsString(":aria-label=\"(shownPlace ? shownPlace.id : null) ? \$t('Search this place') : \$t('Search the pantry')\"", $html);
        $this->assertStringContainsString('x-show="fabVisible && !keyboardOpen && !itemSearchOpen" x-transition.opacity data-quick-add-fab', $html);
        // One bar in the app shell: a non-modal dialog docked like the composer, the shared search field, a ✕ that closes.
        $this->assertSame(1, substr_count($html, 'x-ref="itemSearch" class="composer" data-item-search'));
        $this->assertStringContainsString('@close="itemSearchClosed()" @keydown.escape.prevent="closeItemSearch()"', $html);
        $this->assertStringContainsString('x-model="itemQuery" class="field w-full" data-item-search-input', $html);
        $this->assertStringContainsString('data-item-search-close @pointerdown.prevent @mousedown.prevent @click="closeItemSearch()"', $html);
        // The list filters its open and done rows; «Alle Listen» and the Vorrat pass the search to their sections; toasts move above the bar.
        $this->assertStringContainsString('<template x-for="item in shownDoneItems" :key="item.id">', $html);
        $this->assertStringContainsString("search: () => (itemSearchActive() ? itemQuery : '')", $html);
        $this->assertStringContainsString("query: () => (itemSearchActive() ? itemQuery : '')", $html);
        // No fixed search field on top of «Alle Listen» / «Alle Orte» any more.
        $this->assertStringNotContainsString('searchClearShown(sectionSearch)', $html);
        $this->assertSame(3, substr_count($html, 'var(--tab-bar-space)+var(--item-search-space,0px)+env(safe-area-inset-bottom)'));
    }

    public function test_filter_and_sort_are_icons_with_a_dropdown_in_the_switcher_row(): void
    {
        $html = html_entity_decode($this->get('/')->getContent(), ENT_QUOTES);

        // A list: filter by shop and sort; a place: sort. Menu buttons with aria-expanded, a dot and a reset entry.
        $this->assertSame(1, substr_count($html, 'data-popover="filter"'));
        $this->assertSame(2, substr_count($html, 'data-popover="sort"'));
        $this->assertSame(3, substr_count($html, 'x-ref="trigger" class="icon-button relative text-stone-600" aria-haspopup="menu"'));
        $this->assertSame(3, substr_count($html, 'data-popover-dot'));
        $this->assertSame(3, substr_count($html, 'data-popover-reset'));
        $this->assertStringContainsString('active="', file_get_contents(resource_path('views/components/item-sort-popover.blade.php')));
        $this->assertStringContainsString(':aria-expanded="open.toString()"', $html);
        $this->assertStringContainsString('role="menuitemradio"', $html);
        $this->assertStringContainsString('role="menuitemcheckbox"', $html);
        // The former controls above the items are gone (the offers page and «Listen verwalten» keep their sort line).
        $this->assertStringNotContainsString('change="setItemSort($event.target.value)"', $html);
        $this->assertStringNotContainsString('@click="clearStoreFilter()" x-text="$t(\'All shops\')"', $html);
    }

    public function test_the_update_notice_can_be_postponed_and_does_not_block(): void
    {
        $html = $this->get('/')->getContent();

        $this->assertStringContainsString('x-show="$store.update.visible', $html);
        $this->assertStringContainsString('$store.update.later()', $html);
        $this->assertMatchesRegularExpression('/data-update-notice class="pointer-events-none fixed/', $html);
    }

    public function test_places_capture_photos_from_their_quick_add_composer_without_a_share_icon(): void
    {
        $html = $this->get('/')->getContent();

        // The camera is in the Vorrat's composer and reads into its place (formerly next to every place's quick entry).
        $this->assertStringContainsString('@click="photoPicked($event, target)"', $html);
        $this->assertStringContainsString('@change="readPhotos($event, target); close()"', $html);
        $this->assertStringNotContainsString('photoPicked($event, section.list)', $html);
        $this->assertStringContainsString(':aria-label="$t(\'Capture from photo\')"', $html);
        $this->assertStringNotContainsString('$t(\'Share :name\'', $html);
        $this->assertStringNotContainsString('$t(\'Share (shared with :count)\'', $html);
    }

    public function test_all_lists_and_all_places_show_items_in_the_same_sections(): void
    {
        // Props of Blade components arrive HTML-escaped (the browser decodes them for Alpine).
        $html = html_entity_decode($this->get('/')->getContent(), ENT_QUOTES);

        // «Alle Listen» and «Alle Orte» render the same component (two instances, one per tab).
        $this->assertSame(2, substr_count($html, 'x-for="section in sections"'));
        $this->assertStringContainsString('x-data="allLists({', $html);
        $this->assertStringContainsString('@click.prevent="chooseView(\'lists\', section.list.id)"', $html);
        $this->assertStringContainsString('@click.prevent="chooseView(\'pantry\', section.list.id)"', $html);
        $this->assertStringNotContainsString('model="sectionSearch"', $html);
        // No inline new list/place fields any more: the name popup.
        $this->assertStringNotContainsString('x-model="newListName"', $html);
        $this->assertStringNotContainsString('x-model="newPlaceName"', $html);
        $this->assertSame(1, substr_count($html, 'x-ref="nameDialog"'));
    }

    public function test_the_all_views_have_only_the_manage_entry_and_manage_pages_exist(): void
    {
        $html = html_entity_decode($this->get('/')->getContent(), ENT_QUOTES);

        $this->assertStringContainsString("route.view === 'lists' ? allMenu('lists') : list ? listActions(list) : []", $html);
        // The Vorrat's «…» adds «Inventur starten» (barcode phase 5) and «Inventur per Sprache» (voice input, only with
        // `/me` `voice`) after «Orte verwalten» and after a place's actions.
        $this->assertStringContainsString("allPlaces ? [...allMenu('pantry'), ...(places.length ? [...inventoryMenuActions(null), ...voiceActions(null)] : [])] : shownPlace ? [...listActions(shownPlace), ...inventoryMenuActions(shownPlace.id), ...voiceActions(shownPlace.id)] : []", $html);
        $this->assertStringContainsString('<x-inventory-result', file_get_contents(resource_path('views/components/scan-dialog.blade.php')));
        $this->assertStringContainsString('x-show="manageTab && $store.data.loaded"', $html);
        $this->assertStringContainsString('@row-move="moveRow(\'lists\', $event.detail, manageEntries)"', $html);
        $this->assertStringNotContainsString('verwalten …', $html);
    }

    public function test_hidden_views_and_collapsed_done_items_are_not_built_at_the_start(): void
    {
        $html = html_entity_decode($this->get('/')->getContent(), ENT_QUOTES);

        // Done (used up) items only exist while shown: sections of both «Alle …» views and the single list.
        $this->assertSame(2, substr_count($html, '<template x-if="sectionDoneVisible(section.list.id)">'));
        $this->assertStringContainsString('<template x-if="showDone || itemSearchActive()">', $html);
        $this->assertStringNotContainsString('x-show="sectionDoneVisible(section.list.id)" class="mt-1', $html);
        $this->assertStringNotContainsString('<ul x-show="showDone"', $html);
        // The Menüplan's «Verlauf (n)» too (the history keeps growing).
        $this->assertStringContainsString('<template x-if="historyShown">', $html);
        // Views that are not shown build no rows.
        $this->assertStringContainsString("shown: () => route.view === 'lists'", $html);
        $this->assertStringContainsString("shown: () => route.view === 'pantry'", $html);
        $this->assertStringContainsString('<template x-if="list && route.view === \'list\'">', $html);
        $this->assertStringContainsString('<template x-if="accountReady && plan && route.view === \'recipes\'">', $html);
    }

    public function test_the_meals_of_the_menu_plan_take_several_entries_that_move_by_tapping(): void
    {
        $html = html_entity_decode($this->get('/')->getContent(), ENT_QUOTES);

        // The «+» of a meal stays once the meal has an entry (several dishes per meal).
        $this->assertStringNotContainsString('x-show="!mealEntries(day, meal).length"', $html);
        $this->assertStringContainsString('@click="openAdd(day.date, meal)"', $html);
        // «Verschieben» turns the meals into targets, the bar cancels; ↑/↓ within a meal.
        $this->assertStringContainsString('@click="startMove(detailEntry)"', $html);
        $this->assertStringContainsString('@click="moveHere(day.date, meal)"', $html);
        $this->assertStringContainsString('data-move-bar', $html);
        $this->assertStringContainsString('@click="shift(detailEntry, -1)"', $html);
    }

    public function test_the_menu_plan_shows_the_week_first_and_swipes_between_weeks(): void
    {
        $html = html_entity_decode($this->get('/')->getContent(), ENT_QUOTES);

        // The week comes before «Vorgemerkt», under a week bar that sticks below the header.
        $this->assertLessThan(strpos($html, 'id="menu-bookmarked"'), strpos($html, '<section data-week'));
        $this->assertStringContainsString('class="sticky top-[calc(3rem+1px+env(safe-area-inset-top))]', $html);
        $this->assertStringContainsString('@click="goToToday()"', $html);
        // Swiping keeps vertical scrolling and pinch zoom with the browser; ‹ › name their arrow keys.
        $this->assertStringContainsString('x-init="bindSwipe($el)" class="touch-pan-y touch-pinch-zoom', $html);
        $this->assertStringContainsString('@click="changeWeek(-1)" aria-keyshortcuts="ArrowLeft"', $html);
        $this->assertStringContainsString('@click="changeWeek(1)" aria-keyshortcuts="ArrowRight"', $html);
        $this->assertStringContainsString(':style="slideStyle"', $html);
    }

    public function test_the_voice_preview_shows_the_match_the_sum_and_new_units(): void
    {
        $html = html_entity_decode($this->get('/')->getContent(), ENT_QUOTES);

        // Per row: the existing entry and why, what was said for a new one, the amounts added up with the way back,
        // a new unit with «Als neue Einheit anlegen» / the nearest known unit (never created silently).
        $this->assertStringContainsString('data-voice-match :data-reason="row.match ?? \'\'" x-text="matchLabel(row)"', $html);
        $this->assertStringContainsString('data-voice-said', $html);
        $this->assertStringContainsString('data-voice-parts', $html);
        $this->assertStringContainsString('@click="splitRow(row.key)" data-voice-split', $html);
        $this->assertStringContainsString('@click="createUnit(row)" data-voice-unit-create', $html);
        $this->assertStringContainsString('@click="chooseUnit(row, row.unitStatus.suggestion)" data-voice-unit-map', $html);
        $this->assertStringContainsString('addUnit: (name) => rememberUnit(name)', $html);
    }

    public function test_the_menu_plan_bookmarks_dishes_without_the_planner(): void
    {
        $html = html_entity_decode($this->get('/')->getContent(), ENT_QUOTES);

        // Quick entry of «Vorgemerkt», rows with actions and dragging like list rows, the planner only as a link.
        $this->assertStringContainsString('@submit.prevent="bookmarkText()"', $html);
        $this->assertStringContainsString('@row-menu="openMenu($el, entryActions(entry))"', $html);
        $this->assertStringContainsString('@row-move="moveSaved($event.detail)"', $html);
        $this->assertStringContainsString("\$t('Find in the planner')", $html);
    }

    public function test_ticking_off_offers_the_pantry_and_asks_for_a_place_only_when_needed(): void
    {
        $html = html_entity_decode($this->get('/')->getContent(), ENT_QUOTES);

        // The hint is the undo toast with a second action (checkoff-hint.js), above the tab bar, announced.
        $this->assertStringContainsString('role="status" aria-live="polite" data-undo-toast', $html);
        $this->assertStringContainsString('@click="$store.undo.runAction()" x-text="$store.undo.toast?.action?.label"', $html);
        // «In den Vorrat» without a usual, last used or only place: the place dialog of the photos asks.
        $this->assertSame(1, substr_count($html, 'x-ref="placeDialog"'));
        $this->assertStringContainsString('@close="placeClosed()" data-place-dialog', $html);
        $this->assertStringContainsString('<template x-if="pantrySaving || placeAsk">', $html);
        $this->assertStringContainsString("placeAsk ? \$t('Store in which place?') : \$t('Save into which place?')", $html);
        $this->assertStringContainsString('@click="placeChosen(place.id)"', $html);
        $this->assertStringContainsString('@submit.prevent="placeChosen(\'\')"', $html);
    }

    public function test_every_search_field_has_the_shared_clear_button(): void
    {
        $html = html_entity_decode($this->get('/')->getContent(), ENT_QUOTES);

        // <x-search-field>: products/units/shops, offers, the planner's «Gericht oder Rezept», the Menüplan's «Gericht
        // oder Text» (a text field; it also searches the recipe app, no own «Rezeptname» field any more) and the search
        // bar of the lists tab and the Vorrat (the magnifier left of the «+», also «Alle Listen» / «Alle Orte»).
        $this->assertSame(5, substr_count($html, '<span data-search-field class="search-field relative block'));
        $this->assertSame(5, substr_count($html, 'data-search-clear x-show="searchClearShown('));
        $this->assertSame(4, substr_count($html, '<input type="search"'));
        $this->assertSame(4, substr_count($html, 'type="search"'));
        foreach (['catalogSearch', 'search', 'query', 'adding.text', 'itemQuery'] as $model) {
            $this->assertStringContainsString('x-show="searchClearShown('.$model.')"', $html);
        }
        $this->assertStringNotContainsString('adding.query', $html);
        // «Rezept aus …»: searched with «Gericht oder Text» (debounced, online and connected only).
        $this->assertStringContainsString('x-effect="searchOwn(adding.text, $store.sync.online && Boolean(recipeApp?.connected))"', $html);
        $this->assertStringContainsString('@close="cancelOwnSearch(); adding = null"', $html);
        $this->assertStringContainsString('@click="addOwn(row.recipe)"', $html);
        // The ✕ never takes the focus (no keyboard opens, an open one stays), 44 px, «Suche leeren».
        $this->assertSame(5, substr_count($html, '@pointerdown.prevent @mousedown.prevent @click="clearSearch($event)'));
        $this->assertSame(5, substr_count($html, ':aria-label="$t(\'Clear search\')"'));
        // The planner's ✕ also forgets the name search; the products' ✕ sits left of the scan button.
        $this->assertStringContainsString('@click="clearSearch($event); clearQuery()"', $html);
        $this->assertStringContainsString("x-bind:style=\"{ '--search-end': route.view === 'products' ? '3rem' : null }\"", $html);
        // The Menüplan keeps its focus ref on the field (the component has no x-data of its own).
        $this->assertStringContainsString('x-model="adding.text" class="field w-full h-11" x-ref="addText"', $html);
        // No own clear buttons and no native cancel buttons any more (app.css hides them).
        $this->assertStringNotContainsString("\$t('Clear field')", $html);
        $this->assertStringNotContainsString('[&::-webkit-search-cancel-button]:hidden', $html);
        $this->assertStringContainsString("input[type='search']::-webkit-search-cancel-button", file_get_contents(resource_path('css/app.css')));
    }

    public function test_product_and_unit_fields_suggest_and_items_take_a_note(): void
    {
        $html = html_entity_decode($this->get('/')->getContent(), ENT_QUOTES);

        // Every product name and unit field has the shared suggestions: quick add, edit dialog, «Code zuweisen», the
        // scan product fields (Vorrat, Inventur, shopping scan), the Vorrat scan's unit and the voice preview's edit.
        foreach (['edit-suggestions', 'unit-suggestions', 'voice-edit-name-suggestions', 'voice-edit-unit-suggestions'] as $id) {
            $this->assertStringContainsString('aria-controls="'.$id.'"', $html);
        }
        $this->assertStringContainsString("suggestField({ source: 'unit', get: () => editing.unit ?? '', set: (value) => editing.unit = value, units: () => unitNames })", $html);
        $this->assertSame(2, substr_count($html, "suggestField({ source: 'product', get: () => editing.name, set: (value) => editing.name = value })"));
        // The Notiz: edit dialog, item rows and the voice preview (shown and edited).
        $this->assertStringContainsString('x-model="editing.note" rows="1"', $html);
        $this->assertStringContainsString('x-model="editing.note" maxlength="255" autocomplete="off" data-voice-edit-note', $html);
        $this->assertStringContainsString('data-voice-note x-text="row.note"', $html);
    }
}
