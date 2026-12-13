# scripts/

Offline developer tools (not used by the app at runtime, not part of the deploy).

## `standard-product-codes.py`: standard product codes from Open Food Facts

Builds `database/data/standard-product-codes.csv` (GTINs of the Swiss market → the app's standard products,
`code,standard_product_name,brand,source`) and the review report `docs/standard-product-codes-report.md` from the
Open Food Facts data export (ODbL). Python 3 standard library only; run with `python3 -I` (the export is untrusted
data: keep it in its own directory and pass paths as arguments).

1. Check the current export and its size (abort above ~4 GB; the CSV was 1.57 GB on 2026-12-13):
   `curl -sIL https://static.openfoodfacts.org/data/en.openfoodfacts.org.products.csv.gz | grep -i content-length`
2. Download into its own directory: `mkdir -p ~/.cache/off-dump && curl -sSL --fail -o ~/.cache/off-dump/en.openfoodfacts.org.products.csv.gz https://static.openfoodfacts.org/data/en.openfoodfacts.org.products.csv.gz`
3. Swiss subset (streamed, small memory, ~85 000 rows / 16 MB):
   `python3 -I scripts/standard-product-codes.py extract ~/.cache/off-dump/en.openfoodfacts.org.products.csv.gz ~/.cache/off-swiss/swiss.tsv`
4. Delete the export: `rm -r ~/.cache/off-dump`
5. Map and write the CSV and the report (from the project root):
   `python3 -I scripts/standard-product-codes.py map ~/.cache/off-swiss/swiss.tsv --dump-info "<URL, size, date, SHA-256>"`
6. Review the report (the random sample: judge every row, report the precision honestly), adjust the rules in the
   script (`CATEGORY_TAGS`, `EXCLUDE_TAGS`, `EXCLUDE_WORDS`, …) and repeat 5. Then add a migration that calls
   `shoppinglist:standard-codes` again (like `2026_12_13_110100_add_standard_product_codes.php`) and check it with
   `ddev artisan shoppinglist:standard-codes --dry-run`.

Tests: `python3 -I -m unittest discover -s scripts/tests`.

Licence: the export is the Open Food Facts database under the Open Database License (ODbL) 1.0; the CSV is a derived
database and stays under the ODbL (attribution in the app's settings «Barcode-Scanner» and in the report; the
`source` column marks every row).
