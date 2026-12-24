<?php

namespace App\Ai;

use App\Ai\Credentials\CredentialResolver;
use App\Entitlements\Entitlements;
use App\Models\User;

/**
 * Whether AI requests can be made: a key for the capability (CredentialResolver: today the app's key of
 * the configured provider) and, for users, the feature shoppinglist.ai (App\Entitlements\Entitlements:
 * local setting or the AccountManager).
 */
class AiAccess
{
    public const FEATURE = 'shoppinglist.ai';

    /**
     * A key and a model for the capability (for the user, once own keys exist).
     */
    public static function configured(string $capability = AiCapability::TEXT, ?User $user = null): bool
    {
        return app(CredentialResolver::class)->resolve($user, $capability) !== null;
    }

    /**
     * The AI features (week planner, recipes) for this user: configured and unlocked.
     */
    public static function allows(?User $user, string $capability = AiCapability::TEXT): bool
    {
        return self::configured($capability, $user) && Entitlements::has($user, self::FEATURE);
    }

    /**
     * Configured, but not unlocked for this account (the app shows «not enabled for your account»).
     */
    public static function locked(?User $user, string $capability = AiCapability::TEXT): bool
    {
        return self::configured($capability, $user) && ! Entitlements::has($user, self::FEATURE);
    }
}
