// RxDB schemas, mirroring the documents of app/Sync/*Resource.php.
// `version` is increased on every local change (see db/index.js), `updated_at` is set by the server.

const uuid = { type: 'string', maxLength: 36 };
const syncFields = {
    version: { type: 'integer', minimum: 1, default: 1 },
    updated_at: { type: ['string', 'null'] },
};

export const lists = {
    version: 4,
    primaryKey: 'id',
    type: 'object',
    properties: {
        id: uuid,
        name: { type: 'string', maxLength: 255 },
        // shopping or pantry (what is at home: checked items are used up), set by the owner.
        kind: { type: 'string', default: 'shopping' },
        // Sort of the items: manual, name_asc, name_desc, newest, oldest, category (null: manual).
        item_sort: { type: ['string', 'null'] },
        owner_email: { type: ['string', 'null'] },
        is_owner: { type: 'boolean', default: true },
        members: { type: 'array', items: { type: 'string' }, default: [] },
        // Households the list is shared with (owner: all, members: the ones they belong to): { id (uuid), name }.
        households: {
            type: 'array',
            default: [],
            items: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' } }, required: ['id', 'name'] },
        },
        // Manual order, personal per member (null: sorted by name after the positioned lists).
        position: { type: ['number', 'null'] },
        ...syncFields,
    },
    required: ['id', 'name'],
};

export const items = {
    version: 5,
    primaryKey: 'id',
    type: 'object',
    properties: {
        id: uuid,
        shopping_list_id: uuid,
        name: { type: 'string', maxLength: 255 },
        amount: { type: ['number', 'null'] },
        unit: { type: ['string', 'null'] },
        // Shops as shown (code, or the name of a shop without code, see stores) and free note (e.g. the offer).
        stores: { type: 'array', items: { type: 'string' }, default: [] },
        note: { type: ['string', 'null'] },
        // Recipes the item was planned for (week planner): { name, url|null, key|null }, key: the
        // saved recipe (planned_recipes id, Menüplan tab), missing in older entries.
        recipes: {
            type: 'array',
            default: [],
            items: {
                type: 'object',
                properties: { name: { type: 'string' }, url: { type: ['string', 'null'] }, key: { type: ['string', 'null'] } },
                required: ['name'],
            },
        },
        // Image of the product (copied when added, so members of shared lists see it too).
        image: { type: ['string', 'null'] },
        done: { type: 'boolean', default: false },
        // Manual order, shared by all members (null: in creation order after the positioned items).
        position: { type: ['number', 'null'] },
        creator_email: { type: ['string', 'null'] },
        ...syncFields,
    },
    required: ['id', 'shopping_list_id', 'name'],
    indexes: ['shopping_list_id'],
};

export const products = {
    version: 2,
    primaryKey: 'id',
    type: 'object',
    properties: {
        id: uuid,
        name: { type: 'string', maxLength: 255 },
        // Image id, uploaded via POST /products/{id}/image (see ImageController).
        image: { type: ['string', 'null'] },
        // Category key (database/data/product-categories.json), null: none (an own copy of a
        // standard product uses the standard one, see categories.js).
        category: { type: ['string', 'null'], default: null },
        is_public: { type: 'boolean', default: false },
        ...syncFields,
    },
    required: ['id', 'name'],
};

export const units = {
    version: 1,
    primaryKey: 'id',
    type: 'object',
    properties: {
        id: uuid,
        name: { type: 'string', maxLength: 255 },
        is_public: { type: 'boolean', default: false },
        ...syncFields,
    },
    required: ['id', 'name'],
};

export const stores = {
    version: 2,
    primaryKey: 'id',
    type: 'object',
    properties: {
        id: uuid,
        name: { type: 'string', maxLength: 255 },
        // Optional short code shown on the items instead of the name (items.stores keep it).
        code: { type: ['string', 'null'], maxLength: 10 },
        // Standard shops: icon file name (resources/images/shops), own shops: small image as data URL.
        icon: { type: ['string', 'null'] },
        // Countries of a standard shop for the shop choice, empty: everywhere.
        countries: { type: 'array', items: { type: 'string' }, default: [] },
        is_public: { type: 'boolean', default: false },
        ...syncFields,
    },
    required: ['id', 'name'],
};

// Recipe week plans («Rezepte-Wochenplan», Menüplan tab): like lists, shared by email and with households
// (app/Sync/MealPlanResource.php).
export const mealplans = {
    version: 0,
    primaryKey: 'id',
    type: 'object',
    properties: {
        id: uuid,
        name: { type: 'string', maxLength: 255 },
        owner_email: { type: ['string', 'null'] },
        is_owner: { type: 'boolean', default: true },
        members: { type: 'array', items: { type: 'string' }, default: [] },
        households: {
            type: 'array',
            default: [],
            items: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' } }, required: ['id', 'name'] },
        },
        // Members of the largest household the plan is shared with (persons default), null: not shared with one.
        household_size: { type: ['integer', 'null'], default: null },
        // Manual order, personal per member.
        position: { type: ['number', 'null'] },
        ...syncFields,
    },
    required: ['id', 'name'],
};

