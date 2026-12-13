import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { forgetScanState, SCAN_STATE_KEYS } from '../../resources/js/scanner/scan-state.js';

/** A Web Storage stand-in with `length`/`key()` like localStorage. */
function memoryStorage(entries) {
    const map = new Map(Object.entries(entries));

    return {
        get length() {
            return map.size;
        },
        key: (index) => [...map.keys()][index] ?? null,
        getItem: (key) => map.get(key) ?? null,
        setItem: (key, value) => map.set(key, String(value)),
        removeItem: (key) => map.delete(key),
        keys: () => [...map.keys()].sort(),
    };
}

describe('scan state of the device', () => {
    it('removes the Inventur and every scan key of the account, nothing else', () => {
        const storage = memoryStorage({
            'shoppinglist.inventory': '{"version":1,"owner":"anna@example.com"}',
            'shoppinglist.inventory-scope': 'fridge',
            'shoppinglist.inventory-camera': 'off',
            'shoppinglist.scan-store': 'M',
            'shoppinglist.scan-list': 'list-1',
            'shoppinglist.scan-camera': 'cam-1',
            'shoppinglist.pantry-scan-mode': 'use',
            'shoppinglist.scan-something-later': 'x',
            'shoppinglist.pantry-scanner-hint': 'x',
            'shoppinglist.owner': 'anna@example.com',
            'shoppinglist.pantry-view': 'all',
            'oidc-nudge': '{}',
        });
        forgetScanState(storage);
        expect(storage.keys()).toEqual(['oidc-nudge', 'shoppinglist.owner', 'shoppinglist.pantry-view']);
    });

    it('lists the keys the scanner code writes', () => {
        expect(SCAN_STATE_KEYS).toEqual(expect.arrayContaining([
            'shoppinglist.inventory', 'shoppinglist.inventory-scope', 'shoppinglist.scan-store', 'shoppinglist.scan-list', 'shoppinglist.pantry-scan-mode',
        ]));
    });

    it('survives a storage that throws (private mode)', () => {
        expect(() => forgetScanState({ get length() { throw new Error('denied'); }, removeItem() { throw new Error('denied'); } })).not.toThrow();
        expect(() => forgetScanState(null)).not.toThrow();
    });

    it('is part of wiping the local data (logout, account switch) and of a deleted account', () => {
        const app = readFileSync(new URL('../../resources/js/app.js', import.meta.url), 'utf8');
        const wipe = app.slice(app.indexOf('async function wipeLocalData()'), app.indexOf('async function boot()'));
        expect(wipe).toContain('forgetScanState()');
        const deleted = app.slice(app.indexOf("get('deleted')"));
        expect(deleted.slice(0, deleted.indexOf('removeDatabase('))).toContain('forgetScanState()');
    });
});
