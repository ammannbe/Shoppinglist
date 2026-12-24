<?php

namespace App\Ai;

use Illuminate\Http\UploadedFile;

/**
 * A recorded audio clip to transcribe (kept in memory for the request only, never stored).
 * `durationMs`: the length the device measured, if known (metering when the provider does not say).
 */
final class AudioClip
{
    public function __construct(
        public readonly string $contents,
        public readonly string $filename = 'audio.webm',
        public readonly string $mime = 'audio/webm',
        public readonly ?int $durationMs = null,
    ) {}

    public static function fromUpload(UploadedFile $file, ?int $durationMs = null): self
    {
        return new self(
            (string) file_get_contents($file->getRealPath()),
            $file->getClientOriginalName() ?: 'audio.'.($file->guessExtension() ?: 'webm'),
            $file->getMimeType() ?: 'application/octet-stream',
            $durationMs,
        );
    }
}
