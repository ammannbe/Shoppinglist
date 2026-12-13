import Alpine from 'alpinejs';
import { createApi } from './api.js';
import { offerMatches } from './helpers.js';
import { offerState, settingsShops, toggleExcluded, toggleShop } from './offer-selection.js';
import {
    chipCounts, chipFilter, discountBadge, groupShown, OFFER_SORTS, offersIntro, sortOffers,
} from './offers-list.js';
import { offlineTips } from './offline-tip.js';
import { prepareForAi } from './image.js';
import { requests } from './requests.js';

// Offers of the shops: read by the AI (screenshots, PDFs, text) or entered by hand and kept
// on the server (OfferController), shared ones for all users. The week planner takes them
// from here (#/offers lists and edits them). Needs a connection, nothing is synced offline.

const api = createApi();
// The server accepts up to 20,000 characters per text; a copied offers page can be longer.
const TEXT_LIMIT = 18000;
// Share read offers with all users (device setting, on by default).
const SHARE_KEY = 'shoppinglist.share-offers';

// Splits the text into parts of at most `limit` characters, at line breaks where possible.
export function splitText(text, limit) {
    const parts = [];
    let part = '';
    for (const line of text.split('\n')) {
        for (let start = 0; start < Math.max(line.length, 1); start += limit) {
            const piece = line.slice(start, start + limit);
            if (part && part.length + piece.length + 1 > limit) {
                parts.push(part);
                part = '';
            }
            part = part ? `${part}\n${piece}` : piece;
        }
    }
    if (part.trim()) parts.push(part);
    return parts;
}

/**
 * Reading offers with the AI, spread into a component with requests() and addOffers(offers).
 * The server saves them in the pool and returns them with their ids.
 */
export function offerReader() {
    return {
        offerText: '',
        shareOffers: localStorage.getItem(SHARE_KEY) !== '0',

        setShareOffers(value) {
            this.shareOffers = value;
            localStorage.setItem(SHARE_KEY, value ? '1' : '0');
        },

        async readOfferFiles(event) {
            const files = [...event.target.files];
            event.target.value = '';
            for (const [index, file] of files.entries()) {
                await this.run('offerFiles', this.$t('Reading offers :current/:total …', { current: index + 1, total: files.length }), async () => {
                    const form = new FormData();
                    form.append('file', await prepareForAi(file), file.name);
                    form.append('share', this.shareOffers ? '1' : '0');
                    this.addOffers((await api.post('/planner/offers', form)).offers);
                });
                if (this.error) break;
            }
        },

        async readOfferText() {
            const text = this.offerText.trim();
            if (!text) return;
            await this.run('offerText', this.$t('Reading offers …'), async () => {
                const parts = splitText(text, TEXT_LIMIT);
                while (parts.length) {
                    this.addOffers((await api.post('/planner/offers', { text: parts[0], share: this.shareOffers })).offers);
                    parts.shift();
                    // Keep only the unread parts, so a retry after an error does not read twice.
                    this.offerText = parts.join('\n');
                }
            });
        },
    };
}

/** Offer as entered in the form: empty fields become null, numbers accept a comma. */
function offerPayload(form) {
    const text = (value) => String(value ?? '').trim() || null;
    const number = (value) => (text(value) === null ? null : Number(String(value).replace(',', '.')));

    return {
        store: text(form.store),
        region: text(form.region),
        name: text(form.name),
        brand: text(form.brand),
        price: number(form.price),
        regular_price: number(form.regular_price),
        discount: text(form.discount),
        valid_from: text(form.valid_from),
        valid_until: text(form.valid_until),
        shared: Boolean(form.shared),
    };
}

const emptyForm = () => ({ id: null, store: '', region: '', name: '', brand: '', price: '', regular_price: '', discount: '', valid_from: '', valid_until: '', shared: true });

/**
 * #/offers: the offers pool, filtered by shop, search and the chips «Ausgeschlossen»/«Nur eigene», sorted by
 * discount (default), name or end date; every shop group shows its first offers until «Alle n zeigen».
 *
 * @param {object} options
 * @param {(tag: string) => string} options.storeLabel full name of a shop tag
 */
