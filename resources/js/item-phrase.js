// Quick add in words (voice input, package 1): reads what people say or dictate into the quick add composer, in
// Standard German and the most common Swiss German forms, without AI and offline. Pure, tested in
// tests/js/item-phrase.test.js.
//
// - Amounts: digits as before («2 l Milch», «1,5 kg Äpfel», «500g Mehl»), fractions («1/2 kg», «½ l»), number words
//   («drei Eier», «zweiundzwanzig», «hundertfünfzig Gramm», «zwei Komma fünf Liter»), halves («ein halbes Kilo
//   Mehl», «anderthalb Liter», «zweieinhalb»), quarters («ein Viertel», «drei Viertel»), dozens («zwei Dutzend» = 24,
//   «ein halbes Dutzend» = 6), «zweimal», «2x», Swiss forms («es halbs Kilo», «zwöi», «drü», «föif»).
// - Units in words: «Packung/Packungen», «Dose», «Bund», «Stück», «Liter/l/dl», «Kilo/kg», «Gramm/g», «Flasche»,
//   «Glas», «Becher», «Tube» … map to the unit the user already has (e.g. «Pck.», «Stk.», «Fl.»), else a short canonical one;
//   «Pfund» becomes 500 g.
// - Vague amounts («ein paar», «etwas», «es bitzeli», «eine Handvoll») go to the note, like `pantryItemsToSave`.
// - «kein/keine …» is marked `none` (the voice input reads it as used up; the composer adds the name as usual).
// - Enumerations («Eier, Milch und zwei Packungen Pasta») are several items (`parseItems`); commas between digits
//   («1,5 kg») and names the user knows with «und» («Salz und Pfeffer» as one product) are kept together.
//
// Typed input keeps its meaning: every entry `parseItemInput` (helpers.js) reads stays the same (tests compare both).

import { sameName } from './helpers.js';

// Unit groups: [canonical, forms (lowercase, without a trailing dot)]. The user's own unit of a group wins.
const UNIT_GROUPS = [
    ['g', ['g', 'gr', 'gramm', 'grams', 'gram']],
    ['kg', ['kg', 'kilo', 'kilos', 'kilogramm', 'chilo', 'chilos']],
    ['l', ['l', 'liter', 'litern', 'lt', 'ltr', 'liiter']],
    ['dl', ['dl', 'deziliter', 'dezi', 'deci']],
    ['cl', ['cl', 'zentiliter', 'centiliter']],
    ['ml', ['ml', 'milliliter']],
    ['Stk.', ['stk', 'stück', 'stücke', 'stueck', 'stuck', 'stücki', 'stückli', 'st']],
    ['Pck.', ['pck', 'packung', 'packungen', 'pack', 'packs', 'päckchen', 'päckli', 'packli', 'packig', 'packige', 'pkg', 'paket', 'pakete', 'päckle']],
    ['Fl.', ['fl', 'flasche', 'flaschen', 'fläschli', 'flasch', 'fläsche']],
    ['Dose', ['dose', 'dosen', 'büchse', 'büchsen', 'dösli', 'büchsli']],
    ['Bund', ['bund', 'bünde', 'bündel', 'büschel', 'bündeli']],
    ['Glas', ['glas', 'gläser', 'glässli', 'gläsli', 'glesli']],
    ['Becher', ['becher', 'becherli']],
    ['Tube', ['tube', 'tuben', 'tübli', 'tüebli']],
    ['Beutel', ['beutel', 'tüte', 'tüten', 'sack', 'säcke', 'säckli', 'tüütli', 'sackerl']],
    ['Tafel', ['tafel', 'tafeln', 'täfeli']],
    ['Kopf', ['kopf', 'köpfe', 'chopf']],
    ['Scheibe', ['scheibe', 'scheiben', 'tranche', 'tranchen']],
    ['Rolle', ['rolle', 'rollen']],
    ['Schale', ['schale', 'schalen', 'schälchen', 'schäli']],
    ['Körbli', ['körbli', 'körbchen', 'chörbli', 'körbe', 'korb']],
    ['Netz', ['netz', 'netze']],
    ['Kiste', ['kiste', 'kisten', 'harass', 'harasse', 'karton', 'kartons']],
    ['EL', ['el', 'esslöffel']],
    ['TL', ['tl', 'teelöffel']],
    ['Prise', ['prise', 'prisen']],
];
const UNIT_FORMS = new Map(UNIT_GROUPS.flatMap(([canonical, forms]) => forms.map((form) => [form, canonical])));
const POUND = new Set(['pfund', 'pfünd']);
const DOZEN = new Set(['dutzend', 'dotzend']);

