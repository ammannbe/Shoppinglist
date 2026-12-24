<?php

namespace App\Ai\Credentials;

use SensitiveParameter;

/**
 * Key and endpoint of one AI request. `source`: whose key it is (global = the app's shared key, metered
 * and capped per user; user_app / user_account = a key of the user, later). The base URL always comes
 * from config/ai.php (App\Ai\AiConfig::baseUrl), never from the user.
 */
final class Credentials
{
    public const GLOBAL = 'global';

    /** Later: a key the user stored in this app (encrypted like users.recipes_connection). */
    public const USER_APP = 'user_app';

    /** Later: a key of the user managed by the AccountManager. */
    public const USER_ACCOUNT = 'user_account';

    public function __construct(
        public readonly string $provider,
        #[SensitiveParameter] public readonly string $key,
        public readonly string $baseUrl,
        public readonly string $source = self::GLOBAL,
        public readonly ?string $region = null,
    ) {}

    /**
     * @return array<string, mixed>
     */
    public function __debugInfo(): array
    {
        return ['provider' => $this->provider, 'key' => '***', 'baseUrl' => $this->baseUrl, 'source' => $this->source, 'region' => $this->region];
    }
}
