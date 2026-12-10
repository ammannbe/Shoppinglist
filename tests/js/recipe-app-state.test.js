import { describe, expect, it } from 'vitest';
import { createApi, HttpError, onResponseData } from '../../resources/js/api.js';
import { withRecipeApp } from '../../resources/js/helpers.js';

const connected = { name: 'Kochbuch', url: 'https://recipes.test', connected: true, expired: false, account: { email: 'a@b.ch' } };
const expired = { ...connected, connected: false, expired: true };

describe('withRecipeApp', () => {
    it('takes the server state of an answer over the one loaded earlier', () => {
        const user = { email: 'a@b.ch', recipes: connected };
        const updated = withRecipeApp(user, { message: 'x', recipe_app: expired });
        expect(updated).toEqual({ email: 'a@b.ch', recipes: expired });
        expect(user.recipes).toBe(connected);
    });

    it('keeps the user without a state in the answer or when nothing changed', () => {
        const user = { email: 'a@b.ch', recipes: connected };
        expect(withRecipeApp(user, { recipes: [] })).toBe(user);
        expect(withRecipeApp(user, null)).toBe(user);
        expect(withRecipeApp(user, { recipe_app: { ...connected } })).toBe(user);
        expect(withRecipeApp(null, { recipe_app: expired })).toBe(null);
    });

    it('drops the recipe app when it is not configured anymore', () => {
        expect(withRecipeApp({ recipes: connected }, { recipe_app: null })).toEqual({ recipes: null });
    });
});

describe('onResponseData', () => {
    const api = (status, body) => createApi({
        fetch: async () => ({ status, ok: status < 400, json: async () => body }),
        xsrfToken: () => null,
    });

    it('hands the body of successful and failed answers to the listeners', async () => {
        const seen = [];
        const off = onResponseData((data) => seen.push(data));

        await api(200, { recipes: [], recipe_app: connected }).get('/x');
        await expect(api(409, { message: 'Connect first.', recipe_app: expired }).post('/planner/recipe-search')).rejects.toBeInstanceOf(HttpError);
        off();
        await api(200, { other: true }).get('/y');

        expect(seen.map((data) => data.recipe_app)).toEqual([connected, expired]);
    });

    it('never lets a failing listener break the request', async () => {
        const off = onResponseData(() => {
            throw new Error('boom');
        });
        await expect(api(200, { ok: 1 }).get('/x')).resolves.toEqual({ ok: 1 });
        off();
    });
});
