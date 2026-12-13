<?php

namespace App\Models;

use App\Models\Concerns\Syncable;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Model;

/**
 * Public, read-only barcode of a standard product (barcode scanning phase 6): a GTIN of the Swiss market mapped to
 * the NAME of a standard product (database/data/standard-products.csv), derived from Open Food Facts (ODbL,
 * `source`). Filled by shoppinglist:standard-codes from database/data/standard-product-codes.csv; synced to every
 * device as the pull-only collection `standardcodes` (App\Sync\StandardCodeResource), the last tier of the
 * client's code resolver (own → household → standard).
 */
#[Fillable(['code', 'product_name', 'brand', 'source'])]
class StandardProductCode extends Model
{
    use Syncable;
}
