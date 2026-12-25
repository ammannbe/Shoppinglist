// Device keys of the barcode scanning (phases 2–6) that belong to the account using the device: the open Inventur
// (counted product names, unknown codes), its scope and camera switch, the shop and target list of the shopping scan,
// the mode of the Vorrat scan and the chosen camera. `wipeLocalData` (logout, account switch, deleted account) removes
// them with the rest of the local data, so the next account on a shared device starts clean.

import { INVENTORY_CAMERA_KEY, INVENTORY_KEY, INVENTORY_SCOPE_KEY } from './inventory.js';

/** The known keys (`shoppinglist.scan-*`, `shoppinglist.pantry-scan*` and `shoppinglist.inventory*` are removed too). */
export const SCAN_STATE_KEYS = [
    INVENTORY_KEY,
    INVENTORY_SCOPE_KEY,
    INVENTORY_CAMERA_KEY,
    'shoppinglist.scan-store',
    'shoppinglist.scan-list',
    'shoppinglist.scan-camera',
    'shoppinglist.pantry-scan-mode',
];

// `shoppinglist.voice*`: the voice input's session (voice/session.js), same rule as the Inventur.
const PREFIXES = ['shoppinglist.scan-', 'shoppinglist.pantry-scan', 'shoppinglist.inventory', 'shoppinglist.voice'];

/** Removes every scan key of the device (also ones added later under the prefixes). */
export function forgetScanState(storage = globalThis.localStorage) {
    if (!storage) return;
    try {
        const keys = new Set(SCAN_STATE_KEYS);
        for (let index = 0; index < (storage.length ?? 0); index++) {
            const key = storage.key(index);
            if (typeof key === 'string' && PREFIXES.some((prefix) => key.startsWith(prefix))) keys.add(key);
        }
        for (const key of keys) storage.removeItem(key);
    } catch {
        // Storage not available (private mode): nothing stored.
    }
}
