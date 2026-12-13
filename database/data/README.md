# database/data

Data files read by the importers (`shoppinglist:standard-products`, `shoppinglist:standard-stores`,
`shoppinglist:standard-codes`) and the app (`product-categories.json`, `food-seasons.php`).

## Licences

- The code of this repository (including the importers and `scripts/`) is licensed under the GNU AGPL 3.0 or later
  (`LICENSE`).
- `standard-product-codes.csv` is **not** under the AGPL: it is a database derived from
  [Open Food Facts](https://world.openfoodfacts.org) and is made available under the
  [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/); the individual contents are
  under the [Database Contents License](https://opendatacommons.org/licenses/dbcl/1-0/).
  - Attribution: «Daten: Open Food Facts (ODbL)» in the app (settings «Barcode-Scanner», the suggestion line of the
    Open Food Facts lookup) and in `docs/standard-product-codes-report.md` (source export, date, size, SHA-256).
  - Share-alike: any adapted or derived version of this CSV must be offered under the ODbL as well.
  - The `source` column (`openfoodfacts:<method>`) marks the origin of every row; keep it when the file changes.
- How the file is built (offline, from the Open Food Facts export): `scripts/README.md`
  (`scripts/standard-product-codes.py`). Rows removed by hand are excluded in the script as well (`EXCLUDE_CODES`,
  reserved GS1 prefix 05), so a rebuild does not bring them back.
- A changed CSV needs a new migration that calls `shoppinglist:standard-codes` again (see `AGENTS.md`); the command
  fails without touching the table when the file is missing, empty or has no valid row.
