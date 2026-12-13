// Pure helpers of the offers page (#/offers, offersPool in offers.js): sorting, the discount badge, the first
// offers of a shop group and the counts of the filter chips. Tested in tests/js/offers-list.test.js.

/** Sorts of #/offers, the first is the default. */
export const OFFER_SORTS = ['discount', 'name', 'valid_until'];

/** Offers shown per shop group until «Alle n zeigen». */
export const GROUP_LIMIT = 5;

// Natural order of names: «Butter Nr. 24» before «Butter Nr. 124», case and accents ignored.
const collator = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });

/** Compares two names in natural order. */
export function compareNames(a, b) {
    return collator.compare(a ?? '', b ?? '');
}

/**
 * Discount in percent like App\Offers\OfferSelection::discountPercent: from price and regular price, otherwise a
 * percentage in the discount text («−30 %», «50% Rabatt»), otherwise null («2 für 1», nothing known; the server
 * ranks these as 0).
 */
export function discountPercent(offer) {
    const price = offer.price == null ? null : Number(offer.price);
    const regular = offer.regular_price == null ? null : Number(offer.regular_price);
    if (price !== null && regular !== null && regular > 0 && price < regular) {
        return Math.round((1 - price / regular) * 10000) / 100;
    }
    const match = /(\d+(?:[.,]\d+)?)\s*%/u.exec(offer.discount ?? '');

    return match ? Math.min(100, Number(match[1].replace(',', '.'))) : null;
}

/**
 * Badge on the right of an offer row: «−30 %» (rounded), otherwise the discount text («2 für 1»), otherwise null.
 * `fromText`: the badge says what the discount text says (a percentage or the text itself), so the details line
 * leaves the text out; another text («SPECIAL» next to a percentage from the prices) stays there.
 */
export function discountBadge(offer) {
    const percent = discountPercent(offer);
    const text = String(offer.discount ?? '').trim();
    if (percent !== null && percent > 0) return { text: `−${Math.round(percent)} %`, fromText: !text || /%/.test(text) };
    // «−0 %»: no badge.
    if (percent === 0 && /%/.test(text)) return null;

    return text ? { text, fromText: true } : null;
}

/**
 * Best deals first, the same basis as OfferSelection::ranked: highest discount, offers with a percentage before
 * those without (the server counts those as 0), then cheapest, then by name (natural order) and id.
 */
export function compareByDiscount(a, b) {
    const pa = discountPercent(a);
    const pb = discountPercent(b);

    return (pb ?? 0) - (pa ?? 0)
        || (pa === null) - (pb === null)
        || (a.price ?? Infinity) - (b.price ?? Infinity)
        || compareNames(a.name, b.name)
        || String(a.id).localeCompare(String(b.id));
}

/** Compares two offers by a sort of OFFER_SORTS (unknown: discount). */
export function compareOffers(sort) {
    if (sort === 'name') return (a, b) => compareNames(a.name, b.name) || compareByDiscount(a, b);
    if (sort === 'valid_until') {
        // Soonest end first, offers without end date last.
        return (a, b) => (a.valid_until ? 0 : 1) - (b.valid_until ? 0 : 1)
            || String(a.valid_until ?? '').localeCompare(String(b.valid_until ?? ''))
            || compareByDiscount(a, b);
    }

    return compareByDiscount;
}

/** A sorted copy. */
export function sortOffers(offers, sort) {
    return [...offers].sort(compareOffers(sort));
}

/**
 * Offers shown of a shop group: the first GROUP_LIMIT, all when the group is expanded or a search or filter is
 * active. `more` = the hidden ones (0: no «Alle n zeigen»).
 */
export function groupShown(offers, { expanded = false, filtering = false, limit = GROUP_LIMIT } = {}) {
    if (expanded || filtering || offers.length <= limit) return { offers, more: 0 };

    return { offers: offers.slice(0, limit), more: offers.length - limit };
}

/**
 * Counts of the filter chips «Ausgeschlossen n» and «Nur eigene n» of the given offers (the ones matching the
 * search and the shop filter). `stateOf(offer)` = offerState (offer-selection.js).
 */
export function chipCounts(offers, stateOf) {
    return {
        excluded: offers.filter((offer) => stateOf(offer) === 'excluded').length,
        own: offers.filter((offer) => offer.own).length,
    };
}

/** Offers passing the pressed chips (both: excluded own offers). */
export function chipFilter(offers, { excluded = false, own = false } = {}, stateOf = () => 'active') {
    return offers.filter((offer) => (!excluded || stateOf(offer) === 'excluded') && (!own || offer.own));
}

/** Intro of #/offers: all offers shown to the user and how many of them the planner uses (state `active`). */
export function offersIntro(offers, stateOf) {
    return { count: offers.length, used: offers.filter((offer) => stateOf(offer) === 'active').length };
}
