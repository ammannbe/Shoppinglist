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

/** A new, empty session for a list (kind `lists`) or a place (`pantry`; `target` 'all' = «Alle Orte»). */
export function newVoiceSession({ owner = null, kind = 'lists', target = null, mode = 'add', scope = null, now = Date.now() } = {}) {
    return {
        version: VERSION,
        owner: owner || null,
        kind: KINDS.includes(kind) ? kind : 'lists',
        target: target || null,
        mode: MODES.includes(mode) ? mode : 'add',
        scope: scope || null,
        sentences: [],
        choices: {},
        edits: {},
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
        if (choice && typeof choice === 'object' && typeof choice.selected === 'boolean') choices[text(key, 300)] = { selected: choice.selected };
    }
    const edits = {};
    for (const [key, edit] of Object.entries(value.edits && typeof value.edits === 'object' ? value.edits : {})) {
        if (!edit || typeof edit !== 'object' || !text(edit.name)) continue;
        const amount = Number(edit.amount);
        edits[text(key, 300)] = { name: text(edit.name), amount: edit.amount === null || edit.amount === '' || !(amount > 0) ? null : amount, unit: text(edit.unit, 50) || null };
    }

    return {
        ...newVoiceSession({ owner, kind: value.kind, target: text(value.target, 64), mode: value.mode, scope: text(value.scope, 64), now: Number(value.started_at) || Date.now() }),
        sentences,
        choices,
        edits,
    };
}

/** The session with a final sentence (a second final text of the same id replaces it). */
export function addSentence(session, { id, text: said, source = 'voice' }) {
    const clean = text(said, MAX_TEXT);
    if (!clean || !id) return session;
    const sentences = session.sentences.filter((entry) => entry.id !== id);

    return { ...session, sentences: [...sentences, { id, text: clean, source: source === 'typed' ? 'typed' : 'voice' }].slice(-MAX_SENTENCES) };
}

export function removeSentence(session, id) {
    return { ...session, sentences: session.sentences.filter((entry) => entry.id !== id) };
}

export function setRowChoice(session, key, selected) {
    return { ...session, choices: { ...session.choices, [key]: { selected: Boolean(selected) } } };
}

export function setRowEdit(session, key, edit) {
    const edits = { ...session.edits };
    if (edit) edits[key] = { name: text(edit.name) || '', amount: Number(edit.amount) > 0 ? Number(edit.amount) : null, unit: text(edit.unit, 50) || null };
    else delete edits[key];

    return { ...session, edits };
}

/** Whether the session holds anything worth keeping (sentences said or typed). */
export function sessionHasContent(session) {
    return Boolean(session?.sentences?.length);
}
