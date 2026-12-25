<?php

namespace App\Ai;

use App\Ai\Credentials\CredentialResolver;
use App\Models\User;

/**
 * Voice input (docs: AGENTS.md «Voice input»): available for a user with the AI features and a key for
 * transcriptions; used only after the user's own opt-in (`preferences.voice_input`, checked on the server
 * too). The privacy text names the provider of the resolved key («aktuell Mistral, EU»).
 */
class VoiceInput
{
    public const PREFERENCE = 'voice_input';

    public static function available(?User $user): bool
    {
        return $user !== null && AiAccess::allows($user, AiCapability::TRANSCRIBE) && AiAccess::allows($user, AiCapability::TEXT);
    }

    public static function optedIn(?User $user): bool
    {
        return ($user?->preferences[self::PREFERENCE] ?? false) === true;
    }

    /**
     * Name and region of the provider transcribing for the user («Mistral, EU»), null without one.
     */
    public static function providerLabel(?User $user): ?string
    {
        $credentials = app(CredentialResolver::class)->resolve($user, AiCapability::TRANSCRIBE);
        if ($credentials === null) {
            return null;
        }
        $provider = $credentials->provider;
        $name = AiConfig::get($provider, 'label') ?: ucfirst($provider);
        $region = $credentials->region !== null
            ? (AiConfig::get($provider, 'region_labels')[$credentials->region] ?? $credentials->region)
            : AiConfig::get($provider, 'region_label');

        return $region ? "{$name}, {$region}" : $name;
    }

    /**
     * `/me` `voice`: null when not available, else the provider for the privacy text, the opt-in and the limits.
     *
     * @return array{provider: ?string, enabled: bool, audio_seconds_per_day: int, max_clip_seconds: int}|null
     */
    public static function state(?User $user): ?array
    {
        if (! self::available($user)) {
            return null;
        }

        return [
            'provider' => self::providerLabel($user),
            'enabled' => self::optedIn($user),
            'audio_seconds_per_day' => VoiceLimits::audioSecondsPerDay(),
            'max_clip_seconds' => (int) config('ai.voice.max_clip_seconds', 30),
        ];
    }
}
