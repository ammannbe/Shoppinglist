<?php

namespace Tests\Feature;

use Tests\TestCase;

/**
 * The cached app shell (resources/views/app.blade.php): floating tab bar, update notice and the Vorrat's quick
 * entry row. Behaviour is tested in tests/js (tab-bar, update-notice, navigation); this checks the markup.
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
        // Page and toasts keep room for it.
        $this->assertStringContainsString('pb-[calc(2rem+var(--tab-bar-space)+env(safe-area-inset-bottom))]', $html);
        $this->assertSame(4, substr_count($html, 'bottom-[calc(0.75rem+var(--tab-bar-space)+env(safe-area-inset-bottom))]'));
    }

    public function test_the_update_notice_can_be_postponed_and_does_not_block(): void
    {
        $html = $this->get('/')->getContent();

        $this->assertStringContainsString('x-show="$store.update.visible', $html);
        $this->assertStringContainsString('$store.update.later()', $html);
        $this->assertMatchesRegularExpression('/data-update-notice class="pointer-events-none fixed/', $html);
    }

    public function test_places_capture_photos_from_their_quick_entry_row_without_a_share_icon(): void
    {
        $html = $this->get('/')->getContent();

        $this->assertStringContainsString('@click="photoPicked($event, section.place)"', $html);
        $this->assertStringContainsString('@change="readPhotos($event, section.place)"', $html);
        $this->assertStringContainsString(':aria-label="$t(\'Capture from photo\')"', $html);
        $this->assertStringNotContainsString('$t(\'Share :name\'', $html);
        $this->assertStringNotContainsString('$t(\'Share (shared with :count)\'', $html);
    }
}
