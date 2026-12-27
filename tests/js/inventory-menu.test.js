import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// «Inventur fortsetzen» can be discarded from the «…» of the Vorrat (Benjamin 2026-12-27): the barcode Inventur and a
// voice Inventur kept on the device; the session goes with an undo toast, the Vorrat is never touched.

const stores = {};
vi.mock('alpinejs', () => ({ default: { store: (name) => stores[name] } }));

const { inventoryArea } = await import('../../resources/js/inventory-area.js');
const { INVENTORY_KEY, newInventory } = await import('../../resources/js/scanner/inventory.js');
const { addSentence, newVoiceSession, VOICE_KEY } = await import('../../resources/js/voice/session.js');

const OWNER = 'anna@example.com';

describe('discarding an open Inventur from the «…» menu', () => {
    let data;
    let area;
    let writes;

    beforeEach(() => {
        data = new Map([['shoppinglist.owner', OWNER]]);
        globalThis.localStorage = {
            getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, String(value)), removeItem: (key) => data.delete(key),
        };
        globalThis.window = { addEventListener() {}, dispatchEvent: vi.fn() };
        globalThis.document = { querySelector: () => null, querySelectorAll: () => [] };
        stores.undo = { schedule: vi.fn() };
        writes = { addItem: vi.fn(), updateItem: vi.fn(), removeItems: vi.fn() };
        area = { ...inventoryArea({ ...writes, getItem: vi.fn(), createList: vi.fn(), removeList: vi.fn() }) };
        area.$t = (key) => key;
        area.$store = { sync: { user: { voice: { enabled: true } } } };
    });
    afterEach(() => {
        delete globalThis.localStorage;
        delete globalThis.window;
        delete globalThis.document;
    });

    it('offers «Inventur verwerfen» next to «Inventur fortsetzen» only with an open session', () => {
        area.initInventory();
        expect(area.inventoryMenuActions('p1').map((action) => action.label)).toEqual(['Start inventory']);
        area.saveInventory(newInventory({ scope: 'p1', target: 'p1', owner: OWNER }));
        const actions = area.inventoryMenuActions('p1');
        expect(actions.map((action) => action.label)).toEqual(['Continue inventory', 'Discard inventory']);
        expect(actions[1].danger).toBe(true);
    });

    it('discards the session without opening the dialog; undo brings it back; the Vorrat is not touched', async () => {
        const session = newInventory({ scope: 'p1', target: 'p1', owner: OWNER });
        data.set(INVENTORY_KEY, JSON.stringify(session));
        area.initInventory();
        area.inventoryMenuActions(null)[1].run();
        expect(area.inventory).toBeNull();
        expect(data.has(INVENTORY_KEY)).toBe(false);
        expect(stores.undo.schedule).toHaveBeenCalledOnce();
        const [ids, message, commit, restore] = stores.undo.schedule.mock.calls[0];
        expect(ids).toEqual([]);
        expect(message).toBe('Inventory discarded');
        await commit();
        await restore();
        expect(area.inventory).toEqual(session);
        expect(JSON.parse(data.get(INVENTORY_KEY))).toEqual(session);
        expect(writes.addItem).not.toHaveBeenCalled();
        expect(writes.updateItem).not.toHaveBeenCalled();
        expect(writes.removeItems).not.toHaveBeenCalled();
    });

    it('continues and discards a voice Inventur kept on the device', async () => {
        expect(area.voiceActions('p1').map((action) => action.label)).toEqual(['Inventory by voice']);
        // An empty session (nothing said) is nothing to continue.
        data.set(VOICE_KEY, JSON.stringify(newVoiceSession({ owner: OWNER, kind: 'pantry', target: 'p1', scope: 'p1', mode: 'inventory' })));
        expect(area.voiceActions('p1')).toHaveLength(1);
        const said = addSentence(newVoiceSession({ owner: OWNER, kind: 'pantry', target: 'p1', scope: 'p1', mode: 'inventory' }), { id: 's1', text: 'Drei Eier' });
        const json = JSON.stringify(said);
        data.set(VOICE_KEY, json);
        expect(area.voiceActions('p1').map((action) => action.label)).toEqual(['Continue inventory by voice', 'Discard inventory by voice']);
        // Another scope starts a new one there (the sheet continues only the same scope), discarding stays offered.
        expect(area.voiceActions(null).map((action) => action.label)).toEqual(['Inventory by voice', 'Discard inventory by voice']);
        area.voiceActions('p1')[1].run();
        expect(data.has(VOICE_KEY)).toBe(false);
        const [, message, , restore] = stores.undo.schedule.mock.calls[0];
        expect(message).toBe('Inventory by voice discarded');
        await restore();
        expect(data.get(VOICE_KEY)).toBe(json);
    });

    it('ignores a voice session of another mode or another account, and offers nothing without voice input', () => {
        data.set(VOICE_KEY, JSON.stringify(addSentence(newVoiceSession({ owner: OWNER, kind: 'pantry', target: 'p1', scope: 'p1', mode: 'add' }), { id: 's1', text: 'Milch' })));
        expect(area.voiceActions('p1')).toHaveLength(1);
        data.set(VOICE_KEY, JSON.stringify(addSentence(newVoiceSession({ owner: 'ben@example.com', kind: 'pantry', target: 'p1', scope: 'p1', mode: 'inventory' }), { id: 's1', text: 'Milch' })));
        expect(area.voiceActions('p1')).toHaveLength(1);
        area.$store = { sync: { user: { voice: null } } };
        expect(area.voiceActions('p1')).toEqual([]);
    });
});
