// Wishes of the week planner as tags (pure, tests/js/wish-tags.test.js). Stored as before (preferences.planner):
// `wishes` = keys of the preset chips (WISHES: vegetarian, quick, no fish, child-friendly) and `wish_text` = the
// own wishes as one string, comma separated («mit Reis, ohne Pilze»). Older values keep working: a free text
// without commas is one tag, cached old clients still read and write the same two fields, and the AI gets the
// same text (`wishesText`). Enter or a comma turns the typed text into a tag; every tag can be removed (✕,
// Backspace in the empty field removes the last one); presets not chosen stay as quick-add pills.

/** Max. length of `wish_text` (PreferenceController, the server's limit). */
export const WISH_TEXT_LIMIT = 500;

/** Max. length of one own wish. */
export const WISH_LIMIT = 100;

const fold = (value) => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase().replace(/\s+/g, ' ');

const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, WISH_LIMIT);

/** Own wishes of a stored `wish_text`: split at commas and line breaks, trimmed, without duplicates. */
export function customWishes(text) {
    const seen = new Set();

    return String(text ?? '').split(/[,\n;]/).map(clean).filter((wish) => {
        const key = fold(wish);
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

/** `wish_text` of own wishes («mit Reis, ohne Pilze»), wishes past the 500 characters are left out. */
export function wishText(wishes) {
    let text = '';
    for (const wish of wishes) {
        const next = text ? `${text}, ${wish}` : wish;
        if (next.length > WISH_TEXT_LIMIT) break;
        text = next;
    }

    return text;
}

/**
 * The tags shown in the field: the chosen presets (in the order of WISHES), then the own wishes.
 *
 * @param {{ wishes: string[], wish_text: string }} state
 * @param {{ key: string, label: string }[]} presets WISHES
 * @param {(label: string) => string} label translation
 * @returns {{ id: string, label: string, key: string|null }[]}
 */
export function wishTags({ wishes = [], wish_text: text = '' }, presets, label = (value) => value) {
    const chosen = presets.filter((preset) => wishes.includes(preset.key)).map((preset) => ({ id: `preset:${preset.key}`, label: label(preset.label), key: preset.key }));
    const own = customWishes(text).map((wish) => ({ id: `own:${fold(wish)}`, label: wish, key: null }));

    return [...chosen, ...own];
}

/** Presets not chosen yet (quick-add pills below the field). */
export function presetsLeft(wishes, presets) {
    return presets.filter((preset) => !(wishes ?? []).includes(preset.key));
}

/**
 * Adds typed wishes (one, or several separated by commas): a text equal to a preset's label or key (accents and
 * case ignored) chooses the preset, a known one is skipped.
 *
 * @returns {{ wishes: string[], wish_text: string }} the new values (the same arrays/strings when nothing changed)
 */
export function addWishes(state, typed, presets, label = (value) => value) {
    let wishes = [...(state.wishes ?? [])];
    const own = customWishes(state.wish_text);
    for (const part of customWishes(typed)) {
        const preset = presets.find((each) => fold(label(each.label)) === fold(part) || fold(each.label) === fold(part) || fold(each.key) === fold(part));
        if (preset) {
            if (!wishes.includes(preset.key)) wishes = [...wishes, preset.key];
            continue;
        }
        if (!own.some((wish) => fold(wish) === fold(part))) own.push(part);
    }

    return { wishes: presets.map((each) => each.key).filter((key) => wishes.includes(key)), wish_text: wishText(own) };
}

/** Removes one tag (`wishTags` entry). */
export function removeWish(state, tag) {
    if (tag.key) return { wishes: (state.wishes ?? []).filter((key) => key !== tag.key), wish_text: state.wish_text ?? '' };

    return { wishes: [...(state.wishes ?? [])], wish_text: wishText(customWishes(state.wish_text).filter((wish) => `own:${fold(wish)}` !== tag.id)) };
}

/** Backspace in the empty field: removes the last tag (the last own wish, else the last chosen preset). */
export function removeLastWish(state, presets) {
    const tags = wishTags(state, presets);

    return tags.length ? removeWish(state, tags[tags.length - 1]) : { wishes: [...(state.wishes ?? [])], wish_text: state.wish_text ?? '' };
}

/**
 * Typing in the field: everything before the last comma becomes tags (`done`), the rest stays in the field.
 * «mit Reis, oh» → { done: 'mit Reis', rest: ' oh' }.
 */
export function splitWishInput(value) {
    const text = String(value ?? '');
    const index = Math.max(text.lastIndexOf(','), text.lastIndexOf(';'));
    if (index < 0) return { done: '', rest: text };

    return { done: text.slice(0, index), rest: text.slice(index + 1).replace(/^\s+/, '') };
}
