<?php

namespace App\Ai;

use Illuminate\Http\UploadedFile;

/**
 * Input parts of a structured request (Responses API format, the same for OpenAI and Mistral).
 */
final class AiInput
{
    /**
     * @return array<string, mixed>
     */
    public static function text(string $text): array
    {
        return ['type' => 'input_text', 'text' => $text];
    }

    /**
     * Image or PDF as inline data.
     *
     * @return array<string, mixed>
     */
    public static function file(UploadedFile $file): array
    {
        $mime = $file->getMimeType() ?? 'application/octet-stream';
        $data = 'data:'.$mime.';base64,'.base64_encode((string) file_get_contents($file->getRealPath()));

        return $mime === 'application/pdf'
            ? ['type' => 'input_file', 'filename' => $file->getClientOriginalName() ?: 'document.pdf', 'file_data' => $data]
            : ['type' => 'input_image', 'image_url' => $data, 'detail' => 'high'];
    }
}
