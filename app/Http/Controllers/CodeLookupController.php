<?php

namespace App\Http\Controllers;

use App\Models\CodeLookup;
use App\Support\Gtin;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\RateLimiter;

/**
 * Open Food Facts lookup of an unknown barcode (docs/barcode-scanning-plan.md 3.10, phase 6): a name suggestion for
 * the «Neues Produkt» dialogs. Opt-in per user on the device (`preferences.code_lookup`; not enforced here, the
 * route is throttled per user). Only the GTIN leaves the server (our IP and the custom User-Agent OFF requires; no
 * user data). Answers are cached in code_lookups (found 30 days, not found 7 days, OFF unavailable 5 minutes); a
 * cached answer never calls OFF. All users share the server's IP: at most services.openfoodfacts.per_minute
 * requests per minute for the whole server (OFF allows 15 product reads per minute and IP), no retries, and at most
 * services.openfoodfacts.per_user_per_minute of them per user (one script must not use up everybody's budget; the
 * route's own throttle only guards the cheap cached answers). Both budgets are claimed by an atomic increment
 * (`RateLimiter::hit` returns the new count; check-then-hit would let parallel requests pass). Budget used up or
 * OFF unavailable: an expired «found» answer is served as it is, flagged `stale`, otherwise «unavailable».
 */
class CodeLookupController extends Controller
{
    /** Product fields asked from OFF (and kept in the cache). */
    public const FIELDS = ['product_name', 'product_name_de', 'product_name_fr', 'product_name_it', 'generic_name_de', 'brands', 'quantity', 'categories_tags'];

    public const LIMITER = 'openfoodfacts-lookup';

    /** Per-user limiter key prefix (lookups that reach OFF only). */
    public const USER_LIMITER = 'openfoodfacts-lookup-user:';

    public function show(Request $request, string $gtin): JsonResponse
    {
        $normalized = Gtin::normalize($gtin);
        if ($normalized === null || $normalized['kind'] !== 'gtin' || Gtin::isInStoreCode($normalized)) {
            // In-store and other codes mean nothing outside the shop: never looked up.
            return response()->json(['message' => __('This code cannot be looked up.')], 422);
        }

        // An 8-digit code valid as EAN-8 and as UPC-E (sent as typed): the EAN-8 reading, then the UPC-A one when
        // OFF does not know the first (each counts against the budgets).
        foreach (Gtin::readings($normalized) as $code) {
            $cached = CodeLookup::where('gtin', $code)->first();
            $lookup = $cached !== null && $cached->expires_at->isFuture() ? $cached : $this->fetch($code, (string) $request->user()?->getKey(), $cached);
            if ($lookup?->status !== CodeLookup::NOT_FOUND) {
                break;
            }
        }
        $locale = (string) ($request->user()?->locale ?? app()->getLocale());

        return response()->json(self::answer($code, $lookup, $locale));
    }

    /**
     * Asks OFF and caches the answer. A budget used up (the user's or the server's): the expired «found» answer if
     * there is one (stale), otherwise null (not cached, asked next time).
     */
    private function fetch(string $code, string $user, ?CodeLookup $expired): ?CodeLookup
    {
        $config = config('services.openfoodfacts');
        $fallback = $expired?->status === CodeLookup::FOUND ? $expired : null;
        if (! self::claim(self::USER_LIMITER.$user, (int) $config['per_user_per_minute'])
            || ! self::claim(self::LIMITER, (int) $config['per_minute'])) {
            return $fallback;
        }

        try {
            $response = Http::withUserAgent(self::userAgent())
                ->acceptJson()
                ->connectTimeout((int) $config['timeout'])
                ->timeout((int) $config['timeout'])
                ->get($config['url'].'/api/v2/product/'.Gtin::display($code), ['fields' => implode(',', self::FIELDS)]);
        } catch (ConnectionException) {
            return CodeLookup::unavailable($code);
        }

        $product = $response->json('product');
        if ($response->successful() && (int) $response->json('status') === 1 && is_array($product)) {
            return CodeLookup::remember($code, CodeLookup::FOUND, array_intersect_key($product, array_flip(self::FIELDS)));
        }
        if ($response->status() === 404 || ($response->successful() && (int) $response->json('status') === 0)) {
            return CodeLookup::remember($code, CodeLookup::NOT_FOUND);
        }

        // 429, 5xx, anything unexpected: a short negative cache (an expired «found» answer stays), no retry loop.
        return CodeLookup::unavailable($code);
    }

