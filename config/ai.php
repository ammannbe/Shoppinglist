<?php

/*
|--------------------------------------------------------------------------
| AI providers (App\Ai)
|--------------------------------------------------------------------------
|
| One provider for every capability (AI_PROVIDER, default openai), optionally another one per capability:
| text (JSON answers from text), vision (the same with photos or PDFs), transcribe (speech to text).
| Empty override = AI_PROVIDER. Only the providers listed here can be used (allowlist, no free base URLs:
| keys of users added later choose a provider and a region, never a URL).
|
| A deploy without new .env values behaves as before: OpenAI with OPENAI_API_KEY, OPENAI_MODEL,
| OPENAI_REASONING_EFFORT, OPENAI_URL, OPENAI_TIMEOUT. config/services.php `openai` stays as their legacy
| alias and wins over the same values here (App\Ai\AiConfig::get), so runtime changes there still apply.
|
| Keys: only the global key per provider for now (App\Ai\Credentials\GlobalKeyResolver, source `global`).
| See AGENTS.md «AI providers» for the planned own keys of users.
|
*/

return [

    'provider' => env('AI_PROVIDER', 'openai'),

    // Per capability; empty = AI_PROVIDER.
    'capabilities' => [
        'text' => env('AI_TEXT_PROVIDER') ?: null,
        'vision' => env('AI_VISION_PROVIDER') ?: null,
        'transcribe' => env('AI_TRANSCRIBE_PROVIDER') ?: null,
    ],

    // Retries of one request on 429, 5xx and connection errors (never on 400/401/402/403). Waits Retry-After
    // if the provider sends it (a longer one than max_wait_ms is not waited for), else base_ms, 2 × base_ms.
    'retry' => [
        'times' => (int) env('AI_RETRIES', 2),
        'base_ms' => (int) env('AI_RETRY_BASE_MS', 1000),
        'max_wait_ms' => (int) env('AI_RETRY_MAX_WAIT_MS', 20000),
    ],

    /*
     * Per-user monthly budget of the app's shared key (requests with key source `global`; own keys of users
     * later are metered, never capped). USD (the providers bill in USD; ai_usages.cost_micros are USD
     * micros), e.g. AI_USER_MONTHLY_BUDGET=2.50. Empty = unlimited (default). The month runs in `timezone`.
     * `estimate_micros`: added to the month's cost before a request (its cost is known only afterwards).
     */
    'budget' => [
        'monthly_usd' => is_numeric(env('AI_USER_MONTHLY_BUDGET')) ? (float) env('AI_USER_MONTHLY_BUDGET') : null,
        'timezone' => 'Europe/Zurich',
        'estimate_micros' => ['text' => 2000, 'vision' => 5000, 'transcribe' => 1000],
    ],

    /*
     * Voice input (POST /voice/transcribe, POST /voice/interpret; App\Ai\VoiceLimits, limiter `voice`): per user and
     * day (Europe/Zurich) at most `audio_seconds_per_day` seconds of audio (default 20 minutes) and
     * `interpretations_per_day` interpretations; `transcriptions_per_minute` against loops. One clip: at most
     * `max_clip_seconds` long and `max_clip_kb` large (16 kHz mono WAV of 30 s ≈ 960 KB). The monthly budget above
     * applies too.
     */
    'voice' => [
        'audio_seconds_per_day' => (int) env('AI_VOICE_AUDIO_SECONDS_PER_DAY', 1200),
        'interpretations_per_day' => (int) env('AI_VOICE_INTERPRETATIONS_PER_DAY', 300),
        'transcriptions_per_minute' => (int) env('AI_VOICE_TRANSCRIPTIONS_PER_MINUTE', 30),
        'max_clip_seconds' => 30,
        'max_clip_kb' => 2048,
        /*
         * LOCAL DEBUGGING ONLY, NEVER IN PRODUCTION: keeps every uploaded clip in storage/app/voice-debug
         * (<timestamp>-<n>.<ext> + a line in clips.jsonl with transcript, provider, model and hints) so own dialect
         * recordings can be replayed with `artisan voice:compare`. Refused (and logged as warning) unless
         * APP_ENV=local; otherwise audio is never stored. The folder is git-ignored (storage/app/.gitignore).
         */
        'debug_keep_clips' => (bool) env('AI_VOICE_DEBUG_KEEP_CLIPS', false),
        'debug_path' => storage_path('app/voice-debug'),
    ],

    // ai_usages rows older than this are removed (ai:prune-usage, daily).
    'usage' => [
        'retention_months' => (int) env('AI_USAGE_RETENTION_MONTHS', 24),
    ],

    /*
     * Prices in USD: per 1M tokens (input, cached_input, output; reasoning tokens are part of the output) or per
     * audio minute (audio_minute). `region_surcharge`: factor of a region's price. Unknown model = no cost
     * (null) and a warning. Change `version` with the prices (stored per row as price_version).
     *
     * OpenAI, developers.openai.com/api/docs/pricing (Standard, «Short» ≤ 272k input tokens), read 2026-12-24:
     * gpt-6-luna 0.10 / 0.01 / 0.50. gpt-transcribe: developers.openai.com/api/docs/models/gpt-transcribe
     * «Price $0.0045», taken as per minute (estimate; the API reports tokens).
     * Mistral, docs.mistral.ai/inference/pricing and the model cards, read 2026-12-24: Mistral Small 4 0.15 / –
     * (no cached price, cached tokens at the input price) / 0.60; Mistral 5 Nano 0.105 / 0.0125 / 0.30; Mistral 5
     * Flash 0.21 / 0.025 / 0.60; Voxtral Mini Transcribe 3 0.0035 per minute; EU regional inference +10 %.
     * Read 2026-12-25: whisper-1 0.006 per minute (OpenAI pricing page, «Whisper»); Voxtral Mini Transcribe 3.1 0.0035,
     * Voxtral Small Transcribe 3 / 3.1 0.004 per minute (docs.mistral.ai/models/voxtral-*-transcribe-3-*, release
     * notes 2026-12-21).
     */
    'prices' => [
        'version' => '2026-12-25',
        'openai' => [
            'gpt-6-luna' => ['input' => 0.10, 'cached_input' => 0.01, 'output' => 0.50],
            'gpt-transcribe' => ['audio_minute' => 0.0045],
            'whisper-1' => ['audio_minute' => 0.006],
        ],
        'mistral' => [
            'region_surcharge' => ['eu' => 1.1],
            'mistral-small-2603' => ['input' => 0.15, 'output' => 0.60],
            'mistral-small-latest' => ['input' => 0.15, 'output' => 0.60],
            'mistral-5-nano' => ['input' => 0.105, 'cached_input' => 0.0125, 'output' => 0.30],
            'mistral-5-flash' => ['input' => 0.21, 'cached_input' => 0.025, 'output' => 0.60],
            'voxtral-mini-transcribe-3-0' => ['audio_minute' => 0.0035],
            'voxtral-mini-transcribe-3-1' => ['audio_minute' => 0.0035],
            'voxtral-small-transcribe-3-0' => ['audio_minute' => 0.004],
            'voxtral-small-transcribe-3-1' => ['audio_minute' => 0.004],
        ],
    ],

    'providers' => [

        'openai' => [
            'driver' => 'responses',
            // Named in the privacy text of the voice input («aktuell OpenAI, USA», «an OpenAI (USA)»).
            'label' => 'OpenAI',
            'region_label' => 'USA',
            'key' => env('OPENAI_API_KEY'),
            'url' => env('OPENAI_URL', 'https://api.openai.com/v1'),
            'timeout' => (int) env('OPENAI_TIMEOUT', 150),
            // Default model of text and vision (the former single model). Models: empty = the default.
            'model' => env('OPENAI_MODEL', 'gpt-6-luna'),
            'models' => [
                'text' => env('OPENAI_TEXT_MODEL') ?: null,
                'vision' => env('OPENAI_VISION_MODEL') ?: null,
                // Verified 2026-12-24 (developers.openai.com/api/docs/guides/speech-to-text): gpt-transcribe is the
                // recommended file model (`languages[]`, `keywords[]`); whisper-1 and gpt-4o-*-transcribe shut down
                // 2027-02-26 (they take `language` and `prompt`).
                'transcribe' => env('OPENAI_TRANSCRIBE_MODEL') ?: 'gpt-transcribe',
            ],
            // Sent only to models matching a pattern of reasoning_models (gpt-5 and later, o-series); empty = never.
            // Pattern => allowed efforts (null = any; an effort not allowed becomes the first one, the cheapest).
            'reasoning_effort' => env('OPENAI_REASONING_EFFORT', 'low'),
            'reasoning_models' => ['/^gpt-([5-9]|\d{2,})/' => null, '/^o\d/' => null],
            // OpenAI only: `store: false` (no stored responses) and, if on, a hashed user id as
            // `safety_identifier` (abuse is attributed to the user, not to the shared key). Off = as before.
            'store' => false,
            'safety_identifier' => (bool) env('OPENAI_SAFETY_IDENTIFIER', false),
        ],

        /*
         * Mistral (https://docs.mistral.ai, read 2026-12-24). Verified there:
         * - Responses API `POST /v1/responses` (docs.mistral.ai/api/endpoint/responses): the same input parts
         *   (input_text, input_image with detail, input_file with file_data), `text.format` json_schema with
         *   strict, `reasoning.effort`, usage with input_tokens_details.cached_tokens and
         *   output_tokens_details.reasoning_tokens; responses are not stored (no `store` sent).
         * - Transcription `POST /v1/audio/transcriptions` (docs.mistral.ai/api/endpoint/audio/transcriptions):
         *   multipart `file`, `model`, `language`, `context_bias` (list of strings); usage.prompt_audio_seconds.
         * - Regions (docs.mistral.ai/inference/regional-inference): api.eu.mistral.ai (EU/EFTA data centers,
         *   +10 % price), api.mistral.ai (global); regional endpoints serve only models hosted there.
         * - Models (docs.mistral.ai/models): mistral-small-2603 (Mistral Small 4, GA, text + image input,
         *   structured outputs, document QnA, `reasoning_effort` per docs.mistral.ai/inference/conversations/reasoning);
         *   mistral-5-nano / mistral-5-flash (Mistral 5, public preview, text + image, structured outputs,
         *   reasoning output; `reasoning_effort` not documented for them); voxtral-mini-transcribe-3-0
         *   (public preview, transcription, context biasing, $0.0035/min).
         * Checked with a real key on 2026-12-24 (EU endpoint, GET /v1/models): mistral-small-2603, mistral-5-nano,
         * mistral-5-flash (vision, reasoning), voxtral-mini-transcribe-3-0 and -3-1 are listed; mistral-small-2603
         * refuses reasoning effort `low` (400: only `none` or `high`); with `none` strict json_schema through the
         * Responses API works (nullable types and enums of Assistant::readOffers), also with an image, usage as
         * above. Transcription with voxtral-mini-transcribe-3-0: `language=de`, `context_bias` as repeated fields
         * accepted (200, more input tokens), usage.prompt_audio_seconds returned (whole seconds).
         * Not verified: PDFs as input_file, the request id header, `reasoning_effort` of Mistral 5.
         */
        'mistral' => [
            'driver' => 'responses',
            'label' => 'Mistral',
            // Region named in the privacy text: only the EU endpoint makes a claim (global = no region named).
            'region_labels' => ['eu' => 'EU'],
            'key' => env('MISTRAL_API_KEY'),
            'region' => env('MISTRAL_REGION') ?: 'eu',
            'urls' => [
                'eu' => 'https://api.eu.mistral.ai/v1',
                'global' => 'https://api.mistral.ai/v1',
            ],
            'timeout' => (int) env('MISTRAL_TIMEOUT', 150),
            'model' => env('MISTRAL_MODEL') ?: 'mistral-small-2603',
            'models' => [
                'text' => env('MISTRAL_TEXT_MODEL') ?: null,
                'vision' => env('MISTRAL_VISION_MODEL') ?: null,
                'transcribe' => env('MISTRAL_TRANSCRIBE_MODEL') ?: 'voxtral-mini-transcribe-3-0',
            ],
            // Empty = never sent (like OPENAI_REASONING_EFFORT).
            'reasoning_effort' => env('MISTRAL_REASONING_EFFORT', 'none'),
            // Documented with reasoning_effort: Small 4 and Medium 3.5 (`none` or `high`, Small 4 refuses `low`),
            // Large 4 (`low`, `medium`, `high`); not Mistral 5, not Ministral.
            'reasoning_models' => [
                '/^mistral-small-(2603|latest)$/' => ['none', 'high'],
                '/^mistral-medium-3[-.]5/' => ['none', 'high'],
                '/^mistral-large-(4|latest)/' => ['low', 'medium', 'high'],
            ],
        ],

    ],

];
