<?php

namespace App\Console\Commands;

use App\Models\MealEntry;
use App\Models\MealPlan;
use App\Models\PlannedRecipe;
use App\Models\User;
use Illuminate\Console\Attributes\Description;
use Illuminate\Console\Attributes\Signature;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

/**
 * Takes the saved recipes (planned_recipes) into the recipe week plan: per user into the oldest plan the
 * user owns (MealPlan::ownFirstFor, created only when the user never had a plan; users without an own
 * plan are skipped), planned ones as `saved` entries («Vorgemerkt»), the others as
 * `done` entries («Verlauf», dated by their last use), the newest PlannedRecipe::LIMIT. The entries keep
 * the saved recipe's id as `recipe.key`, so the recipe links of list items resolve. planned_recipes stays
 * (AI ideas, dish details, hand-off to the recipe app). Idempotent: recipes the user's plans have or had
 * (also deleted entries) are skipped.
 */
#[Signature('meal-plans:migrate-planned {--dry-run : Only report what would change} {--user=* : Only these user ids or emails}')]
#[Description('Move the planned and used recipes into the users\' recipe week plans')]
class MigratePlannedRecipes extends Command
{
    /** Done entries are dated by the local day of their last use (the app's users are in Switzerland). */
    private const TIMEZONE = 'Europe/Zurich';

    public function handle(): int
    {
        $dry = (bool) $this->option('dry-run');
        $only = $this->option('user');
        $counts = ['users' => 0, 'plans created' => 0, 'saved' => 0, 'done' => 0, 'skipped' => 0, 'users skipped' => 0];

        User::whereIn('id', PlannedRecipe::select('user_id'))
            ->when($only, fn ($query) => $query->where(fn ($query) => $query->whereIn('id', array_filter($only, 'is_numeric'))->orWhereIn('email', $only)))
            ->orderBy('id')
            ->each(function (User $user) use ($dry, &$counts) {
                DB::transaction(function () use ($user, $dry, &$counts) {
                    $this->migrate($user, $dry, $counts);
                });
            });

        $this->info(($dry ? '[dry run] ' : '').collect($counts)->map(fn ($count, $label) => "$count $label")->join(', '));

        return self::SUCCESS;
    }

    /**
     * @param  array<string, int>  $counts
     */
    private function migrate(User $user, bool $dry, array &$counts): void
    {
        $recipes = PlannedRecipe::where('user_id', $user->id)
            ->orderByDesc('planned')->latest('updated_at')->orderBy('id')
            ->limit(PlannedRecipe::LIMIT)->get();
        if ($recipes->isEmpty()) {
            return;
        }
        $counts['users']++;

        // Only into a plan the user owns: one created here when the user never had a plan, else the oldest
        // own one. Users without an own plan (deleted it, or only use shared ones) are skipped, so private
        // saved recipes never go into a household's or another user's plan.
        $ownsPlan = MealPlan::withTrashed()->where('owner_id', $user->id)->exists();
        if (! $ownsPlan) {
            $counts['plans created']++;
        }
        $plan = $dry && ! $ownsPlan ? null : MealPlan::ownFirstFor($user);
        if ($plan === null && $ownsPlan) {
            $counts['users skipped']++;

            return;
        }
        // Also deleted entries and entries of other own plans: a second run never brings back what the user removed.
        $known = MealEntry::withTrashed()
            ->whereIn('recipe_key', $recipes->modelKeys())
            ->where(fn ($query) => $query->whereIn('meal_plan_id', MealPlan::withTrashed()->where('owner_id', $user->id)->select('id'))
                ->orWhere('creator_id', $user->id))
            ->pluck('recipe_key')->all();

        // Oldest first, so the positions keep the order they were planned or used in.
        foreach ($recipes->reverse()->values() as $index => $recipe) {
            if (in_array($recipe->id, $known, true)) {
                $counts['skipped']++;

                continue;
            }
            $state = $recipe->planned ? 'saved' : 'done';
            $counts[$state]++;
            if ($dry) {
                continue;
            }

            $at = $recipe->used_at ?? $recipe->updated_at;
            $entry = new MealEntry([
                'state' => $state,
                'date' => $state === 'done' ? $at->copy()->timezone(self::TIMEZONE)->format('Y-m-d') : null,
                'persons' => $recipe->servings ? max(1, min(100, (int) $recipe->servings)) : null,
                'kind' => 'recipe',
                'title' => $recipe->name,
                'recipe' => MealEntry::snapshot($recipe->snapshot()),
                'list_added_at' => $recipe->used_at,
                'position' => $index,
            ]);
            $entry->meal_plan_id = $plan->id;
            $entry->creator()->associate($user);
            $entry->save();
        }
    }
}