export function offersPool({ storeLabel }) {
    return {
        ...requests(),
        ...offerReader(),
        // «Aktion hinzufügen» and «Aktionen einlesen» need a connection: offline greyed out with the tooltip.
        ...offlineTips(),
        offers: [],
        loaded: false,
        search: '',
        storeFilter: [],
        // Filter chips (device only, not kept): only excluded offers, only own offers.
        onlyExcluded: false,
        onlyOwn: false,
        // Sort of the groups (OFFER_SORTS, device only, not kept).
        offerSort: OFFER_SORTS[0],
        offerSorts: OFFER_SORTS,
        // Shop groups showing all their offers: { tag: true }.
        expanded: {},
        form: null,
        // The AI reader is shown on demand.
        reading: false,

        init() {
            // Load whenever the view is opened (others may have shared new offers).
            const opened = () => location.hash.startsWith('#/offers') && this.load();
            window.addEventListener('hashchange', opened);
            opened();
            this.watchOfflineTip();
        },

        offerSortLabel(sort) {
            return this.$t({ discount: 'Discount', name: 'Name', valid_until: 'Valid until' }[sort] ?? sort);
        },

        /** «Aktion hinzufügen»: offline the tooltip instead of the form. */
        startForm() {
            if (this.requireOnline('add')) this.openForm();
        },

        /** «Aktionen einlesen»: offline the tooltip instead of the reader (closing it always works). */
        toggleReading() {
            if (this.reading || this.requireOnline('read')) this.reading = !this.reading;
        },

        storeLabel(tag) {
            return tag ? storeLabel(tag) : this.$t('Other shops');
        },

        // ---- regions (Migros cooperatives): the server leaves out other regions than the user's

        /** Regions of a shop tag as [key, name] (none: its offers apply everywhere). */
        regionsOf(tag) {
            return Object.entries(Alpine.store('sync').user?.regions?.[tag] ?? {});
        },

        /** The user's region of a shop, null: all regions shown. */
        chosenRegion(tag) {
            return Alpine.store('prefs').regions?.[tag] ?? null;
        },

        /** Short name of a region, e.g. "Migros Aare". */
        regionName(key) {
            const name = Object.values(Alpine.store('sync').user?.regions ?? {}).map((regions) => regions[key]).find(Boolean);

            return name?.replace(/\s*\(.*\)$/, '') ?? key;
        },

        // ---- what the week planner uses (App\Offers\OfferSelection): exclusions and shops off are preferences

        /** `active`, `excluded`, `shop-off` or `other-region` (offer-selection.js). */
        stateOf(offer) {
            const prefs = Alpine.store('prefs');

            return offerState(offer, { excluded: prefs.offers_excluded ?? [], shopsOff: prefs.offer_shops_off ?? [] });
        },

        shopOff(tag) {
            return Boolean(tag) && (Alpine.store('prefs').offer_shops_off ?? []).includes(tag);
        },

        /** Excludes an offer from the planner or includes it again (synced like the other settings). */
        toggleExcluded(offer) {
            const prefs = Alpine.store('prefs');
            prefs.set('offers_excluded', toggleExcluded(prefs.offers_excluded, offer.id));
        },

        /**
         * Actions of the «…» of an offer row: «Auf Liste», «Bearbeiten» (own offers), «Ausschliessen»/«Wieder
         * einbeziehen» (not for shops switched off for the planner: their offers are not used anyway).
         * `openOfferToList` is the app's (works offline).
         */
        offerActions(offer, openOfferToList) {
            const state = this.stateOf(offer);

            return [
                { label: this.$t('Add to list'), run: () => openOfferToList(offer) },
                ...(offer.own ? [{ label: this.$t('Edit'), run: () => this.openForm(offer) }] : []),
                ...(state === 'shop-off' ? [] : [{ label: state === 'excluded' ? this.$t('Include again') : this.$t('Exclude'), run: () => this.toggleExcluded(offer) }]),
            ];
        },

        /** Badge on the right of a row: «−30 %» or the discount text («2 für 1»), null without. */
        badgeOf(offer) {
            return discountBadge(offer);
        },

        /** «n Aktionen, m davon im Planer»: all offers of the pool and the ones the planner uses. */
        get intro() {
            const { count, used } = offersIntro(this.offers, (offer) => this.stateOf(offer));

            return this.$t(count === 1 ? '1 offer, :used of them in the planner' : ':count offers, :used of them in the planner', { count, used });
        },

        /** Shops with offers of several regions shown because the user has not picked one. */
        get regionHint() {
            return this.stores.filter((tag) => this.regionsOf(tag).length && !this.chosenRegion(tag)).map((tag) => this.storeLabel(tag));
        },

        async load() {
            await this.run('load', this.$t('Loading offers …'), async () => {
                this.offers = (await api.get('/offers')).offers;
                this.loaded = true;
            });
        },

        addOffers(offers) {
            const byId = new Map(this.offers.map((offer) => [offer.id, offer]));
            for (const offer of offers) byId.set(offer.id, offer);
            this.offers = [...byId.values()];
        },

        get stores() {
            return [...new Set(this.offers.map((offer) => offer.store ?? ''))]
                .sort((a, b) => (a === '' ? 1 : b === '' ? -1 : this.storeLabel(a).localeCompare(this.storeLabel(b))));
        },

        toggleStore(store) {
            this.storeFilter = this.storeFilter.includes(store) ? this.storeFilter.filter((each) => each !== store) : [...this.storeFilter, store];
        },

        /** Offers matching the shop filter and the search (the chips count these). */
        get matching() {
            return this.offers.filter((offer) => (!this.storeFilter.length || this.storeFilter.includes(offer.store ?? ''))
                && offerMatches(offer, this.search));
        },

        get shown() {
            return chipFilter(this.matching, { excluded: this.onlyExcluded, own: this.onlyOwn }, (offer) => this.stateOf(offer));
        },

        /** Counts of the chips «Ausgeschlossen n» and «Nur eigene n» (shown when n > 0 or pressed). */
        get chips() {
            return chipCounts(this.matching, (offer) => this.stateOf(offer));
        },

        /** A search, a shop or a chip filters: every group shows all its matching offers. */
        get filtering() {
            return this.search.trim() !== '' || this.storeFilter.length > 0 || this.onlyExcluded || this.onlyOwn;
        },

        /**
         * Shown offers grouped by shop, in the order of the shop chips, sorted; `offers` = the shown ones of the group
         * (the first GROUP_LIMIT until expanded), `all` and `total` all of them, `more` the hidden ones.
         */
        get groups() {
            return this.stores
                .map((store) => {
                    const all = sortOffers(this.shown.filter((offer) => (offer.store ?? '') === store), this.offerSort);
                    const { offers, more } = groupShown(all, { expanded: Boolean(this.expanded[store]), filtering: this.filtering });

                    return { store, offers, all, total: all.length, more };
                })
                .filter((group) => group.total);
        },

        expand(store) {
            this.expanded = { ...this.expanded, [store]: true };
        },

        validity(offer) {
            const locale = Alpine.store('i18n').locale.replace('_', '-');
            const format = (date) => new Date(`${date}T12:00:00`).toLocaleDateString(locale, { day: 'numeric', month: 'numeric' });
            if (offer.valid_from && offer.valid_until) return `${format(offer.valid_from)}–${format(offer.valid_until)}`;
            if (offer.valid_until) return this.$t('until :date', { date: format(offer.valid_until) });
            if (offer.valid_from) return this.$t('from :date', { date: format(offer.valid_from) });

            return null;
        },

        details(offer) {
            const region = offer.region && !this.chosenRegion(offer.store) ? this.regionName(offer.region) : null;
            // The badge shows the discount; another text («SPECIAL» next to a percentage of the prices) stays here.
            const discount = discountBadge(offer)?.fromText ? null : offer.discount;

            return [region, offer.brand, discount, offer.price != null ? `CHF ${Number(offer.price).toFixed(2)}` : null, this.validity(offer)]
                .filter(Boolean).join(' · ');
        },

        // ---- own offers: add, edit (incl. sharing), delete

        openForm(offer = null) {
            this.form = offer
                ? { ...emptyForm(), ...offer, region: offer.region ?? '', price: offer.price ?? '', regular_price: offer.regular_price ?? '' }
                : { ...emptyForm(), shared: this.shareOffers };
            this.error = null;
            this.$nextTick(() => this.$refs.offerDialog.showModal());
        },

        async saveForm() {
            const id = this.form.id;
            await this.run('form', this.$t('Saving …'), async () => {
                const { offer } = id
                    ? await api.patch(`/offers/${id}`, offerPayload(this.form))
                    : await api.post('/offers', offerPayload(this.form));
                this.addOffers([offer]);
                this.$refs.offerDialog.close();
            });
        },

        /** Deletes the own offers of a shop group (others' shared offers stay). */
        async removeStore(group) {
            // The server deletes all own offers of the shop, also the ones a search or filter hides.
            const own = this.offers.filter((offer) => offer.own && (offer.store ?? '') === group.store);
            if (!own.length || !confirm(this.$t('Delete your :count offers of :shop?', { count: own.length, shop: this.storeLabel(group.store) }))) return;
            await this.run(`store:${group.store}`, this.$t('Deleting …'), async () => {
                await api.delete('/offers', { store: group.store || null });
                const removed = new Set(own.map((offer) => offer.id));
                this.offers = this.offers.filter((offer) => !removed.has(offer.id));
            });
        },

        async remove(offer) {
            if (!confirm(this.$t('Delete “:name”?', { name: offer.name }))) return;
            await this.run(`delete:${offer.id}`, this.$t('Deleting …'), async () => {
                await api.delete(`/offers/${offer.id}`);
                this.offers = this.offers.filter((each) => each.id !== offer.id);
                this.$refs.offerDialog?.close();
            });
        },
    };
}