// Number words (lowercase, ß as ss). Swiss German forms included.
const NUMBERS = {
    null: 0, eins: 1, ein: 1, zwei: 2, zwo: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10,
    elf: 11, zwölf: 12, dreizehn: 13, vierzehn: 14, fünfzehn: 15, sechzehn: 16, siebzehn: 17, achtzehn: 18, neunzehn: 19,
    zwanzig: 20, dreissig: 30, vierzig: 40, fünfzig: 50, sechzig: 60, siebzig: 70, achtzig: 80, neunzig: 90,
    zwöi: 2, zwoi: 2, zwee: 2, drü: 3, drüü: 3, föif: 5, füf: 5, foif: 5, sächs: 6, sächsi: 6, sibe: 7, siebe: 7, sibni: 7,
    achti: 8, nün: 9, nüün: 9, nüni: 9, zäh: 10, zäni: 10, elfi: 11, zwölfi: 12, zwänzg: 20, zwänzig: 20, drissg: 30, drissig: 30,
    vierzg: 40, füfzg: 50, föifzg: 50, hundert: 100, hundred: 100, tausend: 1000,
};
// Articles that mean one («eine Gurke», Swiss «es», «e», «en»).
const ARTICLES = new Set(['ein', 'eine', 'einen', 'einem', 'einer', 'eins', 'es', 'e', 'en', 'ä', 'äs', 'a']);
const HALF = new Set(['halb', 'halbe', 'halber', 'halbes', 'halben', 'halbs', 'halbi', 'halbä']);
const QUARTER = { viertel: 0.25, drittel: 1 / 3 };
const NEGATIONS = new Set(['kein', 'keine', 'keinen', 'keiner', 'keins', 'kei', 'keini', 'keis', 'nüt', 'nichts']);
// Vague amounts: kept as the note («ein paar Eier» → Eier, note «ein paar»).
const VAGUE_PHRASES = [
    ['ein', 'paar'], ['es', 'paar'], ['e', 'paar'], ['ä', 'paar'], ['ein', 'bisschen'], ['ein', 'wenig'], ['e', 'chli'], ['es', 'chli'],
    ['es', 'bitzeli'], ['es', 'bizeli'], ['ä', 'chli'], ['eine', 'handvoll'], ['eine', 'hand', 'voll'], ['e', 'handvoll'], ['es', 'handvoll'],
    ['ein', 'rest'], ['en', 'rest'], ['ä', 'rest'],
    ['paar'], ['einige'], ['etwas'], ['bisschen'], ['chli'], ['bitzeli'], ['viel'], ['viele'], ['wenig'], ['wenige'], ['mehrere'], ['genug'],
    ['reichlich'], ['handvoll'], ['rest'],
];
// Words in front of the item that add nothing («noch zwei Eier», «und Milch», «wir haben drei Eier»).
const LEADING_FILLERS = new Set(['noch', 'auch', 'bitte', 'und', 'dann', 'ausserdem', 'zusätzlich', 'plus', 'nochmal', 'nomal', 'no', 'oh', 'äh', 'ähm', 'also', 'jetzt', 'ok', 'okay', 'dazu', 'derzue']);
// A spoken correction («Zwei Eier, nein, drei Eier»): the next mention replaces the earlier one (voice input).
const CORRECTIONS = new Set(['nein', 'nei', 'nö', 'falsch', 'korrektur', 'sorry', 'quatsch']);
const LEADING_PHRASES = [
    ['ich', 'habe'], ['ich', 'hab'], ['ich', 'han'], ['i', 'ha'], ['wir', 'haben'], ['mir', 'händ'], ['mir', 'hend'], ['mir', 'hei'],
    ['es', 'hat'], ['es', 'het'], ['es', 'hät'], ['hat', 'es'], ['haben', 'wir'], ['es', 'gibt'], ['da', 'sind'], ['da', 'ist'],
    ['wir', 'brauchen'], ['ich', 'brauche'], ['mir', 'bruuche'], ['mir', 'bruched'], ['bitte', 'noch'],
];
const TRAILING_FILLERS = new Set([
    'bitte', 'noch', 'dazu', 'auch', 'mehr', 'da',
    // Verbs at the end of a spoken sentence («zwei Gipfeli gegessen», «es Kilo Rüebli kauft»).
    'gekauft', 'kauft', 'poschtet', 'gebraucht', 'brucht', 'verbraucht', 'aufgebraucht', 'ufbrucht', 'gegessen', 'gässe', 'eingeräumt', 'iigruumt',
]);
const SKIP_AFTER_UNIT = new Set(['von', 'vom', 'voll']);
// Abbreviations that end with a dot inside an item («3 Stk. Äpfel»): no sentence end.
const ABBREVIATIONS = new Set(['stk', 'pck', 'fl', 'st', 'gr', 'ca', 'bzw', 'evtl', 'z', 'b', 'nr', 'pkg', 'el', 'tl', 'ltr', 'lt']);
const MAX_AMOUNT = 100000;

