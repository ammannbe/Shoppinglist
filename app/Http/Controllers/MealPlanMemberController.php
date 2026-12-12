<?php

namespace App\Http\Controllers;

use App\Models\MealPlan;
use App\Models\User;
use App\Notifications\MealPlanShared;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Sharing a recipe week plan by email (owner only, like MemberController for lists); needs a connection.
 */
class MealPlanMemberController extends Controller
{
    public function store(Request $request, MealPlan $mealPlan): Response
    {
        abort_unless($mealPlan->isOwnedBy($request->user()), 403);

        $email = Str::lower($request->validate([
            'email' => ['required', 'email', 'max:255'],
        ])['email']);

        [$member, $invited] = DB::transaction(function () use ($mealPlan, $email) {
            $member = User::firstWhere('email', $email);
            $invited = $member === null || ! $member->hasVerifiedEmail();

            // Unknown users get an account and set their password via the invitation link.
            $member ??= User::create([
                'email' => $email,
                'password' => Str::random(64),
                'locale' => $mealPlan->owner->locale,
            ]);
            $mealPlan->addMember($member);

            return [$member, $invited];
        });

        if (! $member->is($request->user())) {
            $member->notify(new MealPlanShared($request->user(), $mealPlan, $invited));
        }

        return response()->noContent();
    }

    /**
     * The owner removes a member, or a member leaves the plan.
     */
    public function destroy(Request $request, MealPlan $mealPlan, string $email): Response
    {
        $member = User::where('email', Str::lower($email))->firstOrFail();

        abort_unless($mealPlan->isOwnedBy($request->user()) || $member->is($request->user()), 403);
        abort_if($mealPlan->isOwnedBy($member), 422, 'The owner cannot be removed.');
        abort_unless($mealPlan->hasMember($member), 404);

        DB::transaction(fn () => $mealPlan->removeMember($member));

        return response()->noContent();
    }
}
