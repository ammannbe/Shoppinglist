// Voice input, transcript repair («Meintest du …?»), the local step: no AI, offline, pure. Speech recognition hears
// Swiss German as odd Standard German words («Eier, Tube, Sanft» for «… Tube Senf», «Eispock Spätzle» for
// «Eierspätzle»). Every word of a product name the sentence names (`parseItems`) that is no known word (the vocabulary:
// the items of the target or scope, the user's and the standard products, the synonyms and terms of
// database/data/voice-vocabulary.json, the places; plus its function words, the numbers and units of item-phrase.js) is
// compared with the vocabulary: Kölner Phonetik and a weighted edit distance on folded words (lower case, umlauts and
// dialect spellings folded: ä/ö → e, ü/ie/y → i, Swiss «ch» at the start → k, «sch» before p/t → s, a lengthening «h»
// dropped, double letters single; vowels, similar consonants (b/p, d/t, g/k, f/v/w, s/z, m/n) and a final t/d cost
// less, another first sound costs extra), also with a plural/diminutive ending dropped, and two words joined («Eispock Spätzle» → «Eierspätzle»).
// A close candidate (≥ SUGGEST_AT) marks the word «unsicher» and repairs it; below SURE_AT or with two close candidates
// (AMBIGUOUS_GAP) the sheet asks («bitte prüfen», «Meintest du Senf oder Sauce?»). Unknown words without a close
// candidate stay as said (a new product). No dictionary is shipped: only what the user has and the short JSON lists.
// The server step (POST /voice/interpret) gets these guesses as `hints`. Tests tests/js/voice-repair.test.js.

import VOCABULARY from '../../../database/data/voice-vocabulary.json';
import { normalizeName } from '../helpers.js';
import { numberWord, parseItems, unitWord } from '../item-phrase.js';

/** Lowest similarity of a suggestion. */
export const SUGGEST_AT = 0.66;
/** Below this a correction asks («bitte prüfen», the row is unticked). */
export const SURE_AT = 0.8;
/** Two candidates this close are a question («Meintest du A oder B?»). */
export const AMBIGUOUS_GAP = 0.06;
/** Decisions of the user on a correction (session `repairs`): accept, revert, or the name of an alternative. */
export const ACCEPT = 'accept';
export const REVERT = 'revert';

const lower = (word) => String(word ?? '').toLowerCase().replace(/ß/g, 'ss');
/** Only a recognition or spelling variant: always repaired («Meel» → «Mehl»). */
const SPELLINGS = new Map(Object.entries(VOCABULARY.spellings).map(([heard, meant]) => [normalizeName(heard), meant]));
/** Confidence of a spelling repair. */
const SPELLING_SCORE = 0.95;
/** A lower case word inside a sentence is rarely a product (German nouns are capitalised): it needs this much. */
const LOWER_CASE_AT = 0.86;
const FUNCTION_WORDS = new Set(VOCABULARY.function_words.map(lower));
const VOWELS = new Set(['a', 'e', 'i', 'o', 'u']);
const SIMILAR = new Map(
    [['b', 'p'], ['d', 't'], ['g', 'k'], ['f', 'w'], ['s', 'z'], ['m', 'n'], ['k', 'q'], ['n', 'g'], ['l', 'r']]
        .flatMap(([a, b]) => [[`${a}${b}`, 0.5], [`${b}${a}`, 0.5]]),
);
const ENDINGS = ['li', 'le', 'en', 'er', 'e', 'n', 's', 'i'];

/** Kölner Phonetik (Postel 1969) of a word: digits, repeated codes and inner zeros dropped. */
export function colognePhonetic(word) {
    const letters = lower(word).replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/[^a-z]/g, '');
    let codes = '';
    for (let index = 0; index < letters.length; index++) {
        const char = letters[index];
        const prev = letters[index - 1] ?? '';
        const next = letters[index + 1] ?? '';
        let code;
        if ('aeijouy'.includes(char)) code = '0';
        else if (char === 'h') code = '';
        else if (char === 'b') code = '1';
        else if (char === 'p') code = next === 'h' ? '3' : '1';
        else if (char === 'd' || char === 't') code = 'csz'.includes(next) && next ? '8' : '2';
        else if ('fvw'.includes(char)) code = '3';
        else if ('gkq'.includes(char)) code = '4';
        else if (char === 'c') {
            if (index === 0) code = 'ahkloqrux'.includes(next) && next ? '4' : '8';
            else code = 'sz'.includes(prev) && prev ? '8' : ('ahkoqux'.includes(next) && next ? '4' : '8');
        } else if (char === 'x') code = 'ckq'.includes(prev) && prev ? '8' : '48';
        else if (char === 'l') code = '5';
        else if (char === 'm' || char === 'n') code = '6';
        else if (char === 'r') code = '7';
        else if (char === 's' || char === 'z') code = '8';
        else code = '';
        codes += code;
    }
    let collapsed = '';
    for (const digit of codes) if (digit !== collapsed[collapsed.length - 1]) collapsed += digit;

    return collapsed.slice(0, 1) + collapsed.slice(1).replace(/0/g, '');
}

