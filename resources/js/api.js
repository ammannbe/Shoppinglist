// Small fetch wrapper for the session authenticated JSON endpoints.

export class HttpError extends Error {
    constructor(response, body) {
        super(body?.message ?? `HTTP ${response.status}`);
        this.status = response.status;
        this.body = body;
    }
}

/**
 * @param {object} options
 * @param {string} [options.baseUrl] empty in the browser (same origin)
 * @param {typeof fetch} [options.fetch]
 * @param {() => string|null} [options.xsrfToken]
 */
// Listeners for the body of every answer (also failed ones), of all api instances: e.g. the
// connection state of the recipe app (`recipe_app`) that requests needing it send along.
const listeners = new Set();

/**
 * @param {(data: any) => void} listener
 * @returns {() => void} removes the listener
 */
export function onResponseData(listener) {
    listeners.add(listener);

    return () => listeners.delete(listener);
}

export function createApi({ baseUrl = '', fetch: fetchImpl = globalThis.fetch.bind(globalThis), xsrfToken = cookieXsrfToken } = {}) {
    async function request(method, path, body, { signal } = {}) {
        const headers = { Accept: 'application/json' };
        const token = xsrfToken();
        if (token) headers['X-XSRF-TOKEN'] = token;
        const form = body instanceof FormData;
        if (body !== undefined && !form) headers['Content-Type'] = 'application/json';

        const response = await fetchImpl(baseUrl + path, {
            method,
            headers,
            credentials: 'same-origin',
            body: body === undefined || form ? body : JSON.stringify(body),
            signal,
        });

        const data = response.status === 204 ? null : await response.json().catch(() => null);
        if (data && typeof data === 'object') {
            for (const listener of listeners) {
                try {
                    listener(data);
                } catch {
                    // A listener must never break the request.
                }
            }
        }
        if (!response.ok) throw new HttpError(response, data);

        return data;
    }

    return {
        get: (path) => request('GET', path),
        // A FormData body is sent as multipart (file uploads).
        // `options.signal` aborts the request (e.g. a search replaced by a newer one).
        post: (path, body, options) => request('POST', path, body ?? {}, options),
        put: (path, body) => request('PUT', path, body ?? {}),
        patch: (path, body) => request('PATCH', path, body ?? {}),
        delete: (path, body) => request('DELETE', path, body),
    };
}

// Laravel sets the (encrypted) XSRF-TOKEN cookie on every response.
function cookieXsrfToken() {
    const match = document.cookie.match(/(?:^|;\s*)XSRF-TOKEN=([^;]+)/);

    return match ? decodeURIComponent(match[1]) : null;
}
