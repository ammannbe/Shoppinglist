// Voice input, matching a spoken product to an item of the Vorrat (package 3). The AI's `ref` comes first (validated:
// it must be one of the refs sent, `refMap`); without one the local rules decide: the same name (`sameName`), then
// folded forms (case, accents and umlauts ignored, «ae» = «ä» like meal-plan-search.js), singular/plural (Ei/Eier,
// Tomate/Tomaten, Apfel/Äpfel) and the synonyms of Swiss German and colloquial words (Anke = Butter, Rüebli =
// Karotten, Härdöpfel = Kartoffeln; database/data/voice-vocabulary.json, also read by App\Support\VoiceVocabulary).
// One item → it; several (two places, «Milch» and «Milch laktosefrei» both fold to the same) → ambiguous, the sheet
// asks (like scanner/code-choice.js). After the synonyms the general names of `hypernyms` («Spaghetti», «Penne» → an
// item «Teigwaren», and «Teigwaren» → the only «Spaghetti» item): only when nothing closer exists. Every match says
// why (`reason`): `exact` (the name, also folded or singular/plural), `synonym`, `related` (general/specific name) or
// `model` (only the AI's ref, `matchReason` of the sentence).
// Pure, tests tests/js/voice-pantry-diff.test.js and tests/js/voice-intelligence.test.js.

import VOCABULARY from '../../../database/data/voice-vocabulary.json';
import { normalizeName, sameName } from '../helpers.js';

/** Groups of names for one product; the first is the name a new item gets (the user's own item names win). */
export const SYNONYMS = VOCABULARY.synonyms;
/** General name → the specific products it covers («Teigwaren» → Spaghetti, Penne …). */
export const HYPERNYMS = VOCABULARY.hypernyms ?? {};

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

/** Whether two names are the same word: equal, folded or singular/plural (no synonyms). */
function sameWord(a, b) {
    if (sameName(a, b)) return true;
    const left = stems(foldName(a));
    const right = stems(foldName(b));

    return [...left].some((form) => right.has(form));
}

/** Folded names of the general name of a specific product and the specific ones of a general name. */
function relatedOf(name) {
    const forms = new Set(synonymsOf(name).flatMap((each) => [...stems(each)]));
    const related = [];
    for (const [general, specific] of Object.entries(HYPERNYMS)) {
        const generalForms = synonymsOf(general);
        if (generalForms.some((each) => forms.has(each))) related.push(...specific.map(foldName));
        if (specific.some((each) => forms.has(foldName(each)))) related.push(...generalForms);
    }

    return related;
}

/** Whether one name is the general name of the other («Teigwaren» / «Spaghetti», either way). */
export function relatedName(a, b) {
    const right = new Set(synonymsOf(b).flatMap((each) => [...stems(each)]));

    return relatedOf(a).some((name) => [...stems(name)].some((form) => right.has(form)));
}

/** How a spoken name relates to an item's name: 'exact', 'synonym', 'related' or null. */
export function nameRelation(said, name) {
    if (sameWord(said, name)) return 'exact';
    if (similarName(said, name)) return 'synonym';

    return relatedName(said, name) ? 'related' : null;
}

/**
 * Why the AI's ref points at an item, judged from the sentence: its name (or a form of it) was said ('exact'), a
 * synonym ('synonym'), its general or a specific name ('related'), otherwise only the model saw it ('model').
 */
export function matchReason(name, text) {
    // The words of the sentences and their pairs («Basler Läckerli»), judged like a spoken name (`nameRelation`).
    const words = foldName(text).split(' ').filter((word) => word.length > 1);
    const said = [...words, ...words.slice(1).map((word, index) => `${words[index]} ${word}`)];
    if (said.some((each) => sameWord(each, name))) return 'exact';
    if (said.some((each) => similarName(each, name))) return 'synonym';

    return said.some((each) => relatedName(each, name)) ? 'related' : 'model';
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
 * The item a spoken product means: { item, reason } (one), { ambiguous: [items] } (several), or { item: null } (none).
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
        if (item) return { item, reason: nameRelation(name, item.name) ?? 'chosen' };
    }
    if (ref && refMap.has(ref)) {
        const item = refMap.get(ref);

        return { item, reason: nameRelation(name, item.name) ?? 'model' };
    }
    const exact = items.filter((item) => sameName(item.name, name));
    let pool = exact.length ? exact : items.filter((item) => similarName(item.name, name));
    // A general/specific name only when nothing closer exists («Spaghetti» → the item «Teigwaren»).
    if (!pool.length) pool = items.filter((item) => relatedName(name, item.name));
    const found = (item) => ({ item, reason: nameRelation(name, item.name) ?? 'related' });
    if (pool.length <= 1) return pool[0] ? found(pool[0]) : { item: null };
    // Open items win over used up ones of the same name; several open ones stay a question.
    const open = pool.filter((item) => !item.done);
    if (open.length === 1) return found(open[0]);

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
