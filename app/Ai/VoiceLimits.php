<?php

namespace App\Ai;

use App\Models\User;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;

/**
 * Limits of the voice input per user (config ai.voice): the named limiter `voice` (route middleware
 * `throttle:voice`: interpretations per day, transcriptions per minute) and the seconds of audio per day,
 * counted in the cache like AiRateLimit (Europe/Zurich day). The monthly budget (AiBudget) applies too.
 */
class VoiceLimits
{
    public const NAME = 'voice';

    public static function audioSecondsPerDay(): int
    {
        return max(0, (int) config('ai.voice.audio_seconds_per_day', 1200));
    }

    /**
     * The limit of the named limiter: `voice.interpret` per day, the transcriptions per minute.
     */
    public static function limit(Request $request): Limit
    {
        $id = (string) $request->user()?->id;
        if ($request->routeIs('voice.interpret')) {
            return Limit::perDay(max(1, (int) config('ai.voice.interpretations_per_day', 300)))->by('voice-interpret:'.$id)
                ->response(fn () => response()->json(['message' => __('You have used the voice input a lot today. It is available again tomorrow.'), 'reason' => 'voice_limit'], 429));
        }

        return Limit::perMinute(max(1, (int) config('ai.voice.transcriptions_per_minute', 30)))->by('voice-transcribe:'.$id)
            ->response(fn () => response()->json(['message' => __('Too many recordings in a short time. Please wait a moment.'), 'reason' => 'voice_limit'], 429));
    }

    public static function audioSecondsUsed(User $user): int
    {
        return (int) Cache::get(self::key($user), 0);
    }

    /**
     * Refuses a clip that would go beyond today's seconds (429, AiException).
     *
     * @throws AiException
     */
    public static function checkAudio(User $user, int $seconds): void
    {
        if (self::audioSecondsUsed($user) + max(1, $seconds) > self::audioSecondsPerDay()) {
            throw new AiException('You have used the voice input a lot today. It is available again tomorrow.', 429, 'voice_limit');
        }
    }

    public static function recordAudio(User $user, int $seconds): void
    {
        $key = self::key($user);
        Cache::add($key, 0, self::endOfDay());
        Cache::increment($key, max(1, $seconds));
    }

    private static function key(User $user): string
    {
        return 'voice-audio:'.$user->id.':'.Carbon::now('Europe/Zurich')->format('Y-m-d');
    }

    private static function endOfDay(): Carbon
    {
        return Carbon::now('Europe/Zurich')->endOfDay()->addHour();
    }
}
