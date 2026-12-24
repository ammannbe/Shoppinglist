<?php

namespace App\Support;

/**
 * The web app manifest of the installable app (`/manifest.webmanifest`, `WebManifestController`). Its base is the
 * generated `public/site.webmanifest` (icons, colours, `id`, `start_url`, `scope`, `lang`, description; written by
 * `npm run favicon`), the names come from `APP_NAME` (`app.name`) and `APP_SHORT_NAME` (`app.short_name`, default
 * the name): a static file cannot read the environment. `id` stays "/", so installed apps stay the same app.
 */
class WebManifest
{
    public const BASE_FILE = 'site.webmanifest';

    /** @return array<string, mixed> */
    public static function data(): array
    {
        $path = public_path(self::BASE_FILE);
        $base = is_file($path) ? json_decode((string) file_get_contents($path), true) : null;

        return [
            ...(is_array($base) ? $base : []),
            'id' => is_array($base) && isset($base['id']) ? $base['id'] : '/',
            'name' => self::name(),
            'short_name' => self::shortName(),
        ];
    }

    public static function json(): string
    {
        return json_encode(self::data(), JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE)."\n";
    }

    /** Cache busting for the link in the head: changes with the names, icons or colours. */
    public static function version(): string
    {
        return substr(hash('sha256', self::json()), 0, 8);
    }

    public static function name(): string
    {
        return (string) config('app.name');
    }

    /** Home screen label (`short_name`, `apple-mobile-web-app-title`); keep it at about 12 characters. */
    public static function shortName(): string
    {
        $short = trim((string) config('app.short_name'));

        return $short !== '' ? $short : self::name();
    }
}
