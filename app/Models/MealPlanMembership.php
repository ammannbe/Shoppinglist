<?php

namespace App\Models;

use App\Models\Concerns\Syncable;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Attributes\Table;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Sync row of a recipe week plan per member (like Membership for shopping lists), with the personal position.
 */
#[Table('meal_plan_user')]
#[Fillable(['meal_plan_id', 'user_id', 'direct', 'position'])]
class MealPlanMembership extends Model
{
    use Syncable;

    protected function casts(): array
    {
        return [
            'position' => 'float',
            'direct' => 'boolean',
        ];
    }

    public function mealPlan(): BelongsTo
    {
        return $this->belongsTo(MealPlan::class)->withTrashed();
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }
}
