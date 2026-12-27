// Voice input, the local preview (package 2, no AI): the sentences of the session read by the quick add parser
// (item-phrase.js) and compared with the items of the target list or place. Every row is one product:
// - «neu»: not open there → a new item (name, amount, unit, note);
// - «mehr»: open there and the units fit (`mergedAmount`) → the amount grows (no amount counts as one);
// - «wieder da» (places): used up there → opened again with the said amount (else its old one);
// - «entfällt» (places): «keine Milch mehr» and Milch is open there → used up;
// - «unverändert»: nothing to do («keine Milch» on a shopping list, or not there).
// Names said twice add up (`mergeEntries`). Rows can be unticked and edited (session choices/edits). The writes
// (`previewWrites`) go through `applyInventory` (scanner/inventory.js): all or nothing, one undo.
// Before reading, the transcript repair (repair.js, `voiceEntries`) replaces implausible words by the user's vocabulary
// («Sanft» → «Senf»); a row that came from a correction carries it (`row.correction`: the chip «Sanft → Senf?»), unsure
// ones are unticked («bitte prüfen»). Pure, tests tests/js/voice-preview.test.js. The Vorrat's modes with the AI interpretation: pantry-diff.js (package 3).

import { mergedAmount, normalizeName, sameName } from '../helpers.js';
import { inversePatch } from '../scanner/pantry-scan.js';
import { parseItems } from '../item-phrase.js';
import { ACCEPT, correctionOf, repairSentences, REVERT, SURE_AT } from './repair.js';

export const rowKey = (name) => `n:${normalizeName(name)}`;

/** An entry with the user's edit of its row: name, amount, unit and the note (older edits without one: as said). */
export function editedEntry(original, edit) {
    if (!edit) return original;
    const note = edit.note !== undefined ? edit.note : (edit.amount !== null ? null : original.note);

    return { ...original, name: edit.name || original.name, amount: edit.amount, unit: edit.unit, note: note ?? null };
}

/**
 * The note of a change to an existing item (Notiz): a said note the item does not have yet is added to its note,
 * nothing changes without one. Returns the patch with `note` when it changes.
 */
export function withNote(patch, note, item) {
    const said = String(note ?? '').trim();
    if (!said || !item) return patch;
    const current = String(item.note ?? '').trim();
    if (current.split(',').map((part) => normalizeName(part)).includes(normalizeName(said))) return patch;

    return { ...patch, note: (current ? `${current}, ${said}` : said).slice(0, 255) };
}

/**
 * The products said in the sentences, merged by name: { key, name, amount, unit, note, none, from: [sentence ids] }.
 * The same name twice adds up when the units fit (else the later amount wins); «keine X» after «X» cancels it.
 */
export function mergeEntries(sentences, units = [], known = []) {
    const entries = [];
    for (const sentence of sentences ?? []) {
        for (const parsed of parseItems(sentence.text, units, { known, capitalize: true })) {
            const existing = entries.find((entry) => sameName(entry.name, parsed.name));
            if (!existing) {
                entries.push({ key: rowKey(parsed.name), ...parsed, from: [sentence.id] });
                continue;
            }
            existing.from = [...new Set([...existing.from, sentence.id])];
            if (parsed.none) {
                Object.assign(existing, { amount: null, unit: null, note: null, none: true });
            } else if (existing.none) {
                Object.assign(existing, { amount: parsed.amount, unit: parsed.unit, note: parsed.note, none: false });
            } else if (parsed.amount !== null || existing.amount !== null) {
                const merged = mergedAmount(existing, parsed);
                if (merged !== null) existing.amount = merged;
                else Object.assign(existing, { amount: parsed.amount, unit: parsed.unit });
                existing.unit ??= parsed.unit;
            }
            if (parsed.note && !existing.none) existing.note = existing.note ? `${existing.note}, ${parsed.note}` : parsed.note;
        }
    }

    return entries;
}

/**
 * The entries of the sentences after the transcript repair (repair.js, `vocabulary` of `buildVocabulary`; none = as
 * said): each entry with the `correction` its name came from, and the uncertain words per sentence for «Erkannt».
 *
 * @returns {{ entries: object[], marks: Object<string, object[]> }}
 */
export function voiceEntries({ sentences, units = [], known = [], vocabulary = null, decisions = {} }) {
    if (!vocabulary) return { entries: mergeEntries(sentences, units, known), marks: {} };
    const repaired = repairSentences(sentences, vocabulary, { decisions, units });
    const entries = mergeEntries(repaired.sentences, units, known).map((entry) => {
        const correction = correctionOf(entry, repaired.corrections);

        return correction ? { ...entry, correction } : entry;
    });

    return { entries, marks: Object.fromEntries(repaired.sentences.map((sentence) => [sentence.id, sentence.marks])) };
}

/**
 * The correction of a row as the sheet shows it: { ...correction, decision, applied, review } or null. `review`: not
 * decided yet and unsure (below SURE_AT, several candidates, or a name the AI could not map: `uncertain`).
 */
