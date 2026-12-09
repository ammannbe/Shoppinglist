<?php

namespace App\Offers;

use Smalot\PdfParser\Config;
use Smalot\PdfParser\Parser;
use Throwable;

/**
 * The text layer of a PDF flyer, page by page (`smalot/pdfparser`, pure PHP: no pdftotext or other
 * binaries on the shared hosting). Images are dropped while parsing and decoded streams are capped,
 * so a 45 MB flyer stays at about 150 MB of memory (the command raises `memory_limit` to
 * `offers.memory_limit`).
 */
class PdfText
{
    /** Bytes one stream may take when decoded; larger ones (images) are skipped. */
    private const DECODE_LIMIT = 16 * 1024 * 1024;

    /**
     * @return list<string> text per page, lines kept, control characters and repeated spaces removed
     *
     * @throws FetchFailed
     */
    public function pages(string $path): array
    {
        $config = new Config;
        $config->setRetainImageContent(false);
        $config->setDecodeMemoryLimit(self::DECODE_LIMIT);

        try {
            $document = (new Parser([], $config))->parseFile($path);
            $pages = [];
            foreach ($document->getPages() as $page) {
                $pages[] = self::clean($page->getText());
            }
        } catch (Throwable $exception) {
            throw new FetchFailed('The PDF could not be read: '.$exception->getMessage());
        }

        return $pages;
    }

    public static function clean(string $text): string
    {
        $text = preg_replace('/[^\P{C}\n\t]/u', '', str_replace(["\r\n", "\r"], "\n", mb_scrub($text, 'UTF-8'))) ?? '';
        $lines = array_map(fn (string $line) => trim(preg_replace('/[\t\h]+/u', ' ', $line)), explode("\n", $text));

        return implode("\n", array_filter($lines, fn (string $line) => $line !== ''));
    }
}
