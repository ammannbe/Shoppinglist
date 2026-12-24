import { describe, expect, it } from 'vitest';
import { addCandidates, dishMatch, highlightParts, searchWords, titleKey } from '../../resources/js/meal-plan-search.js';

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