    /** One more request of the budget `key` (per minute); false when it is used up. Atomic: the increment decides. */
    private static function claim(string $key, int $perMinute): bool
    {
        return RateLimiter::hit($key, 60) <= $perMinute;
    }

    /** The custom User-Agent OFF asks every app for: `AppName/Version (ContactEmail)`. */
    public static function userAgent(): string
    {
        return 'Shoppinglist/1.0 ('.config('services.openfoodfacts.contact').')';
    }

    /**
     * Answer for the device: `status` found | not_found | unavailable; found: `suggestion` {name (to take over, with
     * the quantity), label (name + brand, for display), product_name, brand, quantity}, `stale` (the answer is older
     * than its 30 days: OFF was not asked again, budget used up or unavailable) and the attribution.
     *
     * @return array<string, mixed>
     */
    public static function answer(string $code, ?CodeLookup $lookup, string $locale): array
    {
        $base = ['code' => $code, 'source' => 'Open Food Facts', 'license' => 'ODbL'];
        if ($lookup === null) {
            return [...$base, 'status' => CodeLookup::UNAVAILABLE];
        }
        $suggestion = $lookup->status === CodeLookup::FOUND ? self::suggestion($lookup->data ?? [], $locale) : null;
        if ($lookup->status === CodeLookup::FOUND && $suggestion === null) {
            // A product without any usable name helps nobody.
            return [...$base, 'status' => CodeLookup::NOT_FOUND];
        }

        return [
            ...$base,
            'status' => $lookup->status,
            ...($suggestion ? ['suggestion' => $suggestion, 'url' => 'https://world.openfoodfacts.org/product/'.Gtin::display($code), 'stale' => $lookup->isStale()] : []),
        ];
    }

    /**
     * Name by the user's language (German: product_name_de, generic_name_de, then the others), the quantity
     * appended unless the name has it, the first brand separately.
     *
     * @param  array<string, mixed>  $data
     * @return array{name: string, label: string, product_name: string, brand: string|null, quantity: string|null}|null
     */
    public static function suggestion(array $data, string $locale): ?array
    {
        $language = strtolower(substr($locale, 0, 2));
        $order = match ($language) {
            'de' => ['product_name_de', 'generic_name_de', 'product_name', 'product_name_fr', 'product_name_it'],
            'fr' => ['product_name_fr', 'product_name', 'product_name_de', 'generic_name_de', 'product_name_it'],
            'it' => ['product_name_it', 'product_name', 'product_name_de', 'generic_name_de', 'product_name_fr'],
            default => ['product_name', 'product_name_de', 'generic_name_de', 'product_name_fr', 'product_name_it'],
        };
        $name = collect($order)->map(fn (string $field) => self::clean($data[$field] ?? null))->first(fn (?string $value) => $value !== null);
        if ($name === null) {
            return null;
        }
        $quantity = self::clean($data['quantity'] ?? null);
        $brand = self::clean(explode(',', (string) ($data['brands'] ?? ''))[0]);
        $squash = fn (string $text) => preg_replace('/\s+/u', '', mb_strtolower($text));
        $full = $quantity !== null && ! str_contains($squash($name), $squash($quantity)) ? $name.' '.$quantity : $name;
        $full = mb_substr($full, 0, 255);
        $label = $brand !== null && ! str_contains(mb_strtolower($full), mb_strtolower($brand)) ? $full.' ('.$brand.')' : $full;

        return ['name' => $full, 'label' => mb_substr($label, 0, 300), 'product_name' => $name, 'brand' => $brand, 'quantity' => $quantity];
    }

    private static function clean(mixed $value): ?string
    {
        if (! is_string($value)) {
            return null;
        }
        $value = trim(preg_replace('/\s+/u', ' ', preg_replace('/[\x00-\x1F\x7F]+/u', ' ', $value) ?? '') ?? '');

        return $value !== '' ? mb_substr($value, 0, 200) : null;
    }
}
