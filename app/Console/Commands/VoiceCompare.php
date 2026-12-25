<?php

namespace App\Console\Commands;

use App\Ai\AiConfig;
use App\Ai\AiException;
use App\Ai\AiGateway;
use App\Ai\AudioClip;
use App\Ai\Providers\ProviderError;
use App\Ai\TranscriptionRequest;
use App\Ai\VoiceDebugClips;
use App\Http\Controllers\VoiceController;
use App\Models\AiUsage;
use App\Support\VoiceVocabulary;
use finfo;
use Illuminate\Console\Command;

/**
 * Evaluation of the transcription (manual, REAL requests, costs a little; never part of the tests): sends audio files
 * through the AI gateway (feature `voice.compare`, no user, metered in ai_usages) with each provider/model and prints
 * the transcripts side by side with latency, audio seconds, cost and, with a reference text, the similarity:
 * WER = word error rate of the normalised texts (lower case, ß as ss, punctuation dropped; 0 = equal) and «Zeichen» =
 * character similarity (1 − Levenshtein / longer length; 1 = equal). Files: audio files (also clips kept by
 * AI_VOICE_DEBUG_KEEP_CLIPS in storage/app/voice-debug, which show their recorded transcript) or a folder with a
 * manifest.json ([{file, <reference field>}], e.g. ~/Datasets/asr-samples/*). Nothing is changed.
 */
class VoiceCompare extends Command
{
    protected $signature = 'voice:compare {file* : audio files, or folders with a manifest.json}
        {--providers=openai,mistral : providers, each with its configured transcription model}
        {--model=* : provider:model or a model id (voxtral-* = mistral, gpt-*/whisper-* = openai); replaces --providers}
        {--reference= : the text said (one file)}
        {--reference-field=text : field of manifest.json with the reference}
        {--language=de : language hint, "none" for none}
        {--keywords=* : transcription hints (Mistral context_bias, OpenAI keywords)}
        {--pantry-hints : the pantry words of database/data/voice-vocabulary.json as hints}
        {--recorded-keywords : the hints recorded with a kept debug clip}
        {--prompt= : context text (OpenAI prompt, Mistral free-form context_bias entry)}
        {--limit=0 : at most this many files}
        {--json= : write all results to this JSON file}
        {--force : no question before more than 10 requests}';

    protected $description = 'Transcribe audio files with several providers/models and compare (real requests)';

    /** Containers the command reads in addition to the browsers' (VoiceController::TYPES). */
    private const EXTRA_TYPES = ['audio/mpeg' => ['mp3', 'audio/mpeg'], 'audio/mp3' => ['mp3', 'audio/mpeg'], 'audio/flac' => ['flac', 'audio/flac'], 'audio/x-flac' => ['flac', 'audio/flac']];

    public function handle(AiGateway $gateway): int
    {
        $models = $this->models();
        if ($models === null) {
            return self::FAILURE;
        }
        $files = $this->files();
        if ($files === []) {
            $this->error('No audio files found.');

            return self::FAILURE;
        }
        $requests = count($files) * count($models);
        $this->line("{$requests} real request(s): ".count($files).' file(s) × '.implode(', ', array_map(fn ($m) => "{$m[0]}:{$m[1]}", $models)));
        if ($requests > 10 && ! $this->option('force') && ! $this->confirm('Send them?', false)) {
            return self::FAILURE;
        }
        $language = in_array($this->option('language'), ['none', '', null], true) ? null : (string) $this->option('language');
        $results = [];
        foreach ($files as $file) {
            $recorded = VoiceDebugClips::recorded($file['path']);
            $keywords = [...$this->option('keywords'), ...($this->option('recorded-keywords') ? ($recorded['keywords'] ?? []) : [])];
            if ($this->option('pantry-hints')) {
                $keywords = [...$keywords, ...collect(VoiceVocabulary::groups())->flatMap(fn (array $group) => array_slice($group, 0, 2))];
            }
            $clip = $this->clip($file['path']);
            $seconds = $this->audioSeconds($file['path'], $clip->contents);
            $this->newLine();
            $this->info(basename($file['path']).($seconds ? sprintf(' (%.1f s)', $seconds) : ''));
            $rows = [];
            if ($file['reference'] !== null) {
                $rows[] = ['reference', '', '', '', '', '', $file['reference']];
            }
            if ($recorded) {
                $rows[] = ['recorded', "{$recorded['provider']}:{$recorded['model']}", '', '', '', '', (string) ($recorded['text'] ?? '–')];
            }
            foreach ($models as [$provider, $model]) {
                $result = $this->transcribe($gateway, $provider, $model, new TranscriptionRequest($clip, $language, $keywords, $this->option('prompt') ?: null), $seconds);
                $result += ['file' => basename($file['path']), 'reference' => $file['reference'], 'language' => $language, 'keywords' => count($keywords), 'prompt' => (bool) $this->option('prompt')];
                if ($file['reference'] !== null && $result['text'] !== null) {
                    $result['wer'] = round(self::wer($file['reference'], $result['text']), 3);
                    $result['chars'] = round(self::characterSimilarity($file['reference'], $result['text']), 3);
                }
                $results[] = $result;
                $rows[] = [
                    "{$provider}:{$model}", $result['ms'].' ms', $result['audio_s'] !== null ? sprintf('%.1f s', $result['audio_s']) : '?',
                    $result['cost_usd'] !== null ? sprintf('$%.5f', $result['cost_usd']) : '?',
                    isset($result['wer']) ? sprintf('%.2f', $result['wer']) : '', isset($result['chars']) ? sprintf('%.2f', $result['chars']) : '',
                    $result['text'] ?? 'FAILED: '.$result['error'],
                ];
            }
            $this->table(['', 'Latency', 'Audio', 'Cost', 'WER', 'Zeichen', 'Transcript'], $rows);
        }
        $this->summary($results);
        if ($path = $this->option('json')) {
            file_put_contents($path, json_encode($results, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)."\n");
            $this->line("Results written to {$path}.");
        }

        return self::SUCCESS;
    }

