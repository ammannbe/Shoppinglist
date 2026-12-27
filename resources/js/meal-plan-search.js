// The Menüplan's add dialog («Gericht oder Text»): typing filters «Aus «Vorgemerkt»» and «Aus dem Verlauf» live.
// Pure helpers, used by recipe-history.js and tested in tests/js/meal-plan-search.test.js. Everything is local
// (RxDB entries), so it works offline.

const MARKS = /\p{M}/gu;
// German spellings without umlauts («Roesti» finds «Rösti» and the other way round).
const UMLAUTS = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' };

/** One character folded: lower case, accents dropped (or the umlaut spelled out with `german`). */
function foldChar(char, german) {
    const lower = char.toLowerCase();
    if (german && UMLAUTS[lower]) return UMLAUTS[lower];

    return lower.normalize('NFD').replace(MARKS, '');
}

/**
 * The folded text and, for every UTF-16 unit of it, the range of the original character it came from
 * (so a match in the folded text can be highlighted in the original one).
 */
function folded(text, german) {
    let out = '';
    const from = [];
    let index = 0;
    for (const char of String(text ?? '')) {
        const fold = /\s/u.test(char) ? ' ' : foldChar(char, german);
        for (let unit = 0; unit < fold.length; unit++) from.push([index, index + char.length]);
        out += fold;
        index += char.length;
    }

    return { text: out, from };
}

/** The words of a search, folded both ways. */
export function searchWords(query) {
    return String(query ?? '').trim().split(/\s+/u).filter(Boolean)
        .map((word) => ({ plain: folded(word, false).text, german: folded(word, true).text }))
        .filter((word) => word.plain);
}

/**
 * Whether a dish title matches a search: every word is found in the title (anywhere, so also at a word start),
 * case, accents and umlaut spellings ignored. Returns the ranges to highlight in the original title (merged,
 * sorted), `[]` for an empty search, or null without a match.
 *
 * @param {string} title
 * @param {string|{plain: string, german: string}[]} query the search or its `searchWords`
 * @returns {[number, number][]|null}
 */
export function dishMatch(title, query) {
    const words = Array.isArray(query) ? query : searchWords(query);
    if (!words.length) return [];
    const plain = folded(title, false);
    const german = folded(title, true);
    const ranges = [];
    for (const word of words) {
        let hit = null;
        for (const [variant, needle] of [[plain, word.plain], [german, word.german]]) {
            const at = needle ? variant.text.indexOf(needle) : -1;
            if (at >= 0) {
                hit = [variant.from[at][0], variant.from[at + needle.length - 1][1]];
                break;
            }
        }
        if (!hit) return null;
        ranges.push(hit);
    }

    return mergeRanges(ranges);
}

function mergeRanges(ranges) {
    const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const [start, end] of sorted) {
        const last = merged.at(-1);
        if (last && start <= last[1]) last[1] = Math.max(last[1], end);
        else merged.push([start, end]);
    }

    return merged;
}

/** The title cut into parts, the matched ones with `match` (rendered as <mark>). */
export function highlightParts(title, ranges) {
    const text = String(title ?? '');
    const parts = [];
    let index = 0;
    for (const [start, end] of ranges ?? []) {
        if (start > index) parts.push({ text: text.slice(index, start), match: false });
        parts.push({ text: text.slice(start, end), match: true });
        index = end;
    }
    if (index < text.length || !parts.length) parts.push({ text: text.slice(index), match: false });

    return parts;
}

/** Key of a title for «each title once» in the history: spaces, case and accents ignored. */
export function titleKey(title) {
    return folded(String(title ?? '').trim().replace(/\s+/gu, ' '), false).text;
}

/**
 * Rows of the add dialog: the bookmarked entries (moved into the slot) and the history (copied; newest first, each
 * title once, at most `historyLimit`), filtered by the typed text. The order of both lists stays (also while
 * searching); the limit applies to the matches, so a search also finds older dishes. Rows are `{ entry, parts }`.
 * `empty`: a search hides every row although there are some (the dialog then says «Nichts gefunden» and that
 * «Hinzufügen» adds the text).
 *
 * @param {{ saved: object[], history: object[] }} entries
 * @param {string} query the text of «Gericht oder Text»
 */
