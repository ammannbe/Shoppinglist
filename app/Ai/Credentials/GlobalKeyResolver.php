<?php

namespace App\Ai\Credentials;

use App\Ai\AiConfig;
use App\Models\User;

/**
 * The app's shared key of the provider configured for the capability (config/ai.php). Source `global`:
 * these requests are paid by the app.
 */
class GlobalKeyResolver implements CredentialResolver
{
    public function resolve(?User $user, string $capability): ?Credentials
    {
        $provider = AiConfig::providerFor($capability);
        $key = AiConfig::key($provider);
        $url = AiConfig::baseUrl($provider);
        if ($key === null || $url === null || AiConfig::model($provider, $capability) === null) {
            return null;
        }

        return new Credentials($provider, $key, $url, Credentials::GLOBAL, AiConfig::region($provider));
    }
}
