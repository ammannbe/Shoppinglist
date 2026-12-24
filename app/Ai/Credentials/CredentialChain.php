<?php

namespace App\Ai\Credentials;

use App\Models\User;

/**
 * Asks the resolvers in order, the first key found wins. Bound in AppServiceProvider with the global key
 * only. Planned order (own keys of users, not built yet):
 *
 * 1. UserAppKeyResolver: a key the user stored in this app (for users or apps without the AccountManager),
 *    encrypted in a users column like `recipes_connection` (EncryptedArrayOrNull: provider, region, key),
 *    source Credentials::USER_APP.
 * 2. AccountKeyResolver: a key of the user from the AccountManager (cached, never fetched per request
 *    without a cache), source Credentials::USER_ACCOUNT.
 * 3. GlobalKeyResolver: the app's key, source Credentials::GLOBAL (metered and capped per user).
 *
 * Own keys choose a provider of App\Ai\AiConfig::PROVIDERS and a region, never a base URL.
 */
class CredentialChain implements CredentialResolver
{
    /**
     * @param  list<CredentialResolver>  $resolvers
     */
    public function __construct(private array $resolvers) {}

    public function resolve(?User $user, string $capability): ?Credentials
    {
        foreach ($this->resolvers as $resolver) {
            $credentials = $resolver->resolve($user, $capability);
            if ($credentials !== null) {
                return $credentials;
            }
        }

        return null;
    }
}
