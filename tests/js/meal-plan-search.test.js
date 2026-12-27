import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    addCandidates, dishMatch, highlightParts, RECIPE_SEARCH_DELAY, recipeRows, recipeSearcher, recipeSearchQuery, searchWords, titleKey,
} from '../../resources/js/meal-plan-search.js';

const entry = (id, title) => ({ id, title });
const marked = (row) => row.parts.filter((part) => part.match).map((part) => part.text);

describe('Menüplan add dialog search', () => {
    it('matches every word anywhere in the title, case and accents ignored', () => {
        expect(dishMatch('Crème brûlée', 'creme')).toEqual([[0, 5]]);
        expect(dishMatch('Crème brûlée', 'BRULEE cr')).toEqual([[0, 2], [6, 12]]);
        expect(dishMatch('Spaghetti Carbonara', 'bona')).toEqual([[13, 17]]);
        expect(dishMatch('Spaghetti Carbonara', 'pesto')).toBeNull();
        // Every word must match.
        expect(dishMatch('Spaghetti Carbonara', 'spaghetti pesto')).toBeNull();
    });

    it('finds umlauts typed without them and spelled out', () => {
        expect(dishMatch('Rösti mit Spiegelei', 'rosti')).toEqual([[0, 5]]);
        expect(dishMatch('Rösti mit Spiegelei', 'roesti')).toEqual([[0, 5]]);
        expect(dishMatch('Roesti', 'rösti')).toEqual([[0, 6]]);
        expect(dishMatch('Älplermagronen', 'aelpler')).toEqual([[0, 6]]);
        expect(dishMatch('Älplermagronen', 'alpler')).toEqual([[0, 6]]);
    });

    it('treats an empty or blank search as a match without highlight', () => {
        expect(dishMatch('Müesli', '')).toEqual([]);
        expect(dishMatch('Müesli', '   ')).toEqual([]);
        expect(searchWords(' a  b ').map((word) => word.plain)).toEqual(['a', 'b']);
    });

    it('merges overlapping matches and cuts the title into parts', () => {
        expect(dishMatch('Kartoffelgratin', 'kartoffel toffelg')).toEqual([[0, 10]]);
        expect(highlightParts('Rösti mit Ei', [[0, 5], [10, 12]])).toEqual([
            { text: 'Rösti', match: true }, { text: ' mit ', match: false }, { text: 'Ei', match: true },
        ]);
        expect(highlightParts('Müesli', [])).toEqual([{ text: 'Müesli', match: false }]);
        expect(highlightParts('', [])).toEqual([{ text: '', match: false }]);
    });

    it('keeps the original characters of composed and decomposed accents', () => {
        const decomposed = 'Crème';
        expect(highlightParts(decomposed, dishMatch(decomposed, 'creme'))).toEqual([{ text: decomposed, match: true }]);
    });

    it('keeps the order of both lists when the field is empty', () => {
        const saved = [entry('s1', 'Pizza'), entry('s2', 'Curry')];
        const history = [entry('h1', 'Lasagne'), entry('h2', 'Risotto')];
        const rows = addCandidates({ saved, history }, '');
        expect(rows.saved.map((row) => row.entry.id)).toEqual(['s1', 's2']);
        expect(rows.history.map((row) => row.entry.id)).toEqual(['h1', 'h2']);
        expect(rows).toMatchObject({ searching: false, empty: false, matches: 4 });
        expect(rows.saved[0].parts).toEqual([{ text: 'Pizza', match: false }]);
    });

    it('filters both lists live and keeps their order', () => {
        const saved = [entry('s1', 'Gemüsecurry'), entry('s2', 'Pizza'), entry('s3', 'Curry mit Reis')];
        const history = [entry('h1', 'Thai-Curry'), entry('h2', 'Lasagne')];
        const rows = addCandidates({ saved, history }, 'CURRY');
        expect(rows.saved.map((row) => row.entry.id)).toEqual(['s1', 's3']);
        expect(rows.history.map((row) => row.entry.id)).toEqual(['h1']);
        expect(marked(rows.saved[0])).toEqual(['curry']);
        expect(marked(rows.history[0])).toEqual(['Curry']);
        expect(rows).toMatchObject({ searching: true, empty: false, matches: 3 });
    });

    it('shows each title of the history once, newest first, and searches beyond the limit', () => {
        const history = [entry('h1', 'Pizza'), entry('h2', ' pizza '), entry('h3', 'Pízza'), ...Array.from({ length: 40 }, (_, i) => entry(`x${i}`, `Gericht ${i}`)), entry('old', 'Fondue')];
        expect(addCandidates({ history }, '').history.map((row) => row.entry.id).slice(0, 2)).toEqual(['h1', 'x0']);
        expect(addCandidates({ history }, '').history).toHaveLength(30);
        // «Fondue» is the 42nd unique title: a search still finds it.
        expect(addCandidates({ history }, 'fond').history.map((row) => row.entry.id)).toEqual(['old']);
        expect(addCandidates({ history }, 'fond', { historyLimit: 5 }).history).toHaveLength(1);
        expect(titleKey('  Pízza  Margherita ')).toBe('pizza margherita');
    });

    it('says «nothing found» only when a search hides every row', () => {
        const saved = [entry('s1', 'Pizza')];
        expect(addCandidates({ saved }, 'zzz')).toMatchObject({ searching: true, empty: true, matches: 0 });
        expect(addCandidates({ saved }, '')).toMatchObject({ empty: false });
        // Nothing to filter at all: no empty state (the dialog shows no lists, as before).
        expect(addCandidates({ saved: [], history: [] }, 'zzz')).toMatchObject({ searching: true, empty: false });
    });
});

