// Voice input, the session of one device (`VOICE_KEY`, like the Inventur's `shoppinglist.inventory`): what was said
// (final sentences and typed ones), the target (a list or a place; the Vorrat's mode and scope from package 3), the
// choices and edits of the preview and when it started. Kept after every change, so a reload, ✕ or back keep it;
// nothing is written to the lists before «Übernehmen». It belongs to the device's account (`owner` =
// `shoppinglist.owner`): `parseVoiceSession(json, owner)` drops a session of another account, `wipeLocalData` removes
// it with the scan keys (scanner/scan-state.js, prefix `shoppinglist.voice`). Pure, tests tests/js/voice-session.test.js.

export const VOICE_KEY = 'shoppinglist.voice';
/** Hold-to-talk switched on (device only). */
export const VOICE_HOLD_KEY = 'shoppinglist.voice-hold';

const VERSION = 1;
const MAX_SENTENCES = 200;
const MAX_TEXT = 1000;
export const KINDS = ['lists', 'pantry'];
export const MODES = ['add', 'use', 'inventory'];

const text = (value, max = 255) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const OPS = ['set', 'add', 'consume'];
const MAX_ENTRIES = 300;

/** A new, empty session for a list (kind `lists`) or a place (`pantry`; `target` 'all' = «Alle Orte»). */
export function newVoiceSession({ owner = null, kind = 'lists', target = null, mode = 'add', scope = null, now = Date.now() } = {}) {
    return {
        version: VERSION,
        owner: owner || null,
        kind: KINDS.includes(kind) ? kind : 'lists',
        target: target || null,
        mode: MODES.includes(mode) ? mode : 'add',
        scope: scope || null,
        // Vorrat (package 3): the place of new items in «Alle Orte», a category scope, «nicht Genanntes entfernen».
        category: null,
        removal: false,
        sentences: [],
        // Operations accumulated per product (`addOperations`) and the sentences they came from.
        entries: [],
        interpreted: [],
        choices: {},
        edits: {},
        // Decisions on the transcript repair (repair.js): { correction id: 'accept' | 'revert' | the name picked }.
        repairs: {},
        // Decisions on units the app does not know (pantry-diff.js): { folded unit: '__create' | a known unit }.
        units: {},
        started_at: now,
    };
}

/** The stored session or null (none, unreadable, another account). Bad entries are dropped. */
export function parseVoiceSession(json, owner = null) {
    let value;
    try {
        value = typeof json === 'string' ? JSON.parse(json) : json;
    } catch {
        return null;
    }
    if (!value || typeof value !== 'object' || value.version !== VERSION) return null;
    if ((typeof value.owner === 'string' ? value.owner : null) !== (owner || null)) return null;
    const sentences = (Array.isArray(value.sentences) ? value.sentences : [])
        .map((entry) => ({ id: text(entry?.id, 64), text: text(entry?.text, MAX_TEXT), source: entry?.source === 'typed' ? 'typed' : 'voice' }))
        .filter((entry) => entry.id && entry.text)
        .slice(-MAX_SENTENCES);
    const choices = {};
    for (const [key, choice] of Object.entries(value.choices && typeof value.choices === 'object' ? value.choices : {})) {
        if (!choice || typeof choice !== 'object') continue;
        const clean = {};
        if (typeof choice.selected === 'boolean') clean.selected = choice.selected;
        if (text(choice.item, 64)) clean.item = text(choice.item, 64);
        if (Object.keys(clean).length) choices[text(key, 300)] = clean;
    }
    const edits = {};
    for (const [key, edit] of Object.entries(value.edits && typeof value.edits === 'object' ? value.edits : {})) {
        if (!edit || typeof edit !== 'object' || !text(edit.name)) continue;
        const amount = Number(edit.amount);
        edits[text(key, 300)] = {
            name: text(edit.name), amount: edit.amount === null || edit.amount === '' || !(amount > 0) ? null : amount, unit: text(edit.unit, 50) || null,
            // Older sessions have no note in their edits (undefined: the row keeps the said one).
            ...('note' in edit ? { note: text(edit.note) || null } : {}),
        };
    }

    const repairs = {};
    for (const [key, decision] of Object.entries(value.repairs && typeof value.repairs === 'object' ? value.repairs : {})) {
        if (text(key, 300) && text(decision, 120)) repairs[text(key, 300)] = text(decision, 120);
    }

    const units = {};
    for (const [key, decision] of Object.entries(value.units && typeof value.units === 'object' ? value.units : {})) {
        if (text(key, 30) && text(decision, 30)) units[text(key, 30)] = text(decision, 30);
    }

    const ids = new Set(sentences.map((entry) => entry.id));
    const entries = (Array.isArray(value.entries) ? value.entries : [])
        .map(cleanEntry)
        .filter(Boolean)
        .map((entry) => ({ ...entry, from: entry.from.filter((id) => ids.has(id)) }))
        .slice(0, MAX_ENTRIES);

    return {
        ...newVoiceSession({ owner, kind: value.kind, target: text(value.target, 64), mode: value.mode, scope: text(value.scope, 64), now: Number(value.started_at) || Date.now() }),
        category: text(value.category, 64) || null,
        removal: value.removal === true,
        sentences,
        entries,
        interpreted: (Array.isArray(value.interpreted) ? value.interpreted : []).filter((id) => ids.has(id)),
        choices,
        edits,
        repairs,
        units,
    };
}