const fold = (word) => String(word ?? '').toLowerCase().replace(/ß/g, 'ss').replace(/[.:]+$/, '');
const unitKey = (unit) => fold(unit).replace(/\.$/, '');
const round = (value) => Math.round(value * 1000) / 1000;

/** A number word of German or Swiss German (also compounds: «einundzwanzig», «zweihundertfünfzig»), else null. */
export function numberWord(word) {
    const key = fold(word);
    if (!key) return null;
    if (key in NUMBERS && key !== 'ein') return NUMBERS[key];
    if (key === 'anderthalb' || key === 'andert­halb') return 1.5;
    if (key === 'dreiviertel') return 0.75;
    if (key.endsWith('einhalb') && key.length > 7) {
        const head = key.slice(0, -7);
        const whole = head === 'ein' ? 1 : numberWord(head);

        return whole === null ? null : whole + 0.5;
    }
    const thousand = key.indexOf('tausend');
    if (thousand > 0 || (thousand === 0 && key.length > 7)) {
        const head = thousand === 0 ? 1 : numberWord(key.slice(0, thousand));
        const tail = key.slice(thousand + 7);
        const rest = tail ? numberWord(tail) : 0;

        return head === null || rest === null ? null : head * 1000 + rest;
    }
    const hundred = key.indexOf('hundert');
    if (hundred > 0 || (hundred === 0 && key.length > 7)) {
        const head = hundred === 0 ? 1 : (key.slice(0, hundred) === 'ein' ? 1 : numberWord(key.slice(0, hundred)));
        const tail = key.slice(hundred + 7).replace(/^und/, '');
        const rest = tail ? numberWord(tail) : 0;

        return head === null || rest === null ? null : head * 100 + rest;
    }
    const and = key.match(/^(.+?)(?:und|e)(zwanzig|dreissig|vierzig|fünfzig|sechzig|siebzig|achtzig|neunzig|zwänzg|drissg|vierzg|füfzg|föifzg)$/);
    if (and) {
        const unit = and[1] === 'ein' ? 1 : numberWord(and[1]);
        if (unit !== null && unit >= 1 && unit <= 9) return unit + NUMBERS[and[2]];
    }

    return null;
}

/** A number in digits: «2», «1,5», «0.5», «1/2», «½», «1½». */
function digits(token) {
    const text = String(token).replace(/[.,]$/, '').replace('¼', '.25').replace('½', '.5').replace('¾', '.75');
    if (/^\d+(?:[.,]\d+)?$/.test(text)) return Number(text.replace(',', '.'));
    if (/^\.\d+$/.test(text)) return Number(`0${text}`);
    const fraction = text.match(/^(\d+)\/(\d+)$/);
    if (fraction && Number(fraction[2]) > 0) return round(Number(fraction[1]) / Number(fraction[2]));

    return null;
}

/**
 * The unit a word stands for: a known unit of the user (case and a trailing dot ignored), else the group of a unit
 * word (the user's own unit of that group, else its canonical form). null when the word is no unit.
 */
export function unitWord(word, units = []) {
    const key = unitKey(word);
    if (!key) return null;
    const known = units.find((unit) => unitKey(unit) === key);
    if (known) return known;
    const canonical = UNIT_FORMS.get(key);
    if (!canonical) return null;
    const forms = UNIT_GROUPS.find(([name]) => name === canonical)[1];

    return units.find((unit) => forms.includes(unitKey(unit)) || unitKey(unit) === unitKey(canonical)) ?? canonical;
}

const startsWith = (tokens, index, phrase) => phrase.every((word, offset) => fold(tokens[index + offset]) === word);

