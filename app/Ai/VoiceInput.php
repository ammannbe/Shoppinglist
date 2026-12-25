<?php

namespace App\Ai;

use App\Ai\Credentials\CredentialResolver;
use App\Models\User;

/**
 * Voice input (docs: AGENTS.md «Voice input»): available for a user with the AI features and a key for
 * transcriptions; used only after the user's own opt-in (`preferences.voice_input`, checked on the server
 * too). The privacy text names the providers of the resolved keys (transcription and interpretation, both when
 * they differ) with the region the configuration backs.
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
     * Name and region of the provider transcribing for the user («Mistral, EU»), null without one. Kept in `/me`
     * for app versions that only know one provider; newer ones build the text from `providers`.
     */
    public static function providerLabel(?User $user): ?string
    {
        $provider = self::provider($user, AiCapability::TRANSCRIBE);
        if ($provider === null) {
            return null;
        }

        return $provider['region'] ? "{$provider['name']}, {$provider['region']}" : $provider['name'];
    }

    /**
     * The providers the voice input sends data to, from the resolved credentials of each capability: the audio
     * goes only to the one of `transcribe`, the sentences and the names of the entries only to the one of
     * `text`. One entry when both are the same provider and region. `region` is only a claim the configuration
     * backs (OpenAI: USA; Mistral: EU for the EU endpoint), otherwise null (no region named).
     *
     * @return list<array{name: string, region: ?string, uses: list<string>}>
     */
    public static function providers(?User $user): array
    {
        $providers = [];
        foreach ([AiCapability::TRANSCRIBE, AiCapability::TEXT] as $capability) {
            $provider = self::provider($user, $capability);
            if ($provider === null) {
                continue;
            }
            $key = $provider['name']."\0".$provider['region'];
            $providers[$key] ??= [...$provider, 'uses' => []];
            $providers[$key]['uses'][] = $capability;
        }

        return array_values($providers);
    }

    /**
     * @return array{name: string, region: ?string}|null
     */
    private static function provider(?User $user, string $capability): ?array
    {
        $credentials = app(CredentialResolver::class)->resolve($user, $capability);
        if ($credentials === null) {
            return null;
        }
        $provider = $credentials->provider;
        $region = $credentials->region !== null
            ? (AiConfig::get($provider, 'region_labels')[$credentials->region] ?? null)
            : AiConfig::get($provider, 'region_label');

        return ['name' => AiConfig::get($provider, 'label') ?: ucfirst($provider), 'region' => $region ?: null];
    }

    /**
     * `/me` `voice`: null when not available, else the providers for the privacy text, the opt-in and the limits.
     *
     * @return array{provider: ?string, providers: list<array{name: string, region: ?string, uses: list<string>}>, enabled: bool, audio_seconds_per_day: int, max_clip_seconds: int}|null
     */
    public static function state(?User $user): ?array
    {
        if (! self::available($user)) {
            return null;
        }

        return [
            'provider' => self::providerLabel($user),
            'providers' => self::providers($user),
            'enabled' => self::optedIn($user),
            'audio_seconds_per_day' => VoiceLimits::audioSecondsPerDay(),
            'max_clip_seconds' => (int) config('ai.voice.max_clip_seconds', 30),
        ];
    }
}
