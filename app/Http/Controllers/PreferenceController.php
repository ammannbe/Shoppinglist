<?php

namespace App\Http\Controllers;

use App\Offers\OfferSelection;
use App\Support\ProductCategories;
use App\Support\ShopRegions;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Validation\Rule;

class PreferenceController extends Controller
{
    /**
     * Defaults of the app settings stored per user.
     */
    public const DEFAULTS = [
        // Row actions on touch devices: swipe left, or long press for a menu.
        'row_actions' => 'swipe',
        // Order of the lists overview.
        'list_sort' => 'name_asc',
        // Tags (code or name) of the standard shops hidden in the shop choice and the filter.
        'hidden_stores' => [],
        // Country of the shop choice; null until the client sets it from the device (time zone).
        'country' => null,
        // Region per shop with regional offers (tag => App\Support\ShopRegions key); offers of other regions are hidden.
        'regions' => [],
        // Order of the categories when items are sorted by category (keys; empty or missing ones: default order).
        'category_order' => [],
        // Shops (tags) whose offers the week planner leaves out (App\Offers\OfferSelection).
        'offer_shops_off' => [],
        // Single offers (ids) the week planner leaves out; expired and deleted ones are pruned on saving.
        'offers_excluded' => [],
        // Options of the week planner page, overridden in place: persons, count, ideas («Auch neue Ideen (KI)»),
        // wishes (WISHES keys) + wish_text, use_offers/use_pantry («Berücksichtigen»), household_size (the size
        // the persons were set with: a plan shared with another household size starts with that size again).
        'planner' => [],
        // Keyboard-wedge barcode scanners (USB/Bluetooth): fast key bursts ending in Enter are read as scans.
        'scan_wedge' => true,
        // Beep of the camera scanner when a code was read (settings «Barcode-Scanner»).
        'scan_sound' => true,
        // Unknown barcodes are looked up at Open Food Facts through our server (opt-in, only the GTIN is sent).
        'code_lookup' => false,
        // Voice input (opt-in, App\Ai\VoiceInput): recordings go to the AI provider for transcription (not stored).
        'voice_input' => false,
    ];

    /** Wish chips of the week planner (labels translated on the client, sent to the AI as text). */
    public const WISHES = ['vegetarian', 'quick', 'no_fish', 'child_friendly'];

    /** Former wish chips: still accepted from cached older clients, the current client drops them. */
    public const RETIRED_WISHES = ['vegan', 'no_pork', 'light'];

    public const COUNTRIES = ['CH', 'DE', 'AT'];

    public const SORTS = ['manual', 'name_asc', 'name_desc', 'newest', 'oldest'];

    /** Items of a list can also be grouped by product category (preferences.category_order). */
    public const ITEM_SORTS = [...self::SORTS, 'category'];

    public function update(Request $request): Response
    {
        $validated = $request->validate([
            'row_actions' => ['sometimes', Rule::in(['swipe', 'longpress'])],
            'scan_wedge' => ['sometimes', 'boolean'],
            'scan_sound' => ['sometimes', 'boolean'],
            'code_lookup' => ['sometimes', 'boolean'],
            'voice_input' => ['sometimes', 'boolean'],
            'list_sort' => ['sometimes', Rule::in(self::SORTS)],
            'hidden_stores' => ['sometimes', 'array', 'max:50'],
            'hidden_stores.*' => ['string', 'max:255'],
            'country' => ['sometimes', Rule::in(self::COUNTRIES)],
            'regions' => ['sometimes', 'array:'.implode(',', array_keys(ShopRegions::ALL))],
            'category_order' => ['sometimes', 'array', 'max:'.count(ProductCategories::keys())],
            'category_order.*' => ['string', 'distinct', Rule::in(ProductCategories::keys())],
            ...collect(ShopRegions::ALL)->mapWithKeys(fn (array $regions, string $tag) => ["regions.{$tag}" => ['nullable', Rule::in(array_keys($regions))]])->all(),
            'offer_shops_off' => ['sometimes', 'array', 'max:100'],
            'offer_shops_off.*' => ['string', 'distinct', 'max:255'],
            'offers_excluded' => ['sometimes', 'array', 'max:'.(OfferSelection::EXCLUDED_LIMIT * 2)],
            'offers_excluded.*' => ['uuid'],
            'planner' => ['sometimes', 'array:persons,count,ideas,wishes,wish_text,use_offers,use_pantry,household_size'],
            'planner.persons' => ['sometimes', 'integer', 'min:1', 'max:20'],
            'planner.count' => ['sometimes', 'integer', 'min:1', 'max:10'],
            'planner.ideas' => ['sometimes', 'boolean'],
            'planner.wishes' => ['sometimes', 'array', 'max:'.(count(self::WISHES) + count(self::RETIRED_WISHES))],
            'planner.wishes.*' => ['string', 'distinct', Rule::in([...self::WISHES, ...self::RETIRED_WISHES])],
            'planner.wish_text' => ['sometimes', 'nullable', 'string', 'max:500'],
            'planner.use_offers' => ['sometimes', 'boolean'],
            'planner.use_pantry' => ['sometimes', 'boolean'],
            'planner.household_size' => ['sometimes', 'nullable', 'integer', 'min:1', 'max:100'],
        ]);
        if (isset($validated['offers_excluded'])) {
            $validated['offers_excluded'] = OfferSelection::pruneExcluded($request->user(), $validated['offers_excluded']);
        }
        if (isset($validated['regions'])) {
            // Shops set back to "all regions" are left out.
            $validated['regions'] = array_filter($validated['regions']);
        }

        $user = $request->user();
        $user->forceFill(['preferences' => [...($user->preferences ?? []), ...$validated]])->save();

        return response()->noContent();
    }
}
