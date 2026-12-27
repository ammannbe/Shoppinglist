// Voice input, what each part of a spoken product is (Benjamin 2026-12-27: «Was ist ein Kommentar und was nicht. Was
// sind neue/bestehende Einheiten»): the product name, the quantity and unit (item-phrase.js), and what goes into the
// item's Notiz: descriptors that are no part of the name («Bio Eier», «Milch ohne Laktose», «Fleisch vom Metzger»,
// «Glace im Tiefkühler»; database/data/voice-vocabulary.json `descriptors`). A known name containing a descriptor (an
// item or product «Bio Eier») keeps it. Units: known (the app's and the user's units, also spoken forms like
// «Packungen» → «Pck.») or new (never created silently: the preview asks «als neue Einheit anlegen» or offers the
// nearest known unit). Pure, tests tests/js/voice-intelligence.test.js.

import VOCABULARY from '../../../database/data/voice-vocabulary.json';
import { normalizeName, sameName } from '../helpers.js';
import { unitWord } from '../item-phrase.js';

export { addsUp } from '../item-phrase.js';

const fold = (word) => normalizeName(word).replace(/ß/g, 'ss');
const WORDS = new Set((VOCABULARY.descriptors?.words ?? []).map(fold));
const PHRASES = (VOCABULARY.descriptors?.phrases ?? []).map((phrase) => fold(phrase).split(' ')).sort((a, b) => b.length - a.length);

const capital = (name) => (name ? name[0].toLocaleUpperCase('de-CH') + name.slice(1) : name);

/**
 * The name without its descriptors, and the descriptors as the note: «Bio Eier aus dem Tessin» → { name: «Eier», note:
 * «Bio, aus dem Tessin» }. `known`: names that stay as they are (items, products). A name that would be empty stays.
 *
 * @param {string} name
 * @param {{ known?: string[], note?: string|null }} [options] `note`: a note already there (kept first)
 * @returns {{ name: string, note: string|null }}
 */
export function splitDescriptors(name, { known = [], note = null } = {}) {
    const text = String(name ?? '').trim();
    const keep = { name: text, note: note ?? null };
    if (!text || known.some((each) => sameName(each, text))) return keep;
    // «Bio-Milch»: a descriptor joined by a hyphen counts like a word.
    const words = text.replace(/^([\p{L}]+)-(?=\p{L})/u, (whole, first) => (WORDS.has(fold(first)) ? `${first} ` : whole)).split(/\s+/);
    const lead = [];
    while (words.length > 1 && WORDS.has(fold(words[0]))) lead.push(words.shift());
    let trailing = [];
    for (let index = 1; index < words.length; index++) {
        const rest = words.slice(index).map(fold);
        if (PHRASES.some((phrase) => phrase.length < rest.length && phrase.every((word, offset) => rest[offset] === word))) {
            trailing = words.splice(index);
            break;
        }
    }
    // Trailing descriptor words («Milch laktosefrei»).
    while (words.length > 1 && WORDS.has(fold(words[words.length - 1]))) trailing.unshift(words.pop());
    if (!lead.length && !trailing.length) return keep;
    const rest = words.join(' ');
    if (rest) {
        const parts = [note, lead.join(' '), trailing.join(' ')].map((part) => String(part ?? '').trim()).filter(Boolean);

        return { name: capital(rest), note: parts.length ? parts.join(', ').slice(0, 255) : null };
    }

    return keep;
}

/** Edit distance of two short folded words (units). */
function distance(a, b) {
    const row = Array.from({ length: b.length + 1 }, (_, index) => index);
    for (let i = 1; i <= a.length; i++) {
        let previous = row[0];
        row[0] = i;
        for (let j = 1; j <= b.length; j++) {
            const current = row[j];
            row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
            previous = current;
        }
    }

    return row[b.length];
}

const unitKey = (unit) => fold(unit).replace(/\.$/, '');

/**
 * Whether a spoken unit is one the app knows: { status: 'known', unit } (the user's or the app's unit it stands for,
 * spoken forms included), { status: 'new', unit, suggestion } (not in the list; `suggestion` = the nearest known unit
 * or null), or null without a unit. Pieces («Stück») count as known.
 *
 * @param {string|null} unit
 * @param {string[]} units the app's units and the user's own (`unitNames`)
 */
export function unitStatus(unit, units = []) {
    const said = String(unit ?? '').trim();
    if (!said) return null;
    const mapped = unitWord(said, units);
    const known = units.find((each) => unitKey(each) === unitKey(mapped ?? said));
    if (known) return { status: 'known', unit: known };
    const key = unitKey(said);
    // The nearest known unit: a spoken form of the same group (`unitWord` gave its canonical one), else a similar spelling.
    let suggestion = mapped && units.find((each) => unitKey(each) === unitKey(mapped)) ? mapped : null;
    if (!suggestion) {
        const scored = units
            .map((each) => ({ unit: each, score: distance(key, unitKey(each)) }))
            .filter(({ unit: each, score }) => score <= Math.max(1, Math.floor(unitKey(each).length / 3)) || (key.length >= 3 && unitKey(each).startsWith(key.slice(0, 3))))
            .sort((a, b) => a.score - b.score);
        suggestion = scored[0]?.unit ?? null;
    }

    return { status: 'new', unit: mapped ?? said, suggestion };
}