/** The session with a final sentence (a second final text of the same id replaces it). */
export function addSentence(session, { id, text: said, source = 'voice' }) {
    const clean = text(said, MAX_TEXT);
    if (!clean || !id) return session;
    const sentences = session.sentences.filter((entry) => entry.id !== id);

    return { ...session, sentences: [...sentences, { id, text: clean, source: source === 'typed' ? 'typed' : 'voice' }].slice(-MAX_SENTENCES) };
}

/** Without the sentence and what it said (entries only from it go, others forget it). */
export function removeSentence(session, id) {
    const entries = (session.entries ?? [])
        .map((entry) => ({ ...entry, from: entry.from.filter((each) => each !== id) }))
        .filter((entry) => entry.from.length);

    return { ...session, sentences: session.sentences.filter((entry) => entry.id !== id), entries, interpreted: (session.interpreted ?? []).filter((each) => each !== id) };
}

function cleanEntry(entry) {
    if (!entry || typeof entry !== 'object' || !OPS.includes(entry.op) || !text(entry.name, 120) || !text(entry.key, 300)) return null;
    const amount = Number(entry.amount);

    return {
        key: text(entry.key, 300),
        name: text(entry.name, 120),
        itemId: text(entry.itemId, 64) || null,
        op: entry.op,
        amount: entry.amount === null || entry.amount === undefined || !(amount >= 0) ? null : amount,
        unit: text(entry.unit, 30) || null,
        note: text(entry.note) || null,
        used_up: entry.used_up === true,
        from: (Array.isArray(entry.from) ? entry.from : []).filter((id) => typeof id === 'string'),
        ...cleanCorrection(entry.correction),
        ...(entry.uncertain === true ? { uncertain: true } : {}),
        // How the product was matched (match.js reason) and the amounts that were added up («2 + 1 zusammengezählt»).
        ...(REASONS.includes(entry.match) ? { match: entry.match } : {}),
        ...(cleanParts(entry.parts).length > 1 ? { parts: cleanParts(entry.parts) } : {}),
        ...(entry.separate === true ? { separate: true } : {}),
    };
}

const REASONS = ['exact', 'synonym', 'related', 'model', 'chosen'];

function cleanParts(parts) {
    return (Array.isArray(parts) ? parts : []).slice(0, 20).map((part) => {
        const amount = Number(part?.amount);

        return { amount: part?.amount === null || part?.amount === undefined || !(amount >= 0) ? null : amount, unit: text(part?.unit, 30) || null };
    });
}

/** A correction of the transcript repair kept with an entry (repair.js or the AI's `corrections`). */
function cleanCorrection(correction) {
    if (!correction || typeof correction !== 'object' || !text(correction.id, 300) || !text(correction.heard, 120) || !text(correction.meant, 120)) return {};
    const confidence = Number(correction.confidence);

    return {
        correction: {
            id: text(correction.id, 300),
            heard: text(correction.heard, 120),
            meant: text(correction.meant, 120),
            alternatives: (Array.isArray(correction.alternatives) ? correction.alternatives : []).map((name) => text(name, 120)).filter(Boolean).slice(0, 4),
            confidence: Number.isFinite(confidence) ? Math.max(0, Math.min(1, confidence)) : 0.5,
            source: correction.source === 'ai' ? 'ai' : 'local',
        },
    };
}

/** Two notes as one («Bio» + «Bio, offen» → «Bio, offen»). */
function joinNotes(a, b) {
    const parts = [];
    for (const part of `${a ?? ''},${b ?? ''}`.split(',').map((each) => each.trim()).filter(Boolean)) {
        if (!parts.some((each) => each.toLowerCase() === part.toLowerCase())) parts.push(part);
    }

    return parts.length ? parts.join(', ').slice(0, 255) : null;
}

/** Sentences not interpreted yet (the next request of the batch). */
export function uninterpreted(session) {
    const done = new Set(session?.interpreted ?? []);

    return (session?.sentences ?? []).filter((sentence) => !done.has(sentence.id));
}

