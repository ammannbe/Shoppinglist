<?php

namespace App\Ai;

use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Log;

/**
 * LOCAL DEBUGGING ONLY (AI_VOICE_DEBUG_KEEP_CLIPS, config ai.voice.debug_keep_clips, default off): keeps each clip of
 * POST /voice/transcribe as `<debug_path>/<Ymd-His>-<n>.<ext>` and appends one JSON line to `clips.jsonl` (file, time,
 * provider, model, language, hints, length, transcript, status), so own dialect recordings can be replayed with
 * `artisan voice:compare` against other providers and models. Refused unless APP_ENV=local (a warning is logged, the
 * clip is not stored): in production audio is never stored. Every kept clip logs a warning too. storage/app/voice-debug
 * is git-ignored (storage/app/.gitignore). No user id is written.
 */
class VoiceDebugClips
{
    public const INDEX = 'clips.jsonl';

    public static function enabled(): bool
    {
        if (! config('ai.voice.debug_keep_clips')) {
            return false;
        }
        if (! app()->environment('local')) {
            Log::warning('AI_VOICE_DEBUG_KEEP_CLIPS is set outside APP_ENV=local and is ignored: voice clips are not stored.');

            return false;
        }

        return true;
    }

    public static function path(): string
    {
        return rtrim((string) (config('ai.voice.debug_path') ?: storage_path('app/voice-debug')), '/');
    }

    /**
     * Keeps the clip and its transcript (null when the provider failed). Returns the file name, null when off.
     *
     * @param  list<string>  $keywords
     */
    public static function keep(AudioClip $clip, ?AiResult $result, ?string $language, array $keywords = []): ?string
    {
        if (! self::enabled()) {
            return null;
        }
        $dir = self::path();
        File::ensureDirectoryExists($dir);
        $extension = strtolower(pathinfo($clip->filename, PATHINFO_EXTENSION)) ?: 'webm';
        $stamp = now()->format('Ymd-His');
        $number = 1;
        while (file_exists("{$dir}/{$stamp}-{$number}.{$extension}")) {
            $number++;
        }
        $file = "{$stamp}-{$number}.{$extension}";
        file_put_contents("{$dir}/{$file}", $clip->contents);
        file_put_contents("{$dir}/".self::INDEX, json_encode([
            'file' => $file,
            'at' => now()->toIso8601String(),
            'provider' => $result?->provider,
            'model' => $result?->model,
            'language' => $language,
            'keywords' => array_values($keywords),
            'duration_ms' => $clip->durationMs,
            'text' => $result?->text,
            'status' => $result ? 'ok' : 'error',
        ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)."\n", FILE_APPEND | LOCK_EX);
        Log::warning("Voice debug: clip kept as {$file} (AI_VOICE_DEBUG_KEEP_CLIPS, local only, never in production).");

        return $file;
    }

    /**
     * The recorded line of a kept clip (by file name), null when unknown.
     *
     * @return array<string, mixed>|null
     */
    public static function recorded(string $file): ?array
    {
        $index = dirname($file).'/'.self::INDEX;
        if (! is_file($index)) {
            return null;
        }
        $name = basename($file);
        foreach (array_reverse(file($index, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: []) as $line) {
            $entry = json_decode($line, true);
            if (is_array($entry) && ($entry['file'] ?? null) === $name) {
                return $entry;
            }
        }

        return null;
    }
}
