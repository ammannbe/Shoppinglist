import { describe, expect, it } from 'vitest';
import * as schemas from '../../resources/js/db/schemas.js';

describe('product codes', () => {
    it('are a new collection mirroring ProductCodeResource', () => {
        expect(schemas.productcodes.version).toBe(0);
        expect(Object.keys(schemas.productcodes.properties)).toEqual([
            'id', 'kind', 'code', 'format', 'product_name', 'store', 'match', 'is_own', 'owner_email', 'version', 'updated_at',
        ]);
        expect(schemas.productcodes.indexes).toEqual(['code']);
    });
});

describe('standard codes', () => {
    it('are a new pull-only collection mirroring StandardCodeResource', () => {
        expect(schemas.standardcodes.version).toBe(0);
        expect(Object.keys(schemas.standardcodes.properties)).toEqual(['id', 'code', 'product_name', 'brand', 'source', 'version', 'updated_at']);
        expect(schemas.standardcodes.indexes).toEqual(['code']);
        expect(schemas.standardcodes.required).toEqual(['id', 'code', 'product_name']);
    });
});

describe('local migrations', () => {
    it('exist for every schema version', () => {
        for (const [collection, strategies] of Object.entries(schemas.migrations)) {
            const version = schemas[collection].version;
            for (let v = 1; v <= version; v++) expect(strategies[v], `${collection} ${v}`).toBeTypeOf('function');
        }
    });

    it('keep values the document already has', () => {
        // An old app version may already have stored fields of the new schema (pulled from the server).
        const store = { id: 'x', name: 'Migros', icon: 'migros', countries: ['CH'] };
        expect(schemas.migrations.stores[2](store)).toMatchObject({ icon: 'migros', countries: ['CH'] });
        expect(schemas.migrations.stores[2]({ id: 'y', name: 'Eigener' })).toMatchObject({ icon: null, countries: [] });
        const household = { id: 'h', name: 'Familie Muster' };
        expect(schemas.migrations.lists[3]({ id: 'l', name: 'Coop', households: [household] })).toMatchObject({ households: [household] });
        expect(schemas.migrations.lists[3]({ id: 'l', name: 'Coop' })).toMatchObject({ households: [] });
        expect(schemas.migrations.lists[4]({ id: 'l', name: 'Coop' })).toMatchObject({ kind: 'shopping' });
        expect(schemas.migrations.lists[4]({ id: 'l', name: 'Küche', kind: 'pantry' })).toMatchObject({ kind: 'pantry' });
        expect(schemas.migrations.products[2]({ id: 'p', name: 'Milch' })).toMatchObject({ category: null });
        expect(schemas.migrations.products[2]({ id: 'p', name: 'Milch', category: 'dairy' })).toMatchObject({ category: 'dairy' });
    });

    it('turn the single shop of an item into a list', () => {
        expect(schemas.migrations.items[4]({ id: 'i', store: 'M' })).toEqual({ id: 'i', stores: ['M'], recipes: [] });
        expect(schemas.migrations.items[4]({ id: 'i', store: null })).toEqual({ id: 'i', stores: [], recipes: [] });
    });

    it('give the recipes of items a key, keeping pulled ones', () => {
        expect(schemas.migrations.items[5]({ id: 'i', recipes: [{ name: 'Lasagne', url: null }, { name: 'Salat', url: null, key: 'r2' }] }))
            .toEqual({ id: 'i', recipes: [{ name: 'Lasagne', url: null, key: null }, { name: 'Salat', url: null, key: 'r2' }] });
        expect(schemas.migrations.items[5]({ id: 'i' })).toEqual({ id: 'i', recipes: [] });
    });
});