export function rowCorrection(correction, { decision = null, uncertain = false, applied = null } = {}) {
    if (!correction) return uncertain && !decision ? { id: null, heard: null, meant: null, alternatives: [], review: true, decision: null, applied } : null;
    const name = applied ?? (decision === REVERT ? correction.heard : decision && decision !== ACCEPT ? decision : correction.meant);

    return {
        ...correction,
        decision,
        applied: name,
        review: !decision && (uncertain || Number(correction.confidence) < SURE_AT || (correction.alternatives ?? []).length > 1),
    };
}

/**
 * Rows of the preview for one list or place.
 *
 * @param {object} options
 * @param {object[]} options.entries `mergeEntries`
 * @param {object[]} options.items items of the target (open and done)
 * @param {string} options.listId the target list/place
 * @param {boolean} [options.pantry] the target is a place (used up items, «entfällt»)
 * @param {object} [options.choices] session choices { key: { selected } }
 * @param {object} [options.edits] session edits { key: { name, amount, unit, note } }
 */
export function previewRows({ entries, items, listId, pantry = false, choices = {}, edits = {} }) {
    const own = (items ?? []).filter((item) => item.shopping_list_id === listId);

    return (entries ?? []).map((original) => {
        const edit = edits[original.key];
        const entry = editedEntry(original, edit);
        const open = own.find((item) => !item.done && sameName(item.name, entry.name)) ?? null;
        const used = pantry ? own.find((item) => item.done && sameName(item.name, entry.name)) ?? null : null;
        const correction = edit ? null : rowCorrection(original.correction, { decision: original.correction?.decision ?? null, applied: original.correction?.applied ?? null });
        const base = { key: original.key, name: entry.name, amount: entry.amount ?? null, unit: entry.unit ?? null, note: entry.note ?? null, edited: Boolean(edit), from: original.from, correction, review: Boolean(correction?.review) };
        let row;
        if (entry.none) {
            row = pantry && open
                ? { ...base, change: 'gone', item: open, patch: { done: true } }
                : { ...base, change: 'same', item: open ?? used };
        } else if (open) {
            const merged = mergedAmount(open, entry);
            row = merged !== null
                ? { ...base, change: 'more', item: open, patch: withNote({ amount: merged, unit: open.unit ?? entry.unit ?? null }, entry.note, open), result: { amount: merged, unit: open.unit ?? entry.unit ?? null } }
                : { ...base, change: 'new', item: null, fields: fieldsOf(entry), mismatch: open };
        } else if (used) {
            const patch = withNote(entry.amount !== null ? { done: false, amount: entry.amount, unit: entry.unit ?? null } : { done: false }, entry.note, used);
            row = { ...base, change: 'reopen', item: used, patch, result: { amount: patch.amount ?? used.amount, unit: 'unit' in patch ? patch.unit : used.unit } };
        } else {
            row = { ...base, change: 'new', item: null, fields: fieldsOf(entry) };
        }
        if (row.patch) row.before = inversePatch(row.item, row.patch);
        // Unsure corrections are unticked until the user confirms them («bitte prüfen»).
        row.selected = row.change === 'same' ? false : (choices[original.key]?.selected ?? !row.review);

        return row;
    });
}

function fieldsOf(entry) {
    const fields = { name: entry.name, amount: entry.amount ?? null, unit: entry.unit ?? null };
    if (entry.note) fields.note = entry.note;

    return fields;
}

/** Counts of the ticked rows for «Übernehmen (5 neu · 3 geändert · 0 entfallen)». */
export function previewSummary(rows) {
    const ticked = (rows ?? []).filter((row) => row.selected);

    return {
        added: ticked.filter((row) => row.change === 'new').length,
        changed: ticked.filter((row) => ['more', 'reopen', 'less', 'set'].includes(row.change)).length,
        removed: ticked.filter((row) => row.change === 'gone').length,
        total: ticked.filter((row) => row.change !== 'same').length,
    };
}

/** What «Übernehmen» writes (the shape of `inventoryWrites`, for `applyInventory`). */
export function previewWrites(rows, listId) {
    const updates = [];
    const adds = [];
    for (const row of rows ?? []) {
        if (!row.selected || row.change === 'same') continue;
        if (row.change === 'new') adds.push({ placeId: listId, fields: row.fields });
        else if (row.item && row.patch) updates.push({ id: row.item.id, patch: row.patch, before: row.before, kind: row.change });
    }

    return { updates, adds, restock: [] };
}

/**
 * Names for the transcription's context (Mistral `context_bias`, OpenAI `keywords`): the items of the target, then the
 * lists/places, units and `extra` (pantry words of voice-vocabulary.json, repair.js `hintWords`); short, unique, at most
 * `limit`.
 */
export function contextNames({ items = [], lists = [], units = [], extra = [], limit = 100 }) {
    const names = [];
    const seen = new Set();
    for (const name of [...items.map((item) => item.name), ...lists.map((list) => list.name), ...units, ...extra]) {
        const clean = String(name ?? '').trim().slice(0, 100);
        const key = normalizeName(clean);
        if (!clean || seen.has(key) || clean.length < 2) continue;
        seen.add(key);
        names.push(clean);
        if (names.length >= limit) break;
    }

    return names;
}
