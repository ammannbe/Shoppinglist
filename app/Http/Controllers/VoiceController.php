<?php

namespace App\Http\Controllers;

use App\Ai\AiException;
use App\Ai\AiGateway;
use App\Ai\AudioClip;
use App\Ai\TranscriptionRequest;
use App\Ai\VoiceInput;
use App\Ai\VoiceLimits;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\UploadedFile;

/**
 * Voice input (AGENTS.md «Voice input»): one recorded clip (a sentence, cut at a speech pause on the device)
 * to text through the AI gateway. The clip is kept in memory for the request and its temporary upload file is
 * deleted right after; nothing of the audio or the text is stored or logged (ai_usages only counts it).
 * Needs the user's opt-in (preferences.voice_input), the AI feature (EnsureAiFeature) and the limits
 * (throttle:voice, VoiceLimits audio seconds per day, AiBudget per month).
 */
class VoiceController extends Controller
{
    /** Detected types of the containers browsers record (MediaRecorder) => [extension, type sent to the provider]. */
    public const TYPES = [
        'audio/webm' => ['webm', 'audio/webm'],
        'video/webm' => ['webm', 'audio/webm'],
        'audio/ogg' => ['ogg', 'audio/ogg'],
        'application/ogg' => ['ogg', 'audio/ogg'],
        'audio/mp4' => ['mp4', 'audio/mp4'],
        'video/mp4' => ['mp4', 'audio/mp4'],
        'audio/x-m4a' => ['m4a', 'audio/mp4'],
        'audio/m4a' => ['m4a', 'audio/mp4'],
        'audio/aac' => ['aac', 'audio/aac'],
        'audio/wav' => ['wav', 'audio/wav'],
        'audio/x-wav' => ['wav', 'audio/wav'],
        'audio/wave' => ['wav', 'audio/wav'],
        'audio/vnd.wave' => ['wav', 'audio/wav'],
    ];

    public function transcribe(Request $request, AiGateway $gateway): JsonResponse
    {
        $user = $request->user();
        $maxSeconds = (int) config('ai.voice.max_clip_seconds', 30);
        $validated = $request->validate([
            'audio' => ['required', 'file', 'max:'.(int) config('ai.voice.max_clip_kb', 2048)],
            'duration_ms' => ['required', 'integer', 'min:1', 'max:'.($maxSeconds * 1000)],
            'keywords' => ['sometimes', 'array', 'max:'.TranscriptionRequest::MAX_KEYWORDS],
            'keywords.*' => ['string', 'max:'.TranscriptionRequest::MAX_KEYWORD_LENGTH],
        ]);
        /** @var UploadedFile $file */
        $file = $validated['audio'];

        try {
            if (! VoiceInput::optedIn($user)) {
                return response()->json(['message' => __('Turn on the voice input first.'), 'reason' => 'opt_in'], 403);
            }
            $type = self::TYPES[$file->getMimeType()] ?? null;
            if ($type === null) {
                return response()->json(['message' => __('This recording format is not supported.'), 'reason' => 'format'], 422);
            }
            $seconds = (int) ceil($validated['duration_ms'] / 1000);
            VoiceLimits::checkAudio($user, $seconds);
            $clip = new AudioClip((string) file_get_contents($file->getRealPath()), 'clip.'.$type[0], $type[1], (int) $validated['duration_ms']);
            $this->forget($file);

            try {
                $result = $gateway->transcribe('voice.transcribe', $user, new TranscriptionRequest($clip, 'de', $validated['keywords'] ?? []));
            } finally {
                // Counted also when the provider failed after receiving the audio.
                VoiceLimits::recordAudio($user, $seconds);
            }

            return response()->json(['text' => trim((string) $result->text)]);
        } catch (AiException $e) {
            return response()->json(array_filter(['message' => __($e->getMessage()), 'reason' => $e->reason]) + $e->context, $e->status);
        } finally {
            $this->forget($file);
        }
    }

    /** Deletes the temporary upload right away (PHP would at the end of the request). */
    private function forget(UploadedFile $file): void
    {
        $path = $file->getRealPath();
        if ($path && is_file($path)) {
            @unlink($path);
        }
    }
}
