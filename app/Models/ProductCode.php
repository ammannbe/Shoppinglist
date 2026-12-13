<?php

namespace App\Models;

use App\Models\Concerns\Syncable;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Support\Collection;

/**
 * Barcode of a product (docs/barcode-scanning-plan.md section 3): points to a product NAME, not a product id
 * (products are per user, items and products match by name), optionally bound to a shop (`store`, a shop tag
 * like items.stores). `kind` gtin (normalised to 14 digits, App\Support\Gtin) or other (raw text). Visible to
 * the owner and the members of the owner's households (ProductCodeShare), read only for them.
 */
#[Fillable(['kind', 'code', 'format', 'product_name', 'store', 'match'])]
class ProductCode extends Model
{
    use Syncable;

    /** Live codes per user; pushes of more are refused. */
    public const LIMIT = 10_000;

    /** Phase 6: weighed goods match by the first 7 digits (prefix + item number), null: the full code. */
    public const MATCHES = ['prefix7'];

    /**
     * Seconds after the end of a viewer's access in which changes of the owner's codes still reach the former
     * viewer (as tombstones): the access change and the touch of the codes are not in the same millisecond.
     */
    public const ACCESS_END_TOLERANCE = 5;

    public function owner(): BelongsTo
    {
        return $this->belongsTo(User::class, 'owner_id');
    }

    /**
     * Same product name as the client's sameName(): case and spaces ignored, accents not.
     */
    public static function sameName(?string $a, ?string $b): bool
    {
        $clean = fn (?string $name) => mb_strtolower(preg_replace('/\s+/u', ' ', trim((string) $name)) ?? '');

        return $clean($a) === $clean($b);
    }

    /**
     * Own live codes of a product name or shop tag (sameName), for the renaming hooks.
     *
     * @return Collection<int, ProductCode>
     */
    public static function ownWith(User $user, string $column, string $value): Collection
    {
        return self::where('owner_id', $user->id)->get()
            ->filter(fn (ProductCode $code) => $code->{$column} !== null && self::sameName($code->{$column}, $value))
            ->values();
    }

    /**
     * A product or a shop of the user was renamed (also by older clients that do not know the codes): the user's
     * own codes follow. New clients rename the codes themselves; whichever reaches the server first wins, the
     * other push conflicts and gets the same result.
     */
    public static function rename(User $user, string $column, string $old, string $new): void
    {
        if (trim($new) === '' || $old === $new) {
            return;
        }

        foreach (self::ownWith($user, $column, $old) as $code) {
            $code->{$column} = mb_substr($new, 0, 255);
            $code->version++;
            $code->save();
        }
    }
}
