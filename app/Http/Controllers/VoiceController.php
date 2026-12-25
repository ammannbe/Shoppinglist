<?php

namespace App\Http\Controllers;

use App\Ai\AiException;
use App\Ai\AiGateway;
use App\Ai\Assistant;
use App\Ai\AudioClip;
use App\Ai\TranscriptionRequest;
use App\Ai\VoiceDebugClips;
use App\Ai\VoiceInput;
use App\Ai\VoiceLimits;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\UploadedFile;

/**
 * Voice input (AGENTS.md «Voice input»): one recorded clip (a sentence, cut at a speech pause on the device)
 * to text through the AI gateway. The clip is kept in memory for the request and its temporary upload file is
 * deleted right after; nothing of the audio or the text is stored or logged (ai_usages only counts it), except with the
 * local debug switch AI_VOICE_DEBUG_KEEP_CLIPS (VoiceDebugClips: only with APP_ENV=local, never in production).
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

            $result = null;
            try {
                $result = $gateway->transcribe('voice.transcribe', $user, new TranscriptionRequest($clip, 'de', $validated['keywords'] ?? []));
            } finally {
                // Counted also when the provider failed after receiving the audio.
                VoiceLimits::recordAudio($user, $seconds);
                // Local debugging only (AI_VOICE_DEBUG_KEEP_CLIPS, refused unless APP_ENV=local): replay with voice:compare.
                VoiceDebugClips::keep($clip, $result, 'de', $validated['keywords'] ?? []);
            }

            return response()->json(['text' => trim((string) $result->text)]);
        } catch (AiException $e) {
            return response()->json(array_filter(['message' => __($e->getMessage()), 'reason' => $e->reason]) + $e->context, $e->status);
        } finally {
            $this->forget($file);
        }
    }

    /** Longest text of the new sentences of one interpretation (characters). */
    public const MAX_SENTENCE_CHARS = 1000;

    /**
     * New sentences of the Vorrat's voice input → operations on the items of the chosen scope (Assistant::voicePantry).
     * The device sends only short refs (`i1` …), names, amounts and units of the scope's items, the names of its places
     * and units and its current preview in short form: no ids, e-mails or households. For the transcript repair also
     * product names (`vocabulary`) and its local guesses (`hints`); the answer has `corrections` and `unclear` besides
     * the operations. Counted by `throttle:voice` (interpretations per day), metered as `voice.interpret`.
     */
    public function interpret(Request $request, Assistant $assistant): JsonResponse
    {
        $user = $request->user();
        $validated = $request->validate([
            'mode' => ['required', 'in:add,use,inventory'],
            'sentences' => ['required', 'array', 'min:1', 'max:30'],
            'sentences.*' => ['required', 'string', 'max:'.self::MAX_SENTENCE_CHARS],
            'items' => ['present', 'array', 'max:300'],
            'items.*.ref' => ['required', 'string', 'regex:/^i[0-9]{1,4}$/', 'distinct'],
            'items.*.name' => ['required', 'string', 'max:120'],
            'items.*.amount' => ['nullable', 'numeric', 'min:0', 'max:100000'],
            'items.*.unit' => ['nullable', 'string', 'max:30'],
            'preview' => ['sometimes', 'array', 'max:100'],
            'preview.*.ref' => ['nullable', 'string', 'regex:/^i[0-9]{1,4}$/'],
            'preview.*.name' => ['required', 'string', 'max:120'],
            'preview.*.op' => ['required', 'in:'.implode(',', Assistant::VOICE_OPS)],
            'preview.*.amount' => ['nullable', 'numeric', 'min:0', 'max:100000'],
            'preview.*.unit' => ['nullable', 'string', 'max:30'],
            'places' => ['sometimes', 'array', 'max:30'],
            'places.*' => ['string', 'max:120'],
            'units' => ['sometimes', 'array', 'max:60'],
            'units.*' => ['string', 'max:30'],
            // Transcript repair: product names of the device (local guesses first) and the local guesses.
            'vocabulary' => ['sometimes', 'array', 'max:'.Assistant::VOICE_VOCABULARY],
            'vocabulary.*' => ['string', 'max:120'],
            'hints' => ['sometimes', 'array', 'max:'.Assistant::VOICE_HINTS],
            'hints.*.heard' => ['required', 'string', 'max:60'],
            'hints.*.candidates' => ['present', 'array', 'max:5'],
            'hints.*.candidates.*' => ['string', 'max:120'],
        ]);
        if (mb_strlen(implode("\n", $validated['sentences'])) > self::MAX_SENTENCE_CHARS) {
            return response()->json(['message' => __('Too much text at once.'), 'errors' => ['sentences' => [__('Too much text at once.')]]], 422);
        }
        if (! VoiceInput::optedIn($user)) {
            return response()->json(['message' => __('Turn on the voice input first.'), 'reason' => 'opt_in'], 403);
        }
        $clean = fn (array $rows, array $keys) => array_map(fn (array $row) => array_intersect_key($row + array_fill_keys($keys, null), array_flip($keys)), $rows);

        try {
            $result = $assistant->for($user)->voicePantry(
                array_values($validated['sentences']),
                $clean($validated['items'], ['ref', 'name', 'amount', 'unit']),
                $clean($validated['preview'] ?? [], ['ref', 'name', 'op', 'amount', 'unit']),
                array_values($validated['places'] ?? []),
                array_values($validated['units'] ?? []),
                $validated['mode'],
                Assistant::SWISS_GERMAN,
                array_values($validated['vocabulary'] ?? []),
                $clean($validated['hints'] ?? [], ['heard', 'candidates']),
            );

            return response()->json($result);
        } catch (AiException $e) {
            return response()->json(array_filter(['message' => __($e->getMessage()), 'reason' => $e->reason]) + $e->context, $e->status);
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
