<?php

namespace App\Models;

use App\Models\Concerns\Syncable;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Entry of a recipe week plan: a recipe (with a snapshot, readable offline by every member) or a free
 * text («Müesli»). `state`: saved (vorgemerkt), scheduled (`date` + `meal`) or done. The history
 * («Verlauf») is derived on the client: done, or scheduled with a date in the past.
 */
class MealEntry extends Model
{
    use Syncable;

    public const STATES = ['saved', 'scheduled', 'done'];

    public const MEALS = ['breakfast', 'lunch', 'dinner'];

    public const KINDS = ['recipe', 'text'];

    /**
     * Fields of the recipe snapshot: where it comes from (`source` recipes|ai|custom, `recipe_id`, `url`),
     * `key` = the saved recipe (planned_recipes id, the link key of list items), `suggestion_key` = the
     * planner's key of it (recipe-<id>, idea-…, custom-…), the servings base data, ingredients and
     * preparation, what it uses and why it was suggested.
     */
    public const RECIPE_FIELDS = [
        'source', 'recipe_id', 'url', 'key', 'suggestion_key', 'servings', 'recipe_servings', 'serving_type', 'servings_unit',
        'servings_kind', 'portions_per_batch', 'base_servings', 'servings_checked', 'ingredients', 'instructions',
        'uses_offers', 'uses_pantry', 'uses_season', 'reason', 'category', 'complexity',
    ];

    /**
     * Max. size of the snapshot as JSON (UTF-8 bytes, unescaped like JSON.stringify, the client measures the
     * same, meal-plan.js capSnapshot); larger ones lose the preparation, then the ingredients.
     */
    public const RECIPE_MAX_BYTES = 32_000;

    protected $fillable = ['state', 'date', 'meal', 'persons', 'kind', 'title', 'recipe', 'list_added_at', 'position'];

    protected function casts(): array
    {
        return [
            'recipe' => 'array',
            'persons' => 'integer',
            'position' => 'float',
            'list_added_at' => 'datetime',
        ];
    }

    protected static function booted(): void
    {
        static::saving(function (MealEntry $entry) {
            $key = $entry->recipe['key'] ?? null;
            $entry->recipe_key = is_string($key) && $key !== '' ? mb_substr($key, 0, 64) : null;
        });
    }

    public function mealPlan(): BelongsTo
    {
        return $this->belongsTo(MealPlan::class)->withTrashed();
    }

    public function creator(): BelongsTo
    {
        return $this->belongsTo(User::class, 'creator_id');
    }

    /**
     * The ones of `$keys` that entries of the user's plans link to: the saved recipe (`recipe.key`, a
     * planned_recipes id, possibly of another member) or the entry itself (entries without saved recipe).
     * List items may link them, the recipe dialog then resolves them from the entries.
     *
     * @param  list<string>  $keys
     * @return list<string>
     */
    public static function keysIn(User $user, array $keys): array
    {
        if ($keys === []) {
            return [];
        }

        $entries = self::whereIn('meal_plan_id', $user->accessibleMealPlanIds())
            ->where(fn ($query) => $query->whereIn('recipe_key', $keys)->orWhereIn('id', $keys))
            ->get(['id', 'recipe_key']);

        return array_values(array_intersect($keys, [...$entries->pluck('recipe_key')->filter()->all(), ...$entries->pluck('id')->all()]));
    }

    /**
     * The snapshot with the known fields only, capped in size (validated by SyncController).
     *
     * @param  array<string, mixed>|null  $recipe
     * @return array<string, mixed>|null
     */
    public static function snapshot(?array $recipe): ?array
    {
        if ($recipe === null) {
            return null;
        }

        $snapshot = array_intersect_key($recipe, array_flip(self::RECIPE_FIELDS));
        foreach (['instructions', 'ingredients', 'reason'] as $field) {
            if (self::bytes($snapshot) <= self::RECIPE_MAX_BYTES) {
                break;
            }
            unset($snapshot[$field]);
        }

        return self::bytes($snapshot) <= self::RECIPE_MAX_BYTES
            ? $snapshot
            : array_intersect_key($snapshot, array_flip(['source', 'recipe_id', 'url', 'key', 'suggestion_key']));
    }

    /**
     * Size of a snapshot as JSON in UTF-8 bytes, measured like the client (TextEncoder of JSON.stringify):
     * umlauts and slashes not escaped.
     *
     * @param  array<string, mixed>  $snapshot
     */
    public static function bytes(array $snapshot): int
    {
        return strlen((string) json_encode($snapshot, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
    }

    /**
     * A saved recipe planned by a client from before the week plan (POST /planned-recipes, «Plan again»):
     * a `saved` entry in the user's own first plan (MealPlan::ownFirstFor), like the new planner does on
     * the device, unless an entry of the user's plans has it open already (saved, or scheduled and not on
     * a list). Null when nothing was created.
     */
    public static function bookmark(User $user, PlannedRecipe $recipe): ?self
    {
        $open = self::whereIn('meal_plan_id', $user->accessibleMealPlanIds())
            ->where('recipe_key', $recipe->id)
            ->where(fn ($query) => $query->where('state', 'saved')
                ->orWhere(fn ($query) => $query->where('state', 'scheduled')->whereNull('list_added_at')))
            ->exists();
        $plan = $open ? null : MealPlan::ownFirstFor($user);
        if ($plan === null) {
            return null;
        }

        $entry = new self([
            'state' => 'saved',
            'persons' => $recipe->servings ? max(1, min(100, (int) $recipe->servings)) : null,
            'kind' => 'recipe',
            'title' => mb_substr($recipe->name, 0, 255),
            'recipe' => self::snapshot($recipe->snapshot()),
            'position' => (float) self::withTrashed()->where('meal_plan_id', $plan->id)->max('position') + 1,
        ]);
        $entry->meal_plan_id = $plan->id;
        $entry->creator()->associate($user);
        $entry->save();

        return $entry;
    }
}
