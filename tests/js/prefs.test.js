import { beforeEach, describe, expect, it, vi } from 'vitest';

// Alpine needs a browser; prefs.js only uses Alpine.store('sync').
const stores = { sync: { user: { email: 'me@example.com' } } };
vi.mock('alpinejs', () => ({ default: { store: (name) => stores[name] } }));

const { createPrefsStore } = await import('../../resources/js/prefs.js');

function memoryStorage() {
    const values = new Map();

    return {
        getItem: (key) => (values.has(key) ? values.get(key) : null),
        setItem: (key, value) => values.set(key, String(value)),
        removeItem: (key) => values.delete(key),
    };
}

describe('scanner settings', () => {
    let api;

    beforeEach(() => {
        vi.stubGlobal('localStorage', memoryStorage());
        api = { put: vi.fn(async () => {}) };
    });

    it('turns the keyboard scanner and the beep on by default', () => {
        const prefs = createPrefsStore(api);
        expect(prefs.scan_wedge).toBe(true);
        expect(prefs.scan_sound).toBe(true);
    });

    it('stores a turned off beep on the device and sends it', async () => {
        const prefs = createPrefsStore(api);
        await prefs.set('scan_sound', false);
        expect(api.put).toHaveBeenCalledWith('/preferences', { scan_sound: false });
        expect(createPrefsStore(api).scan_sound).toBe(false);
    });

    it('keeps the Open Food Facts lookup off until the user turns it on', async () => {
        const prefs = createPrefsStore(api);
        expect(prefs.code_lookup).toBe(false);
        await prefs.set('code_lookup', true);
        expect(api.put).toHaveBeenCalledWith('/preferences', { code_lookup: true });
        expect(createPrefsStore(api).code_lookup).toBe(true);
        await prefs.connect({ preferences: { code_lookup: false, country: 'CH' } });
        expect(prefs.code_lookup).toBe(false);
    });

    it('takes false values of the account (not only truthy ones)', async () => {
        const prefs = createPrefsStore(api);
        await prefs.connect({ preferences: { scan_sound: false, scan_wedge: false, country: 'CH' } });
        expect(prefs.scan_sound).toBe(false);
        expect(prefs.scan_wedge).toBe(false);
        await prefs.connect({ preferences: { scan_sound: true, country: 'CH' } });
        expect(prefs.scan_sound).toBe(true);
    });
});