/** Reads an amount at `index`: { value, next, article } or null (`article`: only «ein/eine/es», i.e. one). */
function readAmount(tokens, index) {
    const token = tokens[index];
    if (token === undefined) return null;
    let value = digits(token);
    let next = index + 1;
    let article = false;
    if (value === null) {
        const attached = String(token).match(/^(\d+(?:[.,]\d+)?)(x)$/i);
        if (attached) return { value: Number(attached[1].replace(',', '.')), next, article: false };
        const key = fold(token);
        if (ARTICLES.has(key)) {
            value = 1;
            article = true;
        } else if (HALF.has(key)) {
            value = 0.5;
        } else if (key.endsWith('mal') && key.length > 3 && numberWord(key.slice(0, -3)) !== null) {
            return { value: numberWord(key.slice(0, -3)), next, article: false };
        } else {
            value = numberWord(key);
        }
    } else if (/^\d+$/.test(token) && digits(tokens[next]) !== null && /\//.test(tokens[next])) {
        // «1 1/2»
        value += digits(tokens[next]);
        next++;
    }
    if (value === null) return null;
    // «zwei Komma fünf»
    if (fold(tokens[next]) === 'komma' && tokens[next + 1] !== undefined) {
        const decimal = digits(tokens[next + 1]) ?? numberWord(tokens[next + 1]);
        if (decimal !== null && Number.isInteger(decimal)) {
            value = Number(`${Math.trunc(value)}.${decimal}`);
            next += 2;
            article = false;
        }
    }
    const after = fold(tokens[next]);
    if (article && HALF.has(after)) {
        value = 0.5;
        next++;
        article = false;
    } else if (after === 'einhalb' || (after === 'und' && fold(tokens[next + 1]) === 'einhalb')) {
        value += 0.5;
        next += after === 'und' ? 2 : 1;
        article = false;
    } else if (after in QUARTER) {
        value = round(value * QUARTER[after]);
        next++;
        article = false;
    }
    if (DOZEN.has(fold(tokens[next]))) {
        value *= 12;
        next++;
        article = false;
    }
    if (['x', 'mal', '×'].includes(fold(tokens[next])) && tokens[next + 1] !== undefined) next++;

    return { value: round(value), next, article };
}

/** Removes the words in front that add nothing; keeps at least one word. */
function skipLeading(tokens) {
    let index = 0;
    let moved = true;
    while (moved && index < tokens.length - 1) {
        moved = false;
        for (const phrase of LEADING_PHRASES) {
            if (index + phrase.length < tokens.length && startsWith(tokens, index, phrase)) {
                index += phrase.length;
                moved = true;
            }
        }
        if (index < tokens.length - 1 && LEADING_FILLERS.has(fold(tokens[index]))) {
            index++;
            moved = true;
        }
    }

    return index;
}