    /**
     * [provider, model] pairs, null after an error.
     *
     * @return list<array{0: string, 1: string}>|null
     */
    private function models(): ?array
    {
        $pairs = [];
        foreach ($this->option('model') ?: [] as $option) {
            [$provider, $model] = str_contains($option, ':') ? explode(':', $option, 2) : [str_starts_with($option, 'voxtral') ? 'mistral' : 'openai', $option];
            $pairs[] = [strtolower($provider), $model];
        }
        if ($pairs === []) {
            foreach (array_filter(array_map('trim', explode(',', (string) $this->option('providers')))) as $provider) {
                $pairs[] = [strtolower($provider), (string) AiConfig::get(strtolower($provider), 'models.transcribe')];
            }
        }
        foreach ($pairs as [$provider, $model]) {
            if (! AiConfig::known($provider) || $model === '') {
                $this->error("Unknown provider or model: {$provider}:{$model}");

                return null;
            }
            if (AiConfig::key($provider) === null) {
                $this->error("No key for {$provider} (set it in .env).");

                return null;
            }
        }

        return $pairs;
    }

    /** @return list<array{path: string, reference: ?string}> */
    private function files(): array
    {
        $files = [];
        foreach ($this->argument('file') as $argument) {
            $path = str_starts_with($argument, '/') || str_starts_with($argument, '~') ? $argument : base_path($argument);
            $path = preg_replace('#^~#', (string) getenv('HOME'), $path);
            if (is_dir($path)) {
                $manifest = is_file("{$path}/manifest.json") ? json_decode((string) file_get_contents("{$path}/manifest.json"), true) : [];
                foreach ((array) $manifest as $entry) {
                    if (is_array($entry) && isset($entry['file']) && is_file("{$path}/".basename($entry['file']))) {
                        $files[] = ['path' => "{$path}/".basename($entry['file']), 'reference' => $this->reference($entry)];
                    }
                }
            } elseif (is_file($path)) {
                $files[] = ['path' => $path, 'reference' => filled($this->option('reference')) ? (string) $this->option('reference') : null];
            } else {
                $this->warn("Not found: {$argument}");
            }
        }

        return (int) $this->option('limit') > 0 ? array_slice($files, 0, (int) $this->option('limit')) : $files;
    }

    /** @param  array<string, mixed>  $entry */
    private function reference(array $entry): ?string
    {
        $value = $entry[(string) $this->option('reference-field')] ?? null;

        return is_string($value) && $value !== '' ? $value : null;
    }

    private function clip(string $path): AudioClip
    {
        $contents = (string) file_get_contents($path);
        $mime = (new finfo(FILEINFO_MIME_TYPE))->buffer($contents) ?: 'application/octet-stream';
        [$extension, $type] = (VoiceController::TYPES + self::EXTRA_TYPES)[$mime] ?? [strtolower(pathinfo($path, PATHINFO_EXTENSION)) ?: 'webm', $mime];
        $seconds = $this->audioSeconds($path, $contents);

        return new AudioClip($contents, "clip.{$extension}", $type, $seconds ? (int) round($seconds * 1000) : null);
    }

    /**
     * One transcription with this provider and model (the configuration of this process only).
     *
     * @return array<string, mixed>
     */
    private function transcribe(AiGateway $gateway, string $provider, string $model, TranscriptionRequest $request, ?float $seconds): array
    {
        config(['ai.capabilities.transcribe' => $provider, "ai.providers.{$provider}.models.transcribe" => $model]);
        $started = hrtime(true);
        try {
            $result = $gateway->transcribe('voice.compare', null, $request);
            $text = (string) $result->text;
            $error = null;
        } catch (AiException $e) {
            $result = null;
            $text = null;
            $previous = $e->getPrevious();
            $error = $e->getMessage().($previous instanceof ProviderError ? " ({$previous->status} {$previous->errorCode})" : '');
        }
        $ms = (int) ((hrtime(true) - $started) / 1e6);
        $usage = AiUsage::where('feature', 'voice.compare')->orderByDesc('created_at')->orderByDesc('id')->first();
        $audio = $result?->usage->audioMs !== null ? $result->usage->audioMs / 1000 : $seconds;

        return [
            'provider' => $provider, 'model' => $model, 'answered_model' => $result?->model, 'text' => $text, 'error' => $error, 'ms' => $ms,
            'audio_s' => $audio !== null ? round($audio, 2) : null, 'cost_usd' => $usage?->cost_micros !== null ? $usage->cost_micros / 1e6 : null,
        ];
    }

