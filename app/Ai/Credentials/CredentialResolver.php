<?php

namespace App\Ai\Credentials;

use App\Models\User;

/**
 * Finds the key for one AI request of a user (null: system requests like the offers import) and a
 * capability (App\Ai\AiCapability). Null = this resolver has none, the next one is asked
 * (CredentialChain). Resolvers must be cheap (also used for the /me flags) and must take the
 * provider and region only from App\Ai\AiConfig (allowlist), never a URL.
 */
interface CredentialResolver
{
    public function resolve(?User $user, string $capability): ?Credentials;
}
