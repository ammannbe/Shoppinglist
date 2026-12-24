<?php

namespace App\Ai;

/**
 * Reads config/ai.php: the provider of a capability, its key, base URL, models and reasoning effort.
 * OpenAI's former values in config/services.php `openai` (same OPENAI_* variables) win, so changes there
 * at runtime still apply.
 */
class AiConfig
{
    /** The providers that can be used at all (no other base URLs). */
    public const PROVIDERS = ['openai', 'mistral'];

    /** Values of config/services.php `openai` read in place of ai.providers.openai.* */
    private const OPENAI_LEGACY = ['key', 'url', 'model', 'reasoning_effort', 'timeout'];

    /**
     * The provider of a capability: its override, else AI_PROVIDER.
     */
    public static function providerFor(string $capability): string
    {
        return strtolower(trim((string) (config("ai.capabilities.{$capability}") ?: config('ai.provider') ?: 'openai')));
    }

    public static function known(string $provider): bool
    {
        return in_array($provider, self::PROVIDERS, true);
    }

    public static function get(string $provider, string $key, mixed $default = null): mixed
    {
        if ($provider === 'openai' && in_array($key, self::OPENAI_LEGACY, true) && array_key_exists($key, (array) config('services.openai'))) {
            return config("services.openai.{$key}") ?? $default;
        }

        return config("ai.providers.{$provider}.{$key}", $default);
    }

    public static function key(string $provider): ?string
    {
        $key = self::known($provider) ? self::get($provider, 'key') : null;

        return filled($key) ? (string) $key : null;
    }

    /**
     * Base URL of the provider (no trailing slash), for Mistral of the region (default MISTRAL_REGION);
     * null for an unknown provider or region.
     */
    public static function baseUrl(string $provider, ?string $region = null): ?string
    {
        if (! self::known($provider)) {
            return null;
        }
        $urls = self::get($provider, 'urls');
        if (is_array($urls)) {
            $region = strtolower(trim((string) ($region ?? self::get($provider, 'region') ?? '')));
            $url = $urls[$region] ?? null;
        } else {
            $url = self::get($provider, 'url');
        }

        return filled($url) ? rtrim((string) $url, '/') : null;
    }

    public static function region(string $provider): ?string
    {
        return is_array(self::get($provider, 'urls')) ? strtolower(trim((string) self::get($provider, 'region'))) : null;
    }

    /**
     * Model of a capability: its own setting, else the provider's default model (text, vision).
     */
    public static function model(string $provider, string $capability): ?string
    {
        $model = self::get($provider, "models.{$capability}");
        if (blank($model) && $capability !== AiCapability::TRANSCRIBE) {
            $model = self::get($provider, 'model');
        }

        return filled($model) ? (string) $model : null;
    }

    /**
     * The reasoning effort to send, or null when it is empty or the model does not take it. A model with a list
     * of allowed efforts gets the configured one if listed, else the first of the list (the cheapest).
     */
    public static function reasoningEffort(string $provider, string $model): ?string
    {
        $effort = self::get($provider, 'reasoning_effort');
        if (blank($effort)) {
            return null;
        }
        foreach ((array) self::get($provider, 'reasoning_models', []) as $pattern => $allowed) {
            if (is_int($pattern)) {
                [$pattern, $allowed] = [$allowed, null];
            }
            if (@preg_match((string) $pattern, $model) === 1) {
                $allowed = array_values((array) $allowed);

                return $allowed === [] || in_array($effort, $allowed, true) ? (string) $effort : (string) $allowed[0];
            }
        }

        return null;
    }

    public static function timeout(string $provider): int
    {
        return max(1, (int) self::get($provider, 'timeout', 150));
    }
}