/** A word folded for comparing dialect and recognition spellings («Mähl», «Meel», «Mehl» → «mel»; «Chäs» → «kes»). */
export function dialectFold(word) {
    let text = lower(word).normalize('NFC').replace(/[éèêë]/g, 'e').replace(/[àâ]/g, 'a').replace(/[îï]/g, 'i').replace(/[ôò]/g, 'o')
        .replace(/[^a-zäöü]/g, '');
    text = text.replace(/^ch/, 'k').replace(/sch(?=[pt])/g, 's').replace(/ck/g, 'k').replace(/ph/g, 'f').replace(/th/g, 't').replace(/dt/g, 't')
        .replace(/tz/g, 'z').replace(/qu/g, 'kw').replace(/x/g, 'ks').replace(/c(?=[aou])/g, 'k').replace(/c(?![h])/g, 'z').replace(/v/g, 'f')
        .replace(/y/g, 'i');
    text = text.replace(/ä/g, 'e').replace(/ö/g, 'e').replace(/ü/g, 'i').replace(/ie/g, 'i').replace(/ue/g, 'u');
    // A lengthening «h» after a vowel (Mehl, Rahm, Mähl): dropped before a consonant or at the end.
    text = text.replace(/([aeiou])h(?=[^aeiou]|$)/g, '$1');

    return text.replace(/(.)\1+/g, '$1');
}

/** The word without one plural or diminutive ending (at least 3 letters stay). */
export function trimEnding(folded) {
    for (const ending of ENDINGS) if (folded.length - ending.length >= 3 && folded.endsWith(ending)) return folded.slice(0, -ending.length);

    return folded;
}

function substitution(a, b) {
    if (a === b) return 0;
    if (VOWELS.has(a) && VOWELS.has(b)) return 0.4;

    return SIMILAR.get(`${a}${b}`) ?? 1;
}

function gap(char, atEnd) {
    if (char === 'h') return 0.3;
    if (atEnd && (char === 't' || char === 'd')) return 0.5;
    if (VOWELS.has(char)) return atEnd ? 0.4 : 0.6;

    return 1;
}

/** Weighted edit distance of two folded words (see the costs above). */
export function editDistance(a, b) {
    const row = [0];
    for (let j = 1; j <= b.length; j++) row[j] = row[j - 1] + gap(b[j - 1], j === b.length);
    for (let i = 1; i <= a.length; i++) {
        let diagonal = row[0];
        row[0] += gap(a[i - 1], i === a.length);
        for (let j = 1; j <= b.length; j++) {
            const above = row[j];
            row[j] = Math.min(
                above + gap(a[i - 1], i === a.length),
                row[j - 1] + gap(b[j - 1], j === b.length),
                diagonal + substitution(a[i - 1], b[j - 1]),
            );
            diagonal = above;
        }
    }

    return row[b.length];
}

/** Similarity 0–1 of a heard word and a vocabulary word (folded, also without endings; equal Kölner Phonetik helps). */
export function similarity(heard, term) {
    const [a, b] = [dialectFold(heard), dialectFold(term)];
    if (!a || !b) return 0;
    const score = (x, y) => 1 - editDistance(x, y) / Math.max(x.length, y.length);
    let best = score(a, b);
    const [ta, tb] = [trimEnding(a), trimEnding(b)];
    if (ta !== a || tb !== b) best = Math.max(best, score(ta, tb) - 0.03);
    const code = colognePhonetic(heard);
    if (code.length >= 3 && code === colognePhonetic(term)) best = Math.min(0.97, best + 0.08);
    // Recognition rarely gets the first sound wrong («Pasta» is no «Rösti»).
    if (substitution(a[0], b[0]) >= 1) best -= 0.12;
    // Much shorter or longer: rather another word («Tahini» is no «Thomy»).
    if (Math.min(a.length, b.length) / Math.max(a.length, b.length) < 0.75) best -= 0.05;

    return Math.max(0, Math.round(best * 1000) / 1000);
}