    /** @param  list<array<string, mixed>>  $results */
    private function summary(array $results): void
    {
        if (count($results) < 2) {
            return;
        }
        $rows = collect($results)->groupBy(fn (array $result) => "{$result['provider']}:{$result['model']}")->map(fn ($group, $name) => [
            $name,
            $group->count(),
            $group->whereNotNull('text')->count(),
            ($wer = $group->whereNotNull('wer'))->isNotEmpty() ? sprintf('%.3f', $wer->avg('wer')) : '',
            $wer->isNotEmpty() ? sprintf('%.3f', $wer->avg('chars')) : '',
            sprintf('%d ms', $group->avg('ms')),
            sprintf('$%.5f', $group->sum('cost_usd')),
        ])->values()->all();
        $this->newLine();
        $this->table(['Model', 'Files', 'OK', 'WER (mean)', 'Zeichen (mean)', 'Latency (mean)', 'Cost'], $rows);
    }

    /** Text for comparing: lower case, ß as ss, quotes and punctuation dropped, spaces collapsed. */
    public static function normalize(string $text): string
    {
        $text = str_replace('ß', 'ss', mb_strtolower($text));
        $text = preg_replace('/[^\p{L}\p{N}\s]+/u', ' ', $text) ?? $text;

        return trim(preg_replace('/\s+/u', ' ', $text) ?? $text);
    }

    /** Word error rate of the normalised texts (edits / reference words; 0 = equal, can exceed 1). */
    public static function wer(string $reference, string $hypothesis): float
    {
        $ref = array_values(array_filter(explode(' ', self::normalize($reference)), 'strlen'));
        $hyp = array_values(array_filter(explode(' ', self::normalize($hypothesis)), 'strlen'));
        if ($ref === []) {
            return $hyp === [] ? 0.0 : 1.0;
        }

        return self::distance($ref, $hyp) / count($ref);
    }

    /** Character similarity of the normalised texts: 1 − Levenshtein / longer length (1 = equal). */
    public static function characterSimilarity(string $reference, string $hypothesis): float
    {
        $a = mb_str_split(self::normalize($reference));
        $b = mb_str_split(self::normalize($hypothesis));
        $longer = max(count($a), count($b));

        return $longer === 0 ? 1.0 : 1 - self::distance($a, $b) / $longer;
    }

    /**
     * Levenshtein distance of two sequences (words or characters).
     *
     * @param  list<string>  $a
     * @param  list<string>  $b
     */
    private static function distance(array $a, array $b): int
    {
        $row = range(0, count($b));
        foreach ($a as $i => $left) {
            $previous = $row[0];
            $row[0] = $i + 1;
            foreach ($b as $j => $right) {
                $above = $row[$j + 1];
                $row[$j + 1] = min($above + 1, $row[$j] + 1, $previous + ($left === $right ? 0 : 1));
                $previous = $above;
            }
        }

        return $row[count($b)];
    }

    /** Length of a WAV (header) or a constant bitrate MP3 (first frame), else null. */
    private function audioSeconds(string $path, string $contents): ?float
    {
        if (str_starts_with($contents, 'RIFF') && substr($contents, 8, 4) === 'WAVE') {
            $fmt = strpos($contents, 'fmt ');
            $data = strpos($contents, 'data');
            if ($fmt !== false && $data !== false) {
                $byteRate = unpack('V', substr($contents, $fmt + 16, 4))[1] ?? 0;
                $size = unpack('V', substr($contents, $data + 4, 4))[1] ?? 0;

                return $byteRate > 0 ? $size / $byteRate : null;
            }
        }
        if (str_ends_with(strtolower($path), '.mp3')) {
            $offset = str_starts_with($contents, 'ID3') ? 10 + ((ord($contents[6]) << 21) | (ord($contents[7]) << 14) | (ord($contents[8]) << 7) | ord($contents[9])) : 0;
            for ($i = $offset; $i < min(strlen($contents) - 4, $offset + 4096); $i++) {
                if (ord($contents[$i]) === 0xFF && (ord($contents[$i + 1]) & 0xE0) === 0xE0) {
                    $mpeg1 = (ord($contents[$i + 1]) & 0x18) === 0x18;
                    $index = ord($contents[$i + 2]) >> 4;
                    $rates = $mpeg1 ? [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320] : [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
                    $kbps = $rates[$index] ?? 0;

                    return $kbps > 0 ? (strlen($contents) - $i) * 8 / ($kbps * 1000) : null;
                }
            }
        }

        return null;
    }
}
