<?php

namespace Tests\Feature;

use App\Support\WebManifest;
use Tests\TestCase;

/**
 * The installable app takes its name from APP_NAME: the manifest is served by `/manifest.webmanifest` (the generated
 * public/site.webmanifest is its base), the head of the app shell and the guest pages name it too.
 */
class WebManifestTest extends TestCase
{
    public function test_the_manifest_uses_the_app_name_and_keeps_the_generated_fields(): void
    {
        config(['app.name' => 'Einkauf', 'app.short_name' => null]);

        $response = $this->get('/manifest.webmanifest')->assertOk();
        $this->assertStringStartsWith('application/manifest+json', $response->headers->get('Content-Type'));
        $manifest = json_decode($response->getContent(), true);
        $base = json_decode(file_get_contents(public_path('site.webmanifest')), true);

        $this->assertSame(['Einkauf', 'Einkauf'], [$manifest['name'], $manifest['short_name']]);
        $this->assertStringNotContainsString('Shoppinglist', $response->getContent());
        // Installed apps stay the same app: same id, start URL, scope; icons and colours from the generated file.
        $this->assertSame('/', $manifest['id']);
        foreach (['id', 'start_url', 'scope', 'display', 'lang', 'description', 'theme_color', 'background_color', 'icons'] as $field) {
            $this->assertSame($base[$field], $manifest[$field], $field);
        }
    }

    public function test_an_optional_short_name_labels_the_home_screen_icon(): void
    {
        config(['app.name' => 'Ammanns Einkaufsliste', 'app.short_name' => 'Einkauf']);

        $manifest = $this->get('/manifest.webmanifest')->json();
        $this->assertSame(['Ammanns Einkaufsliste', 'Einkauf'], [$manifest['name'], $manifest['short_name']]);
        $this->assertStringContainsString('<meta name="apple-mobile-web-app-title" content="Einkauf" />', $this->get('/')->getContent());
    }

    public function test_the_manifest_is_cached_with_an_etag_and_without_a_session(): void
    {
        config(['app.name' => 'Einkauf']);

        $response = $this->get('/manifest.webmanifest')->assertOk();
        $etag = $response->headers->get('ETag');
        $this->assertNotEmpty($etag);
        $this->assertStringContainsString('public', $response->headers->get('Cache-Control'));
        $this->assertStringContainsString('max-age=3600', $response->headers->get('Cache-Control'));
        // No session cookie (web middleware left out), so it can be cached.
        $this->assertSame([], $response->headers->getCookies());

        $this->get('/manifest.webmanifest', ['If-None-Match' => $etag])->assertStatus(304);
        // A new name is a new ETag.
        config(['app.name' => 'Wocheneinkauf']);
        $this->get('/manifest.webmanifest', ['If-None-Match' => $etag])->assertOk()->assertJsonPath('name', 'Wocheneinkauf');
    }

    public function test_the_app_shell_and_the_guest_pages_name_the_app_with_app_name(): void
    {
        config(['app.name' => 'Einkauf', 'app.short_name' => null]);

        foreach (['/', '/login'] as $page) {
            $html = $this->get($page)->assertOk()->getContent();
            $this->assertStringContainsString('<meta name="apple-mobile-web-app-title" content="Einkauf" />', $html, $page);
            $this->assertStringContainsString('<link rel="manifest" href="/manifest.webmanifest?v='.WebManifest::version().'" />', $html, $page);
            $this->assertSame(1, substr_count($html, 'rel="manifest"'), $page);
            $this->assertStringContainsString('<meta property="og:site_name" content="Einkauf">', $html, $page);
            $this->assertStringNotContainsString('Shoppinglist', $html, $page);
        }
        $shell = $this->get('/')->getContent();
        $this->assertStringContainsString('<title>Einkauf</title>', $shell);
        // The client texts (:app, e.g. «Einkauf als App installieren») read this tag (resources/js/i18n.js).
        $this->assertStringContainsString('<meta name="application-name" content="Einkauf">', $shell);
    }

    public function test_the_manifest_link_changes_with_the_name(): void
    {
        config(['app.name' => 'Einkauf']);
        $first = WebManifest::version();
        config(['app.name' => 'Wocheneinkauf']);

        $this->assertNotSame($first, WebManifest::version());
    }
}