describe('Menüplan add dialog: «Rezept aus …»', () => {
    afterEach(() => vi.useRealTimers());

    const recipe = (id, name) => ({ key: `recipe-${id}`, recipe_id: id, name });
    const flush = async () => {
        await vi.advanceTimersByTimeAsync(RECIPE_SEARCH_DELAY);
    };

    it('sends 2–100 characters, trimmed and with spaces collapsed', () => {
        expect(recipeSearchQuery('  Lasagne  ')).toBe('Lasagne');
        expect(recipeSearchQuery('Lasagne   al  forno')).toBe('Lasagne al forno');
        expect(recipeSearchQuery(' L ')).toBeNull();
        expect(recipeSearchQuery('')).toBeNull();
        expect(recipeSearchQuery(null)).toBeNull();
        expect(recipeSearchQuery('x'.repeat(150))).toHaveLength(100);
    });

    it('lists each recipe once with the search marked', () => {
        const rows = recipeRows([recipe(1, 'Lasagne Bolognese'), recipe(1, 'Lasagne Bolognese'), recipe(2, 'Gemüselasagne')], 'lasagne');
        expect(rows.map((row) => row.recipe.recipe_id)).toEqual([1, 2]);
        expect(marked(rows[0])).toEqual(['Lasagne']);
        expect(marked(rows[1])).toEqual(['lasagne']);
        // The recipe app matched it as a whole: shown unmarked.
        expect(recipeRows([recipe(3, 'Pasta')], 'lasagne')[0].parts).toEqual([{ text: 'Pasta', match: false }]);
        expect(recipeRows(null, 'x')).toEqual([]);
    });

    it('asks the recipe app once after the pause and shows its recipes', async () => {
        vi.useFakeTimers();
        const request = vi.fn(async () => [recipe(1, 'Lasagne')]);
        const states = [];
        const search = recipeSearcher({ request, onChange: (state) => states.push(state) });

        search.run('La');
        search.run('Lasa');
        search.run('Lasagne');
        expect(request).not.toHaveBeenCalled();
        expect(states.at(-1)).toMatchObject({ query: 'Lasagne', searching: true });
        await flush();
        expect(request).toHaveBeenCalledTimes(1);
        expect(request.mock.calls[0][0]).toBe('Lasagne');
        expect(states.at(-1)).toEqual({ query: 'Lasagne', results: [recipe(1, 'Lasagne')], searching: false, error: null });

        // The same text again (e.g. only the connection changed): no new request.
        search.run('Lasagne ');
        await flush();
        expect(request).toHaveBeenCalledTimes(1);
    });

    it('aborts an older request and drops its late answer', async () => {
        vi.useFakeTimers();
        const pending = [];
        const request = vi.fn((query, signal) => new Promise((resolve) => pending.push({ query, signal, resolve })));
        const states = [];
        const search = recipeSearcher({ request, onChange: (state) => states.push(state) });

        search.run('Lasagne');
        await flush();
        search.run('Lasagne verde');
        expect(pending[0].signal.aborted).toBe(true);
        await flush();
        pending[1].resolve([recipe(2, 'Lasagne verde')]);
        await vi.runAllTimersAsync();
        pending[0].resolve([recipe(1, 'Lasagne')]);
        await vi.runAllTimersAsync();
        expect(states.at(-1)).toMatchObject({ query: 'Lasagne verde', results: [recipe(2, 'Lasagne verde')], searching: false });
    });

    it('does not search offline, without the recipe app or with too short a text', async () => {
        vi.useFakeTimers();
        const request = vi.fn(async () => []);
        const states = [];
        const search = recipeSearcher({ request, onChange: (state) => states.push(state) });

        search.run('Lasagne', false);
        search.run('L', true);
        await flush();
        expect(request).not.toHaveBeenCalled();
        expect(states).toEqual([]);

        // Going offline while a search waits stops it and clears the rows.
        search.run('Lasagne', true);
        search.run('Lasagne', false);
        await flush();
        expect(request).not.toHaveBeenCalled();
        expect(states.at(-1)).toEqual({ query: null, results: [], searching: false, error: null });
    });

    it('shows the error message and searches again for the same text', async () => {
        vi.useFakeTimers();
        const request = vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce([recipe(1, 'Lasagne')]);
        const states = [];
        const search = recipeSearcher({ request, onChange: (state) => states.push(state), message: () => 'Nicht geladen.' });

        search.run('Lasagne');
        await flush();
        expect(states.at(-1)).toEqual({ query: 'Lasagne', results: [], searching: false, error: 'Nicht geladen.' });
        search.run('Lasagne');
        await flush();
        expect(states.at(-1)).toMatchObject({ results: [recipe(1, 'Lasagne')], error: null });
    });

    it('starts afresh after cancel (dialog closed and opened again)', async () => {
        vi.useFakeTimers();
        const request = vi.fn(async () => [recipe(1, 'Lasagne')]);
        const states = [];
        const search = recipeSearcher({ request, onChange: (state) => states.push(state) });

        search.run('Lasagne');
        search.cancel();
        await flush();
        expect(request).not.toHaveBeenCalled();
        search.run('Lasagne');
        await flush();
        expect(request).toHaveBeenCalledTimes(1);
        expect(states.at(-1).results).toHaveLength(1);
    });
});