// Entries of a week plan (app/Sync/MealEntryResource.php): state saved (vorgemerkt) | scheduled (date + meal)
// | done; kind recipe (with a snapshot, readable offline) | text («Müesli»).
export const mealentries = {
    version: 0,
    primaryKey: 'id',
    type: 'object',
    properties: {
        id: uuid,
        meal_plan_id: uuid,
        state: { type: 'string', default: 'saved' },
        // Local date (Y-m-d) and breakfast | lunch | dinner.
        date: { type: ['string', 'null'], default: null },
        meal: { type: ['string', 'null'], default: null },
        persons: { type: ['integer', 'null'], default: null },
        kind: { type: 'string', default: 'recipe' },
        title: { type: 'string', maxLength: 255 },
        // Snapshot (MealEntry::RECIPE_FIELDS): key = saved recipe (planned_recipes id), suggestion_key, servings, ingredients …
        recipe: { type: ['object', 'null'], default: null },
        // Put on a shopping list (ms).
        list_added_at: { type: ['integer', 'null'], default: null },
        creator_email: { type: ['string', 'null'] },
        position: { type: ['number', 'null'] },
        ...syncFields,
    },
    required: ['id', 'meal_plan_id', 'title'],
    indexes: ['meal_plan_id'],
};

// Barcodes of products (app/Sync/ProductCodeResource.php, docs/barcode-scanning-plan.md): a code points to a product
// NAME, own ones and the household members' (read only, `is_own` false). RxDB names allow no underscore.
export const productcodes = {
    version: 0,
    primaryKey: 'id',
    type: 'object',
    properties: {
        id: uuid,
        // gtin (14 digits, barcodes.js normalizeCode) | other (raw text)
        kind: { type: 'string', maxLength: 8 },
        code: { type: 'string', maxLength: 255 },
        // Detector format as read (ean_13, upc_e, qr_code …), null: typed or a keyboard scanner.
        format: { type: ['string', 'null'], default: null },
        product_name: { type: 'string', maxLength: 255 },
        // Shop tag (like items.stores), null: everywhere.
        store: { type: ['string', 'null'], default: null },
        // Phase 6: prefix7 (weighed goods), null: the full code.
        match: { type: ['string', 'null'], default: null },
        is_own: { type: 'boolean', default: true },
        owner_email: { type: ['string', 'null'], default: null },
        ...syncFields,
    },
    required: ['id', 'kind', 'code', 'product_name'],
    indexes: ['code'],
};

// Public standard product codes (app/Sync/StandardCodeResource.php, phase 6): GTINs of the Swiss market mapped to the
// NAME of a standard product, derived from Open Food Facts (ODbL, `source`). Pull only, read only on the device (no
// push handler; a push would get the server document back). The last tier of the code resolver.
export const standardcodes = {
    version: 0,
    primaryKey: 'id',
    type: 'object',
    properties: {
        id: uuid,
        // GTIN, 14 digits (barcodes.js normalizeCode)
        code: { type: 'string', maxLength: 14 },
        product_name: { type: 'string', maxLength: 255 },
        brand: { type: ['string', 'null'], default: null },
        // e.g. openfoodfacts:category
        source: { type: ['string', 'null'], default: null },
        ...syncFields,
    },
    required: ['id', 'code', 'product_name'],
    indexes: ['code'],
};

// Schema migrations of the local documents, keyed by collection and schema version.
export const migrations = {
    lists: {
        1: (doc) => ({ ...doc, position: null, item_sort: null }),
        // Version 1 briefly existed without item_sort (development builds only).
        2: (doc) => ({ ...doc, item_sort: doc.item_sort ?? null }),
        3: (doc) => ({ households: [], ...doc }),
        4: (doc) => ({ kind: 'shopping', ...doc }),
    },
    items: {
        1: (doc) => ({ ...doc, position: null, image: null }),
        // Version 1 briefly existed without image (development builds only).
        2: (doc) => ({ ...doc, image: doc.image ?? null }),
        3: (doc) => ({ ...doc, store: null, note: null }),
        4: ({ store, ...doc }) => ({ ...doc, stores: store ? [store] : [], recipes: [] }),
        // Links to the saved recipes (an old app version may have pulled keys already).
        5: (doc) => ({ ...doc, recipes: (doc.recipes ?? []).map((recipe) => ({ key: null, ...recipe })) }),
    },
    // Codes became optional.
    stores: { 1: (doc) => doc, 2: (doc) => ({ icon: null, countries: [], ...doc }) },
    products: { 1: (doc) => ({ ...doc, image: null }), 2: (doc) => ({ category: null, ...doc }) },
    // Units were pull only, all of them public.
    units: { 1: (doc) => ({ ...doc, is_public: true, version: 1 }) },
};
