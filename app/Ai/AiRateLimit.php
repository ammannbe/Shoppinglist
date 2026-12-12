<?php

namespace App\Ai;

use App\Models\User;
use Illuminate\Support\Facades\RateLimiter;

/**
 * The per-user budget of the AI requests (the global key is paid by the app): the named limiter `ai`
 * (route middleware `throttle:ai`) and the AI requests outside those routes (the plan sheet's typed
 * dishes, PlannerController::typedDish) count against the same attempts.
 */
class AiRateLimit
{
    public const NAME = 'ai';

    public const PER_HOUR = 60;

    /**
     * The key ThrottleRequests uses for the named limiter (md5 of name + limit key).
     */
    public static function key(User $user): string
    {
        return md5(self::NAME.$user->id);
    }

    /**
     * Counts one AI request outside the `throttle:ai` routes; false when the budget is used up.
     */
    public static function attempt(User $user): bool
    {
        if (RateLimiter::tooManyAttempts(self::key($user), self::PER_HOUR)) {
            return false;
        }
        RateLimiter::hit(self::key($user), 3600);

        return true;
    }
}
