<?php

namespace App\Console\Commands;

use App\Models\StandardProductCode;
use App\Support\Gtin;
use Illuminate\Console\Attributes\Description;
use Illuminate\Console\Attributes\Signature;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use RuntimeException;

/**
 * Standard product codes (public, read only) from database/data/standard-product-codes.csv (code,
 * standard_product_name, brand, source; derived from Open Food Facts, ODbL, built offline by
 * scripts/standard-product-codes.py): adds missing ones, updates changed ones, removes the ones no longer listed
 * (soft deleted with a new version, so devices get the deletion). Rows whose code is no valid GTIN, an in-store
 * code, a reserved GS1 prefix 05 (coupons) or whose name is no standard product are skipped. Idempotent; run by a migration whenever the CSV changes.
 * A missing, unreadable or empty file, or one without a single valid row, fails without touching the table (a renamed
 * CSV must never soft-delete every standard code).
 */
#[Signature('shoppinglist:standard-codes {--dry-run : Only report what would change} {--file= : Another CSV (default database/data/standard-product-codes.csv)}')]
#[Description('Sync the public standard product codes with database/data/standard-product-codes.csv')]
class SyncStandardCodes extends Command
{
    public const FILE = 'data/standard-product-codes.csv';

    public function handle(): int
    {
        $dry = (bool) $this->option('dry-run');
        try {
            ['codes' => $codes, 'skipped' => $skipped] = self::codes($this->option('file') ?: null);
        } catch (RuntimeException $exception) {
            $this->error($exception->getMessage());

            return self::FAILURE;
        }
        if ($codes === []) {
            $this->error("No valid row in the CSV ({$skipped} skipped): nothing changed.");

            return self::FAILURE;
        }
        $counts = ['added' => 0, 'updated' => 0, 'restored' => 0, 'removed' => 0, 'unchanged' => 0, 'skipped (invalid row)' => $skipped];

        DB::transaction(function () use ($codes, $dry, &$counts) {
            $existing = StandardProductCode::withTrashed()->lockForUpdate()->get()->keyBy('code');

            foreach ($codes as $code => $row) {
                /** @var StandardProductCode|null $model */
                $model = $existing->get($code);
                if ($model === null) {
                    $counts['added']++;
                    $dry || StandardProductCode::create(['code' => $code, ...$row]);

                    continue;
                }
                $changed = $model->product_name !== $row['product_name'] || $model->brand !== $row['brand'] || $model->source !== $row['source'];
                if (! $model->trashed() && ! $changed) {
                    $counts['unchanged']++;

                    continue;
                }
                $counts[$model->trashed() ? 'restored' : 'updated']++;
                if (! $dry) {
                    // A new version and timestamp, so the devices pull it again.
                    $model->fill($row);
                    $model->version++;
                    $model->deleted_at = null;
                    $model->save();
                }
            }

            $existing->each(function (StandardProductCode $model) use ($codes, $dry, &$counts) {
                if ($model->trashed() || isset($codes[$model->code])) {
                    return;
                }
                $counts['removed']++;
                if (! $dry) {
                    $model->version++;
                    $model->save();
                    $model->delete();
                }
            });
        });

        $this->table(['', 'Standard codes'], collect($counts)->map(fn (int $count, string $label) => [$label, $count])->values());

        return self::SUCCESS;
    }

    /**
     * Valid rows of the CSV by normalised code (the first row of a code wins).
     *
     *
     * @return array{codes: array<string, array{product_name: string, brand: string|null, source: string}>, skipped: int}
     *
     * @throws RuntimeException when the file is missing, unreadable or has no rows
     */
    public static function codes(?string $path = null): array
    {
        $path ??= database_path(self::FILE);
        $lines = is_file($path) && is_readable($path) ? @file($path, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) : false;
        if ($lines === false) {
            throw new RuntimeException("Standard codes CSV not found or not readable: {$path}");
        }
        $rows = array_map('str_getcsv', $lines);
        array_shift($rows);
        if ($rows === []) {
            throw new RuntimeException("Standard codes CSV has no rows: {$path}");
        }
        $standard = SyncStandardProducts::names();
        $codes = [];
        $skipped = 0;

        foreach ($rows as $row) {
            $normalized = Gtin::normalize($row[0] ?? '');
            $name = $standard[SyncStandardProducts::key((string) ($row[1] ?? ''))] ?? null;
            // GS1 prefix 05 (coupons, UPC-A number system 5) is never a product: skipped like scripts/standard-product-codes.py.
            if ($normalized === null || $normalized['kind'] !== 'gtin' || Gtin::isInStore($normalized['code'])
                || str_starts_with($normalized['code'], '005') || $name === null) {
                $skipped++;

                continue;
            }
            $brand = trim((string) ($row[2] ?? ''));
            $codes[$normalized['code']] ??= [
                'product_name' => $name,
                'brand' => $brand !== '' ? mb_substr($brand, 0, 255) : null,
                'source' => mb_substr(trim((string) ($row[3] ?? '')) ?: 'openfoodfacts', 0, 64),
            ];
        }

        return ['codes' => $codes, 'skipped' => $skipped];
    }
}