/**
 * The vocabulary of one sheet: the names in priority order (the target's or scope's items first, then the user's and
 * the standard products, the synonyms and terms, the places), each folded once, and the words that are known.
 *
 * @param {object} options
 * @param {string[]} [options.items] names of the items in the target or scope
 * @param {string[]} [options.products] product names (own and standard)
 * @param {string[]} [options.places] names of lists or places (never a correction target, but known words)
 */
export function buildVocabulary({ items = [], products = [], places = [] } = {}) {
    const groupOf = new Map();
    VOCABULARY.synonyms.forEach((group, index) => group.forEach((name) => groupOf.set(normalizeName(name), index)));
    const terms = [];
    const seen = new Set();
    const add = (name, source) => {
        const clean = String(name ?? '').trim();
        const key = normalizeName(clean);
        if (clean.length < 2 || seen.has(key)) return;
        seen.add(key);
        terms.push({ name: clean, folded: dialectFold(clean), words: clean.split(/\s+/).length, group: groupOf.get(key) ?? null, source, rank: terms.length });
    };
    for (const name of items) add(name, 'items');
    for (const name of products) add(name, 'products');
    for (const group of VOCABULARY.synonyms) for (const name of group) add(name, 'synonyms');
    for (const name of VOCABULARY.terms) add(name, 'terms');
    const known = new Set();
    const knownEnds = [];
    for (const term of terms) {
        for (const word of term.name.split(/[\s-]+/)) {
            const folded = dialectFold(word);
            if (folded.length < 2) continue;
            known.add(folded);
            known.add(trimEnding(folded));
            if (folded.length >= 4) knownEnds.push(folded);
        }
    }
    for (const place of places) for (const word of String(place ?? '').split(/\s+/)) known.add(dialectFold(word));
    // The user's own names are never «misspelled» (an item «Spätzle» stays «Spätzle»).
    const own = new Set([...items, ...products].map((name) => normalizeName(name)));

    return { terms, known, knownEnds, own };
}

/** Whether a word needs no repair: short, a number, a unit, a function word or a known word (also as a compound's head). */
export function knownWord(word, vocabulary, units = []) {
    const key = lower(word).replace(/[^\p{L}\d-]/gu, '');
    // A Swiss ending «-ä» («Bananä», «Tomatä») folds like a known word but is never the name on the list.
    if (key.length > 4 && key.endsWith('ä') && !vocabulary.own.has(key)) return false;
    if (key.length < 3 || /\d/.test(key) || FUNCTION_WORDS.has(key) || numberWord(key) !== null || unitWord(key, units)) return true;
    const folded = dialectFold(key);
    if (vocabulary.known.has(folded) || vocabulary.known.has(trimEnding(folded))) return true;

    // «Bergkäse», «Tomatensauce»: the head (end) of a compound is a known word.
    return vocabulary.knownEnds.some((end) => folded.length > end.length + 1 && folded.endsWith(end));
}

/** The repair of a recognition or spelling variant, also as the head of a compound («Ruchmähl» → «Ruchmehl»), or null. */
function spellingOf(word, vocabulary) {
    const key = normalizeName(word);
    if (vocabulary.own.has(key)) return null;
    if (SPELLINGS.has(key)) return SPELLINGS.get(key);
    for (const [heard, meant] of SPELLINGS) {
        if (key.length - heard.length < 3 || !key.endsWith(heard)) continue;
        const name = String(word).slice(0, key.length - heard.length) + meant.toLowerCase();
        if (vocabulary.terms.some((term) => normalizeName(term.name) === normalizeName(name))) return name;
    }

    return null;
}

/** The closest names of the vocabulary: [{ name, score }] best first, one per synonym group, at least SUGGEST_AT. */
export function candidates(heard, vocabulary, { words = 1, limit = 3 } = {}) {
    const folded = dialectFold(heard);
    if (folded.length < 3) return [];
    const found = [];
    for (const term of vocabulary.terms) {
        if (term.words > words || Math.abs(term.folded.length - folded.length) > Math.max(2, Math.round(folded.length * 0.35))) continue;
        const score = similarity(heard.replace(/\s+/g, ''), term.name.replace(/\s+/g, ''));
        if (score >= SUGGEST_AT) found.push({ name: term.name, score, group: term.group, rank: term.rank });
    }
    found.sort((a, b) => b.score - a.score || a.rank - b.rank);
    const result = [];
    const groups = new Set();
    for (const each of found) {
        if (each.group !== null && groups.has(each.group)) continue;
        if (each.group !== null) groups.add(each.group);
        if (result.some((other) => normalizeName(other.name) === normalizeName(each.name))) continue;
        result.push({ name: each.name, score: each.score });
        if (result.length >= limit) break;
    }

    return result;
}