function cleanText(input) {
    return String(input ?? '')
        .replace(/[“”„«»"]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/[.!?…]+$/, '')
        .trim();
}

function nameOf(tokens, { capitalize }) {
    const words = [...tokens];
    while (words.length > 1 && TRAILING_FILLERS.has(fold(words[words.length - 1]))) words.pop();
    const name = words.join(' ').trim();

    return capitalize && name ? name[0].toLocaleUpperCase('de-CH') + name.slice(1) : name;
}

/**
 * One item in words: { name, amount, unit, note, none }. `note`: a vague amount («ein paar»), `none`: «keine Milch».
 *
 * @param {string} input
 * @param {string[]} [units] known units (the user's, e.g. «Stk.», «Pck.»)
 * @param {{ capitalize?: boolean }} [options] capital first letter of the name (voice transcripts)
 */
export function parseItemPhrase(input, units = [], { capitalize = false } = {}) {
    // «500g», «2l»: amount and unit written together.
    const text = cleanText(input).replace(/^(\d+(?:[.,]\d+)?)([a-zA-ZäöüÄÖÜ]+\.?)(?=\s|$)/, (whole, number, unit) => (
        unitWord(unit, units) || POUND.has(fold(unit)) ? `${number} ${unit}` : whole));
    const empty = { name: '', amount: null, unit: null, note: null, none: false };
    if (!text) return empty;
    const tokens = text.split(' ');
    let index = skipLeading(tokens);
    let none = false;
    if (index < tokens.length - 1 && NEGATIONS.has(fold(tokens[index]))) {
        none = true;
        index++;
        if (fold(tokens[index]) === 'mehr' && index < tokens.length - 1) index++;
    }
    // Vague amounts («ein paar Eier», «es bitzeli Rahm», «ein paar Dosen Tomaten»): the note.
    if (!none) {
        for (const phrase of VAGUE_PHRASES) {
            if (index + phrase.length < tokens.length && startsWith(tokens, index, phrase)) {
                let end = index + phrase.length;
                if (end < tokens.length - 1 && unitWord(tokens[end], units)) end++;
                const name = nameOf(tokens.slice(end), { capitalize });

                return { ...empty, name, note: tokens.slice(index, end).join(' ').slice(0, 255) };
            }
        }
    }
    const amount = none ? null : readAmount(tokens, index);
    if (!amount || amount.next >= tokens.length) {
        const name = nameOf(tokens.slice(index), { capitalize });

        return { ...empty, name, none };
    }
    let value = amount.value;
    let next = amount.next;
    let unit = null;
    const word = fold(tokens[next]);
    if (next < tokens.length - 1) {
        if (POUND.has(word)) {
            value *= 500;
            unit = unitWord('g', units);
            next++;
        } else {
            unit = unitWord(tokens[next], units);
            if (unit) next++;
        }
        if (unit && next < tokens.length - 1 && SKIP_AFTER_UNIT.has(fold(tokens[next]))) next++;
    }
    if (!(value > 0) || value > MAX_AMOUNT) return { ...empty, name: nameOf(tokens.slice(index), { capitalize }) };

    return { name: nameOf(tokens.slice(next), { capitalize }), amount: round(value), unit, note: null, none: false };
}

// Separators of an enumeration: «,» (not between digits), «;», a new line, «und», «sowie», «plus», «&», «+».
const SEPARATOR = /\s*(?:\n|;|(?<!\d),|,(?!\d)|\s(?:und|sowie|plus|u\.)\s|\s[&+]\s)\s*/i;

/**
 * The parts of an enumeration («Eier, Milch und zwei Packungen Pasta» → three). Names the user knows that contain a
 * separator («Salz und Pfeffer», `known`) stay one part; «Milch- und Rahmprodukte» too. Sentence ends («Drei Eier.
 * Milch.») split as well, except after abbreviations like «Stk.».
 *
 * @param {string} input
 * @param {string[]} [known] product names of the user
 * @returns {string[]}
 */
export function splitItems(input, known = []) {
    let text = String(input ?? '').replace(/\r/g, '');
    const kept = [];
    for (const name of known) {
        if (!name || !SEPARATOR.test(name)) continue;
        const pattern = new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
        text = text.replace(pattern, (match) => {
            kept.push(match);

            return `\u0000${kept.length - 1}\u0000`;
        });
    }
    // A note in brackets («Milch (laktosefrei, Bio)», `bracketNote`) is one part with its item.
    text = text.replace(/\([^()\n]*\)/g, (match) => {
        kept.push(match);

        return `\u0000${kept.length - 1}\u0000`;
    });
    // Sentence ends: a dot (?, !) followed by a space, not after an abbreviation or a number.
    text = text.replace(/([\p{L}\d]+)([.!?…]+)\s+/gu, (whole, word, mark) => (
        mark === '.' && (ABBREVIATIONS.has(word.toLowerCase()) || /^\d+$/.test(word)) ? whole : `${word}\n`));
    const parts = [];
    for (const part of text.split(SEPARATOR)) {
        const restored = part.replace(/\u0000(\d+)\u0000/g, (whole, index) => kept[Number(index)]).trim();
        if (!restored) continue;
        // «Milch- und Rahmprodukte»: the part before ends with a hyphen, keep it together.
        if (parts.length && /-$/.test(parts[parts.length - 1])) parts[parts.length - 1] += ` und ${restored}`;
        else parts.push(restored);
    }

    return parts.filter((part) => cleanText(part));
}

/**
 * Every item of the input (an enumeration gives several): { name, amount, unit, note, none }, items without a name
 * left out. Names named twice stay twice (the caller merges or asks).
 *
 * @param {string} input
 * @param {string[]} [units]
 * @param {{ known?: string[], capitalize?: boolean }} [options]
 */
export function parseItems(input, units = [], { known = [], capitalize = false } = {}) {
    const items = [];
    let fix = false;
    for (const whole of splitItems(input, known)) {
        // «nein», «nein, drei Eier», «nein drei Eier»: a correction, the next mention replaces (flag `fix`).
        const words = cleanText(whole).split(' ');
        let start = 0;
        while (start < words.length && CORRECTIONS.has(fold(words[start]).replace(/[,!]+$/, ''))) start++;
        if (start) fix = true;
        const part = words.slice(start).join(' ');
        if (!part) continue;
        let item = bracketNote(parseItemPhrase(part, units, { capitalize }), known);
        if (!item.name || LEADING_FILLERS.has(fold(item.name)) || fold(item.name) === 'sowie') continue;
        // «noch eine Packung Teigwaren», «… dazu»: adds to an earlier mention (the voice input sums them up).
        if (addsUp(part) && !fix) item = { ...item, more: true };
        if (fix) item = { ...item, fix: true };
        fix = false;
        items.push(item);
    }

    return items;
}

// «noch», «dazu», «zusätzlich» … in front of (or after) a product: this mention adds to an earlier mention of it.
const MORE_LEAD = new Set(['noch', 'no', 'nochmal', 'nomal', 'nochmals', 'zusätzlich', 'plus', 'dazu', 'derzue', 'ausserdem']);
const MORE_TRAIL = new Set(['dazu', 'derzue', 'zusätzlich', 'extra']);

/** Whether a spoken part adds to an earlier mention: «noch eine Packung Teigwaren», «und noch …», «… dazu». */
export function addsUp(text) {
    const words = cleanText(text).split(' ').map((word) => fold(word).replace(/[.,!?]+$/, '')).filter(Boolean);
    if (!words.length) return false;
    const start = words[0] === 'und' ? 1 : 0;

    return MORE_LEAD.has(words[start] ?? '') || MORE_TRAIL.has(words[words.length - 1]);
}

/**
 * A note in brackets at the end of the name: «2 l Milch (laktosefrei)» → Milch, note «laktosefrei» (added to a vague
 * amount's note). A known product with brackets («Spinat (tiefgekühlt)», standard products) keeps its name.
 */
export function bracketNote(item, known = []) {
    const match = /^(.*\S)\s*\(([^()]*)\)$/.exec(item?.name ?? '');
    if (!match || known.some((name) => sameName(name, item.name))) return item;
    const note = [item.note, match[2].trim()].filter(Boolean).join(', ').slice(0, 255);

    return { ...item, name: match[1].trim(), note: note || item.note || null };
}

/** The fields of an item to insert (no `none` flag): { name, amount, unit, note }. */
export function itemFields(parsed) {
    return { name: parsed.name, amount: parsed.amount ?? null, unit: parsed.unit ?? null, note: parsed.note ?? null };
}

/**
 * The part of the quick entry the suggestions search: the last item of an enumeration after its amount and unit
 * («Eier, zwei Packungen Pas» → prefix «Eier, zwei Packungen », query «Pas»). Like `splitItemInput` (helpers.js),
 * which handles a single entry with digits; this one also reads number and unit words.
 *
 * @returns {{ prefix: string, query: string, amount: boolean, unit: boolean }}
 */
export function splitPhraseInput(input, units = []) {
    const text = String(input ?? '');
    let head = '';
    let last = text;
    const match = text.match(/^(.*(?:\n|;|(?<!\d),|,(?!\d)|\s(?:und|sowie|plus)\s)\s*)(.*)$/is);
    if (match) [, head, last] = match;
    const tokens = last.split(/(\s+)/);
    const words = tokens.filter((token) => token.trim());
    if (!words.length) return { prefix: head, query: '', amount: false, unit: false };
    // Typed on after a space: every word may be part of the prefix; otherwise the last word is still being typed.
    const typing = !/\s$/.test(last);
    const limit = typing ? words.length - 1 : words.length;
    const start = Math.min(skipLeading([...words, '']), limit);
    const amount = start < limit ? readAmount(words, start) : null;
    let used = amount ? Math.min(amount.next, limit) : start;
    let unit = false;
    if (amount && used < limit && (unitWord(words[used], units) || POUND.has(fold(words[used])))) {
        used++;
        unit = true;
    }
    // Rebuild the prefix from the original text (keeps its spacing).
    let count = 0;
    let cut = 0;
    for (let index = 0; index < tokens.length && count < used; index++) {
        cut += tokens[index].length;
        if (tokens[index].trim()) count++;
    }
    let prefix = last.slice(0, cut);
    const rest = last.slice(cut);
    const query = rest.trim();
    if (prefix && !/\s$/.test(prefix)) prefix += ' ';

    return { prefix: head + prefix.trimStart(), query, amount: Boolean(amount), unit };
}

/** Whether two parsed items are the same product (for merging an enumeration with itself). */
export function sameItem(a, b) {
    return sameName(a?.name, b?.name);
}
