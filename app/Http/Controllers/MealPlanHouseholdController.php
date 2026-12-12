<?php

namespace App\Http\Controllers;

use App\Models\Household;
use App\Models\MealPlan;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\DB;

/**
 * "Share with household" of a recipe week plan (owner only, households the owner belongs to, both
 * households drivers), like ListHouseholdController. Plans are not reported to the AccountManager.
 */
class MealPlanHouseholdController extends Controller
{
    public function store(Request $request, MealPlan $mealPlan): Response
    {
        abort_unless($mealPlan->isOwnedBy($request->user()), 403);
        $uuid = $request->validate(['household' => ['required', 'uuid']])['household'];
        $household = Household::where('uuid', $uuid)->firstOrFail();
        abort_unless($household->hasMember($request->user()), 403);

        DB::transaction(fn () => $mealPlan->shareWith($household));

        return response()->noContent();
    }

    public function destroy(Request $request, MealPlan $mealPlan, Household $household): Response
    {
        abort_unless($mealPlan->isOwnedBy($request->user()), 403);

        DB::transaction(fn () => $mealPlan->unshareWith($household));

        return response()->noContent();
    }
}