export function addCandidates({ saved = [], history = [] }, query = '', { historyLimit = 30 } = {}) {
    const words = searchWords(query);
    const rowsOf = (entries) => entries.flatMap((entry) => {
        const ranges = dishMatch(entry.title, words);

        return ranges ? [{ entry, parts: highlightParts(entry.title, ranges) }] : [];
    });
    const seen = new Set();
    const unique = history.filter((entry) => {
        const key = titleKey(entry.title);
        if (seen.has(key)) return false;
        seen.add(key);

        return true;
    });
    const searching = words.length > 0;
    const rows = {
        saved: rowsOf(saved),
        history: rowsOf(unique).slice(0, historyLimit),
    };
    const any = saved.length + unique.length > 0;

    return {
        ...rows,
        searching,
        matches: rows.saved.length + rows.history.length,
        empty: searching && any && !rows.saved.length && !rows.history.length,
    };
}

// ---- «Rezept aus …»: the recipe app searched with «Gericht oder Text» (POST /planner/recipe-search, online)

/** Shortest search sent to the recipe app (the endpoint needs 2–100 characters). */
export const RECIPE_SEARCH_MIN = 2;
/** Pause after the last keystroke before the recipe app is asked. */
export const RECIPE_SEARCH_DELAY = 400;

/** The search sent to the recipe app (trimmed, spaces collapsed, max. 100 characters), or null when too short. */
export function recipeSearchQuery(text) {
    const query = String(text ?? '').trim().replace(/\s+/gu, ' ').slice(0, 100).trim();

    return query.length >= RECIPE_SEARCH_MIN ? query : null;
}

/**
 * Rows of «Rezept aus …»: each found recipe once (by key), in the recipe app's order, the words of the search marked
 * (the recipe app matches the name as a whole, so a hit without a word match stays unmarked). Rows are
 * `{ recipe, parts }`.
 */
export function recipeRows(recipes, query) {
    const words = searchWords(query);
    const seen = new Set();

    return (recipes ?? []).flatMap((recipe) => {
        const key = recipe.key ?? `recipe-${recipe.recipe_id}`;
        if (seen.has(key)) return [];
        seen.add(key);

        return [{ recipe, parts: highlightParts(recipe.name, dishMatch(recipe.name, words) ?? []) }];
    });
}

/**
 * Debounced search of the recipe app: `run(text, enabled)` on every change of the field (and of online/connected);
 * after `delay` ms without a change it calls `request(query, signal)`. A newer search aborts the older request and
 * its late answer is dropped, so only the results of the current text are shown. `onChange` gets the state
 * `{ query, results, searching, error }` (`error` = `message(error)`); `cancel()` stops everything (dialog closed).
 *
 * @param {{ request: (query: string, signal: AbortSignal) => Promise<object[]>, onChange: (state: object) => void,
 *   message?: (error: unknown) => string, delay?: number }} options
 */
export function recipeSearcher({ request, onChange, message = () => '', delay = RECIPE_SEARCH_DELAY }) {
    const idle = () => ({ query: null, results: [], searching: false, error: null });
    let state = idle();
    let timer = null;
    let controller = null;
    let run = 0;

    const set = (changes) => {
        state = { ...state, ...changes };
        onChange(state);
    };
    const stop = () => {
        clearTimeout(timer);
        timer = null;
        controller?.abort();
        controller = null;
        run++;
    };

    return {
        run(text, enabled = true) {
            const query = enabled ? recipeSearchQuery(text) : null;
            if (query === state.query && (state.searching || !state.error)) return;
            stop();
            if (!query) {
                set(idle());

                return;
            }
            // The former results stay until the new ones arrive (no flicker while typing).
            set({ query, searching: true, error: null });
            const current = run;
            timer = setTimeout(async () => {
                timer = null;
                controller = new AbortController();
                const { signal } = controller;
                try {
                    const results = await request(query, signal);
                    if (current === run) set({ results: Array.isArray(results) ? results : [], searching: false });
                } catch (error) {
                    if (current !== run || signal.aborted) return;
                    set({ results: [], searching: false, error: message(error) || null });
                } finally {
                    if (current === run) controller = null;
                }
            }, delay);
        },

        /** Stops a pending search and forgets the last one (the next `run` starts afresh). */
        cancel() {
            stop();
            state = idle();
        },

        get state() {
            return state;
        },
    };
}