const WORD = /[\p{L}][\p{L}'-]*/gu;

/**
 * The repaired sentence and what was repaired.
 *
 * @param {string} text the transcript
 * @param {object} vocabulary `buildVocabulary`
 * @param {object} [options]
 * @param {object} [options.decisions] the user's decisions { id: 'accept' | 'revert' | name }
 * @param {string} [options.id] id of the sentence (the corrections' ids start with it)
 * @param {string[]} [options.units]
 * @returns {{ text: string, marks: object[], corrections: object[] }} `marks`: { start, end, heard } of the uncertain
 *   words of the original text; `corrections`: { id, heard, meant, alternatives, confidence, review, decision, applied, source }
 */
export function repairText(text, vocabulary, { decisions = {}, id = 's', units = [] } = {}) {
    const original = String(text ?? '');
    const nameWords = new Set(parseItems(original, units).flatMap((item) => item.name.split(/\s+/).map(lower)));
    const tokens = [...original.matchAll(WORD)].map((match) => ({ word: match[0], start: match.index, end: match.index + match[0].length }));
    const corrections = [];
    const marks = [];
    for (let index = 0; index < tokens.length; index++) {
        const token = tokens[index];
        if (!nameWords.has(lower(token.word))) continue;
        const spelling = spellingOf(token.word, vocabulary);
        let span = [token];
        let found;
        if (spelling && !vocabulary.own.has(normalizeName(token.word))) {
            found = [{ name: spelling, score: SPELLING_SCORE }];
        } else {
            if (knownWord(token.word, vocabulary, units)) continue;
            found = candidates(token.word, vocabulary);
            // Two words that are one product: «Eispock Spätzle» → «Eierspätzle» (this word unknown, the next a name
            // word that is the compound's head).
            const next = tokens[index + 1];
            if (next && nameWords.has(lower(next.word)) && /^\s*$/.test(original.slice(token.end, next.start))) {
                const joined = candidates(`${token.word}${next.word}`, vocabulary, { words: 2 });
                const head = trimEnding(dialectFold(next.word));
                if (joined.length && dialectFold(joined[0].name).length >= 7
                    && (joined[0].score > (found[0]?.score ?? 0) || (head.length >= 4 && dialectFold(joined[0].name).includes(head) && joined[0].score >= (found[0]?.score ?? 0) - 0.1))) {
                    span = [token, next];
                    found = joined;
                }
            }
            const initial = token.start === 0 || /[,;.!?]\s*$/.test(original.slice(0, token.start));
            if (!initial && token.word === token.word.toLowerCase()) found = found.filter((each) => each.score >= LOWER_CASE_AT);
        }
        // A weak tie of two names is no guess (a new product, e.g. «Tahini»): left as said.
        if (found.length > 1 && found[0].score < 0.72 && found[0].score - found[1].score <= AMBIGUOUS_GAP) continue;
        if (!found.length) continue;
        const heard = original.slice(span[0].start, span[span.length - 1].end);
        const correctionId = `${id}:${normalizeName(heard)}`;
        const best = found[0];
        const alternatives = found.filter((each) => best.score - each.score <= AMBIGUOUS_GAP).map((each) => each.name);
        const decision = decisions[correctionId] ?? null;
        const applied = decision === REVERT ? heard : decision && decision !== ACCEPT ? decision : best.name;
        corrections.push({
            id: correctionId, heard, meant: best.name, alternatives: alternatives.length > 1 ? alternatives : [], confidence: best.score,
            review: !decision && (best.score < SURE_AT || alternatives.length > 1), decision, applied, source: 'local',
            start: span[0].start, end: span[span.length - 1].end,
        });
        marks.push({ start: span[0].start, end: span[span.length - 1].end, heard, meant: best.name });
        index += span.length - 1;
    }
    let repaired = '';
    let at = 0;
    for (const correction of corrections) {
        repaired += original.slice(at, correction.start) + correction.applied;
        at = correction.end;
    }
    repaired += original.slice(at);

    return { text: joinLoneUnits(repaired, units), marks, corrections };
}

/**
 * A unit said alone before the product, cut by the recognition's commas («Eier, Tube, Senf.») → one item of one unit
 * («Eier, 1 Tube Senf.»).
 */
export function joinLoneUnits(text, units = []) {
    return String(text ?? '').replace(/(?<=^|[,;]\s*)(\p{L}+)[,.]\s+(?=\p{L})/gu, (whole, word) => (unitWord(word, units) ? `1 ${word} ` : whole));
}

/** The text of a sentence in parts for the «Erkannt» list: [{ text, mark }] (`mark`: the uncertain word's suggestion). */
export function transcriptSegments(text, marks = []) {
    const segments = [];
    let at = 0;
    for (const mark of [...marks].sort((a, b) => a.start - b.start)) {
        if (mark.start < at) continue;
        if (mark.start > at) segments.push({ text: text.slice(at, mark.start), mark: null });
        segments.push({ text: text.slice(mark.start, mark.end), mark });
        at = mark.end;
    }
    if (at < text.length) segments.push({ text: text.slice(at), mark: null });

    return segments;
}

/**
 * The sentences of a session repaired: [{ ...sentence, text: repaired, said: original, marks }] and all corrections.
 */
export function repairSentences(sentences, vocabulary, { decisions = {}, units = [] } = {}) {
    const corrections = [];
    const repaired = (sentences ?? []).map((sentence) => {
        const result = repairText(sentence.text, vocabulary, { decisions, id: sentence.id, units });
        corrections.push(...result.corrections.map((correction) => ({ ...correction, sentence: sentence.id })));

        return { ...sentence, text: result.text, said: sentence.text, marks: result.marks };
    });

    return { sentences: repaired, corrections };
}

/** The correction a parsed product came from: one of its sentences (`from`) whose applied name is part of its name. */
export function correctionOf(entry, corrections) {
    const name = normalizeName(entry?.name);

    return (corrections ?? []).find((correction) => (entry.from ?? []).includes(correction.sentence) && name.includes(normalizeName(correction.applied))) ?? null;
}

/**
 * Names for the interpretation (`vocabulary`, at most `limit`): the local guesses first, then the scope's items, the
 * user's own products, the synonyms' main names, the standard products.
 */
export function vocabularyNames({ guesses = [], items = [], own = [], products = [], limit = 200 }) {
    const names = [];
    const seen = new Set();
    for (const name of [...guesses, ...items, ...own, ...VOCABULARY.synonyms.map((group) => group[0]), ...products]) {
        const clean = String(name ?? '').trim().slice(0, 120);
        const key = normalizeName(clean);
        if (clean.length < 2 || seen.has(key)) continue;
        seen.add(key);
        names.push(clean);
        if (names.length >= limit) break;
    }

    return names;
}

/**
 * Names of `names` that may be meant in the texts (cheap: a word of the texts and the name start with the same letter
 * and are about as long, or end alike, after folding), for the interpretation's vocabulary.
 */
export function relatedNames(texts, names, limit = 80) {
    const words = new Set();
    for (const text of texts ?? []) for (const match of String(text).matchAll(WORD)) if (match[0].length >= 3) words.add(dialectFold(match[0]));
    const result = [];
    for (const name of names ?? []) {
        const folded = dialectFold(name);
        if ([...words].some((word) => (word[0] === folded[0] && Math.abs(word.length - folded.length) <= 2) || word.slice(-3) === folded.slice(-3))) result.push(name);
        if (result.length >= limit) break;
    }

    return result;
}

/** Short pantry words for the transcription's hints (after the target's names): the synonyms' names. */
export function hintWords() {
    return VOCABULARY.synonyms.flatMap((group) => group.slice(0, 2));
}

/**
 * A correction of the AI (`operations[].correction` of POST /voice/interpret) for the session: an id of its first
 * sentence and the heard words, the local repair's other candidates for the same words as alternatives.
 */
export function aiCorrection(correction, sentenceId, guesses = []) {
    const heard = String(correction.heard ?? '').trim();
    const guess = guesses.find((each) => each.heard.toLowerCase() === heard.toLowerCase());
    const alternatives = guess && [guess.meant, ...guess.alternatives].some((name) => name.toLowerCase() === String(correction.meant).toLowerCase())
        ? [...new Set([correction.meant, guess.meant, ...guess.alternatives])].filter((name) => guess.alternatives.length > 1 || name === correction.meant)
        : [];

    return {
        id: `${sentenceId}:${heard.toLowerCase()}`, heard, meant: String(correction.meant ?? ''), confidence: Number(correction.confidence ?? 0.5),
        alternatives: alternatives.length > 1 ? alternatives : [], source: 'ai',
    };
}
