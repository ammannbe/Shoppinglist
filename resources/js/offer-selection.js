// Offers the week planner uses (server: App\Offers\OfferSelection): all valid offers of the
// user's country minus the shops switched off (preferences.offer_shops_off) and the single offers
// excluded (preferences.offers_excluded). Pure helpers for the settings and #/offers.

/** Same as OfferSelection::EXCLUDED_LIMIT: the newest ids are kept. */
export const EXCLUDED_LIMIT = 500;

/** Excludes an offer id or includes it again; new ids go to the end, the oldest drop out beyond the limit. */
export function toggleExcluded(ids, id, limit = EXCLUDED_LIMIT) {
    const list = [...(ids ?? [])];

    return list.includes(id) ? list.filter((each) => each !== id) : [...list, id].slice(-limit);
}

/** Switches a shop (tag) off or on again. */
export function toggleShop(off, tag) {
    const list = [...(off ?? [])];

    return list.includes(tag) ? list.filter((each) => each !== tag) : [...list, tag];
}

/**
 * Why an offer of #/offers is (not) used by the planner:
 * `excluded` (by the user), `shop-off` (its shop is switched off), `other-region` (`selectable`
 * false from the server: another region or country), otherwise `active`.
 */
export function offerState(offer, { excluded = [], shopsOff = [] } = {}) {
    if (excluded.includes(offer.id)) return 'excluded';
    if (offer.store && shopsOff.includes(offer.store)) return 'shop-off';
    if (offer.selectable === false) return 'other-region';

    return 'active';
}

/**
 * Shops of the settings section «Offers» from GET /offers/summary: shops with a tag (offers
 * without a shop cannot be switched off), sorted by label, with their region hint.
 */
export function settingsShops(summary, label = (tag) => tag) {
    const needsRegion = summary?.needs_region ?? [];

    return (summary?.shops ?? [])
        .filter((shop) => shop.tag)
        .map((shop) => ({ ...shop, label: label(shop.tag), needsRegion: needsRegion.includes(shop.tag) }))
        .sort((a, b) => a.label.localeCompare(b.label));
}
