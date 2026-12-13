import { describe, expect, it, vi } from 'vitest';

// The replication options per collection (the real plugin needs a database and a server).
const configs = [];
vi.mock('rxdb/plugins/replication', () => ({
    replicateRxCollection: (options) => {
        configs.push(options);

        return { awaitInSync: async () => true, cancel: async () => true };
    },
}));

const { PULL_ONLY_COLLECTIONS, SYNCED_COLLECTIONS, startReplication } = await import('../../resources/js/db/index.js');

describe('replication', () => {
    it('pulls the public standard codes but never pushes them', async () => {
        const db = Object.fromEntries(SYNCED_COLLECTIONS.map((name) => [name, { name }]));
        const api = { get: vi.fn(async () => ({ documents: [], checkpoint: null })), post: vi.fn() };
        startReplication(db, api);

        expect(SYNCED_COLLECTIONS).toContain('standardcodes');
        expect(PULL_ONLY_COLLECTIONS).toEqual(['standardcodes']);
        const byName = Object.fromEntries(configs.map((config) => [config.collection.name, config]));
        expect(byName.standardcodes.push).toBeUndefined();
        expect(byName.standardcodes.replicationIdentifier).toBe('shoppinglist-standardcodes-v1');
        await byName.standardcodes.pull.handler({ updated_at: null, id: null }, 100);
        expect(api.get).toHaveBeenCalledWith('/sync/standardcodes/pull?limit=100');
        // Every other collection still pushes.
        expect(SYNCED_COLLECTIONS.filter((name) => name !== 'standardcodes').every((name) => typeof byName[name].push?.handler === 'function')).toBe(true);
    });
});
