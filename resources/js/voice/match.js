// Voice input, matching a spoken product to an item of the Vorrat (package 3). The AI's `ref` comes first (validated:
// it must be one of the refs sent, `refMap`); without one the local rules decide: the same name (`sameName`), then
// folded forms (case, accents and umlauts ignored, «ae» = «ä» like meal-plan-search.js), singular/plural (Ei/Eier,
// Tomate/Tomaten, Apfel/Äpfel) and the synonyms of Swiss German and colloquial words (Anke = Butter, Rüebli =
// Karotten, Härdöpfel = Kartoffeln; the same list as Assistant::VOICE_SYNONYMS). One item → it; several (two places,
// «Milch» and «Milch laktosefrei» both fold to the same) → ambiguous, the sheet asks (like scanner/code-choice.js).
// Pure, tests tests/js/voice-match.test.js.

import { normalizeName, sameName } from '../helpers.js';

/** Groups of names for one product; the first is the name a new item gets (the user's own item names win). */
export const SYNONYMS = [
    ['Butter', 'Anke'],
    ['Karotten', 'Rüebli', 'Rübli', 'Möhren', 'Karotte', 'Möhre'],
    ['Kartoffeln', 'Härdöpfel', 'Herdöpfel', 'Erdäpfel', 'Kartoffel'],
    ['Mehl', 'Mähl'],
    ['Käse', 'Chäs'],
    ['Zwiebeln', 'Zibele', 'Ziebele', 'Zwiebel'],
    ['Brötchen', 'Weggli', 'Bürli', 'Semmeln'],
    ['Rahm', 'Nidle', 'Sahne'],
    ['Zucchini', 'Zucchetti'],
    ['Paprika', 'Peperoni'],
    ['Äpfel', 'Öpfel', 'Apfel'],
    ['Birnen', 'Bire', 'Birne'],
    ['Eier', 'Ei', 'Eili'],
    ['Tomaten', 'Tomate'],
    ['Hackfleisch', 'Gehacktes', 'Hack'],
    ['Lauch', 'Porree'],
    ['Blumenkohl', 'Karfiol'],
    ['Aprikosen', 'Marillen', 'Aprikose'],
];

const UMLAUTS = { ae: 'a', oe: 'o', ue: 'u' };

/** A name folded for comparing: lower case, accents and umlauts dropped («Rösti», «Roesti» → «rosti»). */
export function foldName(name) {
    return normalizeName(name).replace(/ß/g, 'ss').replace(/(ae|oe|ue)/g, (pair) => UMLAUTS[pair]).replace(/[^\p{L}\p{N} ]/gu, '');
}

/** Singular/plural forms of a folded German word (rough on purpose: «eier» → «ei», «tomaten» → «tomate»). */
export function stems(folded) {
    const forms = new Set([folded]);
    for (const ending of ['en', 'er', 'n', 'e', 's']) {
        if (folded.length > ending.length + 2 && folded.endsWith(ending)) forms.add(folded.slice(0, -ending.length));
    }
    if (folded.length >= 2) for (const ending of ['n', 'e', 'en', 'er', 's']) forms.add(folded + ending);

    return forms;
}

function synonymsOf(name) {
    const folded = foldName(name);
    const group = SYNONYMS.find((names) => names.some((each) => foldName(each) === folded));

    return group ? group.map(foldName) : [folded];
}

/** Whether two names stand for the same product (folded, singular/plural, synonyms). */
export function similarName(a, b) {
    if (sameName(a, b)) return true;
    const left = synonymsOf(a).flatMap((name) => [...stems(name)]);
    const right = new Set(synonymsOf(b).flatMap((name) => [...stems(name)]));

    return left.some((form) => right.has(form));
}

/** The name a new item gets: a synonym's main name unless the user already uses another one of the group. */
export function canonicalName(name, known = []) {
    const folded = foldName(name);
    const group = SYNONYMS.find((names) => names.some((each) => foldName(each) === folded));
    if (!group) return name;
    const used = known.find((each) => group.some((member) => foldName(member) === foldName(each)));

    return used ?? group[0];
}

/**
 * The item a spoken product means: { item } (one), { ambiguous: [items] } (several), or { item: null } (none).
 *
 * @param {object} options
 * @param {string} options.name the spoken (or the AI's) name
 * @param {string|null} [options.ref] the AI's ref
 * @param {Map<string, object>} [options.refMap] ref → item of the refs sent
 * @param {object[]} options.items candidates (the scope's items; open ones first)
 * @param {string|null} [options.chosen] an item id the user picked for this name (ambiguity answered)
 */
export function matchItem({ name, ref = null, refMap = new Map(), items, chosen = null }) {
    if (chosen) {
        const item = items.find((each) => each.id === chosen);
        if (item) return { item };
    }
    if (ref && refMap.has(ref)) return { item: refMap.get(ref) };
    const exact = items.filter((item) => sameName(item.name, name));
    const pool = exact.length ? exact : items.filter((item) => similarName(item.name, name));
    if (pool.length <= 1) return { item: pool[0] ?? null };
    // Open items win over used up ones of the same name; several open ones stay a question.
    const open = pool.filter((item) => !item.done);
    if (open.length === 1) return { item: open[0] };

    return { item: null, ambiguous: open.length ? open : pool };
}

/** Short refs of the scope's items for the AI (no ids): [{ ref, name, amount, unit }] and the map back. */
export function itemRefs(items) {
    const refMap = new Map();
    const refs = items.map((item, index) => {
        const ref = `i${index + 1}`;
        refMap.set(ref, item);

        return { ref, name: item.name, amount: item.amount ?? null, unit: item.unit ?? null };
    });

    return { refs, refMap };
}