/**
 * The session with the operations of some sentences (`ids`), accumulated per product: an item (`itemId`, resolved by
 * the caller from the AI's ref or the local match) or a name (synonyms count as one, `same`). `retract` withdraws the
 * product's entry («nein, vier Eier» = retract + set 4). Adding up (Benjamin 2026-12-27: «2 Packungen Pasta … noch eine
 * Packung Teigwaren» = 3 Packungen Teigwaren): the same `add`/`consume` twice; a `set` and an `add`, a mention marked
 * `more` («noch …», «… dazu») or a second `set` of the same sentences add to it (one inventory sentence naming a
 * product twice); the amounts are kept as `parts` for «2 + 1 zusammengezählt». Units that do not convert stay a
 * separate entry (`separate`: a new item, never a second change of the same item). Another `set` later, or another
 * operation, replaces. The sentences count as interpreted.
 *
 * @param {object} session
 * @param {object[]} operations { op, name, amount, unit, note, used_up, itemId }
 * @param {string[]} ids the sentences these operations are for
 * @param {(a: string, b: string) => boolean} same names of one product (match.js similarName)
 * @param {(entry: object, next: object) => number|null} merge the added amounts in the entry's unit, null when they do not convert
 */
export function addOperations(session, operations, ids, { same = (a, b) => a === b, merge = () => null, keyOf = (name) => name } = {}) {
    const entries = [...(session.entries ?? [])].map((entry) => ({ ...entry, from: [...entry.from] }));
    const find = (op) => entries.findIndex((entry) => (op.itemId && entry.itemId === op.itemId) || (!op.itemId || !entry.itemId ? same(entry.name, op.name) : false));
    for (const op of operations ?? []) {
        const index = find(op);
        if (op.op === 'retract') {
            if (index >= 0) entries.splice(index, 1);
            continue;
        }
        const next = cleanEntry({ ...op, key: keyOf(op.name, op.itemId ?? null), from: ids });
        if (!next) continue;
        if (index < 0) {
            if (entries.length < MAX_ENTRIES) entries.push(next);
            continue;
        }
        const entry = entries[index];
        const from = [...new Set([...entry.from, ...ids])];
        const sameSentences = entry.from.some((id) => ids.includes(id));
        const amounts = !next.used_up && !entry.used_up && next.amount !== null && entry.amount !== null;
        // A spoken correction («nein, drei …», `fix`) replaces, never adds up.
        const sums = amounts && op.fix !== true && ((entry.op === next.op && ['add', 'consume'].includes(next.op))
            || (entry.op === 'set' && (next.op === 'add' || op.more === true || (next.op === 'set' && sameSentences)))
            || (entry.op === 'add' && op.more === true && next.op === 'set'));
        if (sums) {
            const sum = merge(entry, next);
            if (sum !== null) {
                const parts = [...(entry.parts ?? [{ amount: entry.amount, unit: entry.unit }]), { amount: next.amount, unit: next.unit }];
                entries[index] = { ...entry, amount: sum, from, parts, note: joinNotes(entry.note, next.note), itemId: entry.itemId ?? next.itemId ?? null };
            } else if (entries.length < MAX_ENTRIES) {
                // «500 g Teigwaren und zwei Packungen Pasta»: no conversion, a second (new) item.
                entries.splice(index + 1, 0, { ...next, key: `${entry.key}#${next.unit ?? ''}`, itemId: null, separate: true });
                continue;
            }
        } else {
            entries[index] = { ...next, key: entry.key, itemId: next.itemId ?? entry.itemId, from };
        }
        // The same product said again without a repair keeps the earlier one («Sanft» → «Senf», then «noch ein Senf»).
        const correction = entries[index].correction ?? next.correction ?? entry.correction;
        if (correction) entries[index] = { ...entries[index], correction };
    }

    return { ...session, entries, interpreted: [...new Set([...(session.interpreted ?? []), ...ids])] };
}

/** The user's decision on a correction: 'accept', 'revert' or the name of an alternative; null forgets it. */
export function setRepair(session, id, decision) {
    const repairs = { ...(session.repairs ?? {}) };
    if (decision) repairs[id] = String(decision).slice(0, 120);
    else delete repairs[id];

    return { ...session, repairs };
}

/** A decision on a new unit (`key` = pantry-diff.js unitChoiceKey): '__create' or a known unit; null forgets it. */
export function setUnitChoice(session, key, decision) {
    const units = { ...(session.units ?? {}) };
    if (decision) units[text(key, 30)] = text(decision, 30);
    else delete units[text(key, 30)];

    return { ...session, units };
}

export function setRowChoice(session, key, selected) {
    return { ...session, choices: { ...session.choices, [key]: { ...session.choices[key], selected: Boolean(selected) } } };
}

export function setRowEdit(session, key, edit) {
    const edits = { ...session.edits };
    if (edit) edits[key] = { name: text(edit.name) || '', amount: Number(edit.amount) > 0 ? Number(edit.amount) : null, unit: text(edit.unit, 50) || null, note: text(edit.note) || null };
    else delete edits[key];

    return { ...session, edits };
}

/** Whether the session holds anything worth keeping (sentences said or typed). */
export function sessionHasContent(session) {
    return Boolean(session?.sentences?.length);
}