/**
 * Settings sub page «Offers» (#/offer-settings): which shops the week planner uses (on/off per shop), the
 * region of regional shops and a link to #/offers. Counts come from GET /offers/summary (needs a connection);
 * the choices are preferences (offline: sent later).
 *
 * @param {object} options
 * @param {(tag: string) => string} options.storeLabel full name of a shop tag
 */
export function offerSettings({ storeLabel }) {
    return {
        ...requests(),
        summary: null,

        /** The counts could not be loaded for lack of a connection: a neutral notice, not an error. */
        get offlineError() {
            return this.errorKey === 'summary' && this.errorOffline;
        },

        init() {
            const opened = () => location.hash.startsWith('#/offer-settings') && Alpine.store('sync').user && this.load();
            window.addEventListener('hashchange', opened);
            opened();
        },

        async load() {
            await this.run('summary', this.$t('Loading offers …'), async () => {
                this.summary = await api.get('/offers/summary');
            });
        },

        get shops() {
            return settingsShops(this.summary, storeLabel);
        },

        /** Regional shops without a chosen region (only their national offers are used). */
        get needsRegion() {
            return (this.summary?.needs_region ?? []).map((tag) => storeLabel(tag));
        },

        async toggleShop(tag) {
            const prefs = Alpine.store('prefs');
            await prefs.set('offer_shops_off', toggleShop(prefs.offer_shops_off, tag));
            if (this.summary) {
                // Shown at once, the count is reloaded when online.
                this.summary = { ...this.summary, shops: this.summary.shops.map((shop) => (shop.tag === tag ? { ...shop, off: !shop.off } : shop)) };
                this.summary.count = this.summary.shops.filter((shop) => !shop.off).reduce((sum, shop) => sum + shop.count, 0);
            }
            if (navigator.onLine) await this.load();
        },

        async setRegion(tag, region) {
            const prefs = Alpine.store('prefs');
            await prefs.set('regions', { ...prefs.regions, [tag]: region || null });
            if (navigator.onLine) await this.load();
        },
    };
}
