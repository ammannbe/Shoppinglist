<?php

namespace App\Auth;

/**
 * Profile picture of a linked account: the `picture` claim of the OIDC login (Pocket ID sends the picture the
 * AccountManager distributed as a public URL on the issuer, e.g. `<issuer>/api/users/<sub>/profile-picture.png`).
 *
 * Only an https URL on the issuer's host is kept; anything else counts as no picture. The app stores the URL
 * only: the browser loads the image (no server-side fetching, not cached by the service worker).
 * Same class as in Chorelist.
 */
class OidcAvatar
{
    public const MAX_LENGTH = 2048;

    /**
     * @param  array<string, mixed>  $claims
     */
    public static function fromClaims(array $claims): ?string
    {
        return self::accept($claims['picture'] ?? null);
    }

    public static function accept(mixed $url): ?string
    {
        if (! is_string($url) || $url === '' || strlen($url) > self::MAX_LENGTH) {
            return null;
        }

        $issuer = self::issuer();

        if ($issuer === null || filter_var($url, FILTER_VALIDATE_URL) === false) {
            return null;
        }

        $parts = parse_url($url);

        if (! is_array($parts)
            || strtolower($parts['scheme'] ?? '') !== 'https'
            || isset($parts['user']) || isset($parts['pass'])
            || strtolower($parts['host'] ?? '') !== $issuer['host']
            || ($parts['port'] ?? 443) !== $issuer['port']) {
            return null;
        }

        return $url;
    }

    /**
     * @return array{host: string, port: int}|null
     */
    private static function issuer(): ?array
    {
        $parts = parse_url((string) config('services.oidc.base_url'));

        if (! is_array($parts) || strtolower($parts['scheme'] ?? '') !== 'https' || ($parts['host'] ?? '') === '') {
            return null;
        }

        return ['host' => strtolower($parts['host']), 'port' => $parts['port'] ?? 443];
    }
}
