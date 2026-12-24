<?php

namespace App\Offers\Fetchers;

use App\Ai\AiAccess;
use App\Ai\AiCapability;
use App\Ai\AiException;
use App\Ai\Assistant;
use App\Offers\FetchFailed;
use App\Offers\NotPublished;
use App\Offers\OfferText;
use App\Offers\OfferWeek;
use App\Offers\PdfText;
use App\Offers\ShopClient;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;

/**
 * Coop: the weekly flyer «Aktionen» (Thursday to Wednesday, national) exists only as one PDF of the
 * flyer viewer (https://epaper.coop.ch/catalogs/AM_AKMA_W50_2026_DE_ZZ--SHORTTERM/pdf/complete.pdf,
 * about 45 MB; the viewer has no product data, www.coop.ch blocks bots). The PDF is streamed into a
 * temporary file, its text layer read in pure PHP (PdfText) and handed to the AI in parts
 * (Assistant::readOffers, the planner's offer reader): the layout (offers in varying order, ranges
 * "z. B. … auf alle …") is too irregular for a reliable parser. The pages from the Megastore insert
 * on are left out (offers of single stores). The validity comes from the flyer's header. The AI
 * names offers a little differently each run, so an import replaces the imported Coop offers of
 * the flyer's period (ReplacesOffers).
 */
class CoopFetcher implements OfferFetcher, ReplacesOffers
{
    public const BASE = 'https://epaper.coop.ch/catalogs';

    /** Flowers and plants (like Aldi's "pflanzen-blumen"); the AI keeps food and household goods only. */
    private const NON_FOOD = '/\b(Blumen|Blumenstrauss|Orchideen?|Pflanzen?|Rosen|Strauss|Tulpen|Weihnachtsstern|Amaryllis)\b/iu';

    public function __construct(private Assistant $assistant, private PdfText $pdf) {}

    public function shop(): string
    {
        return 'C';
    }

    public function name(): string
    {
        return 'coop';
    }

    public function fetch(ShopClient $http, OfferWeek $week): array
    {
        if (! AiAccess::configured(AiCapability::TEXT)) {
            throw new FetchFailed('The AI assistant is not configured (no key of the AI provider, config/ai.php), Coop skipped.');
        }

        $path = tempnam(sys_get_temp_dir(), 'coop-offers-');
        try {
            $url = $this->download($http, $week, $path);
            $pages = $this->pdf->pages($path);
        } finally {
            @unlink($path);
        }

        $pages = $this->nationalPages($pages);
        [$from, $until] = $this->validity($pages[0] ?? '', $week);
        $text = implode("\n", $pages);
        if (mb_strlen($text) < (int) config('offers.coop.min_text')) {
            throw FetchFailed::unexpected('the Coop PDF has (almost) no text');
        }

        $parts = $this->parts($pages, $this->intro($from, $until));
        $maxCalls = (int) config('offers.coop.max_ai_calls');
        if (count($parts) > $maxCalls) {
            throw new FetchFailed('The Coop flyer needs '.count($parts)." AI requests, more than {$maxCalls}, skipped.");
        }

        $offers = [];
        foreach ($parts as $part) {
            try {
                $read = $this->assistant->for(null, 'offers.import')->readOffers(null, $part, Assistant::SWISS_GERMAN);
            } catch (AiException $exception) {
                throw new FetchFailed('AI request failed: '.$exception->getMessage());
            }
            foreach ($read as $offer) {
                if (! preg_match(self::NON_FOOD, ($offer['brand'] ?? '').' '.($offer['name'] ?? ''))) {
                    $offers[] = $this->offer($offer, $from, $until);
                }
            }
        }
        Log::info(sprintf('offers:fetch coop: %s, %d pages, %d characters, %d AI requests, %d offers', $url, count($pages), mb_strlen($text), count($parts), count($offers)));

        if (count($offers) < (int) config('offers.coop.min_offers')) {
            throw new FetchFailed('Only '.count($offers).' offers read from the Coop flyer, nothing imported.');
        }

        return $offers;
    }

    /**
     * The flyer of the week: `AM_AKMA_W<ISO week>_<year>`, the week of its Thursday. Weeks 1 to 9:
     * with a leading zero first, then without (the naming of these weeks is not known yet).
     */
    private function download(ShopClient $http, OfferWeek $week, string $path): string
    {
        $number = $week->number();
        $year = $week->from->isoWeekYear;
        $names = array_unique([sprintf('W%02d_%d', $number, $year), "W{$number}_{$year}"]);

        foreach ($names as $name) {
            $url = self::BASE."/AM_AKMA_{$name}_DE_ZZ--SHORTTERM/pdf/complete.pdf";
            if ($http->download($url, $path, ['Accept' => 'application/pdf'])) {
                return $url;
            }
        }

        throw new NotPublished("The Coop flyer of week {$number}/{$year} is not published yet, nothing imported.");
    }

    /**
     * The pages before the Megastore insert (its offers are only valid in single stores).
     *
     * @param  list<string>  $pages
     * @return list<string>
     */
    private function nationalPages(array $pages): array
    {
        $national = [];
        foreach ($pages as $page) {
            if (preg_match('/Megastore/u', $page)) {
                break;
            }
            $national[] = $page;
        }

        return $national;
    }

    /**
     * "Donnerstag bis Mittwoch, 10.12. – 16.12.2026" on the title page; the offers week if missing.
     * A flyer of another week (more than 3 days off) is refused.
     *
     * @return array{0: Carbon, 1: Carbon}
     */
    private function validity(string $title, OfferWeek $week): array
    {
        if (! preg_match('/(\d{1,2})\.(\d{1,2})\.\s*[–-]\s*(\d{1,2})\.(\d{1,2})\.(20\d{2})/u', $title, $m)) {
            return [$week->from->copy(), $week->until()];
        }
        $until = Carbon::create((int) $m[5], (int) $m[4], (int) $m[3], 0, 0, 0, 'Europe/Zurich');
        $from = Carbon::create((int) $m[5], (int) $m[2], (int) $m[1], 0, 0, 0, 'Europe/Zurich');
        if ($from->greaterThan($until)) {
            $from->subYear();
        }
        if (abs($from->diffInDays($week->from)) > 3) {
            throw FetchFailed::unexpected("the Coop flyer is valid from {$from->toDateString()}, not in the week of {$week->from->toDateString()}");
        }

        return [$from, $until];
    }

    private function intro(Carbon $from, Carbon $until): string
    {
        return "Coop weekly offers flyer (Coop Wochenaktionen), valid {$from->toDateString()} to {$until->toDateString()} in all of Switzerland. "
            ."Text layer of the PDF, one product block after another:\n\n";
    }

    /**
     * Texts for the AI of at most `offers.coop.chunk` characters each (the planner's limit) and
     * about equal size, split between pages, a page longer than the limit between lines.
     *
     * @param  list<string>  $pages
     * @return list<string>
     */
    private function parts(array $pages, string $intro): array
    {
        $max = (int) config('offers.coop.chunk') - mb_strlen($intro);
        // Parts of about equal size: shorter answers of the AI drop fewer offers.
        $total = array_sum(array_map(fn (string $page) => mb_strlen($page) + 1, $pages));
        $limit = min($max, (int) ceil($total / max(1, ceil($total / $max)) * 1.15));
        $parts = [];
        $current = '';
        foreach ($pages as $page) {
            foreach ($this->pieces($page, $max) as $piece) {
                if ($current !== '' && mb_strlen($current) + 1 + mb_strlen($piece) > $limit) {
                    $parts[] = $current;
                    $current = '';
                }
                $current = $current === '' ? $piece : $current."\n".$piece;
            }
        }
        if ($current !== '') {
            $parts[] = $current;
        }

        return array_map(fn (string $part) => $intro.$part, $parts);
    }

    /**
     * @return list<string> the page, or pieces of it if it is longer than the limit
     */
    private function pieces(string $page, int $limit): array
    {
        if (mb_strlen($page) <= $limit) {
            return [$page];
        }
        $pieces = [];
        $current = '';
        foreach (explode("\n", $page) as $line) {
            $line = mb_substr($line, 0, $limit);
            if ($current !== '' && mb_strlen($current) + 1 + mb_strlen($line) > $limit) {
                $pieces[] = $current;
                $current = '';
            }
            $current = $current === '' ? $line : $current."\n".$line;
        }

        return $current === '' ? $pieces : [...$pieces, $current];
    }

    /**
     * The AI's offer for the pool: always Coop, national, dates within the flyer (offers of a single
     * day keep theirs), else the flyer's.
     *
     * @param  array<string, mixed>  $offer
     * @return array<string, mixed>
     */
    private function offer(array $offer, Carbon $from, Carbon $until): array
    {
        $first = $from->toDateString();
        $last = $until->toDateString();
        $validFrom = $this->dateWithin($offer['valid_from'] ?? null, $first, $last) ?? $first;
        $validUntil = $this->dateWithin($offer['valid_until'] ?? null, $validFrom, $last) ?? $last;
        $price = is_numeric($offer['price'] ?? null) ? OfferText::price((float) $offer['price']) : null;
        $regular = is_numeric($offer['regular_price'] ?? null) ? OfferText::price((float) $offer['regular_price']) : null;

        return [
            'name' => mb_substr(OfferText::clean($offer['name'] ?? ''), 0, 255),
            'brand' => OfferText::brand(OfferText::clean($offer['brand'] ?? null)),
            'price' => $price,
            'regular_price' => $regular !== null && $price !== null && $regular <= $price ? null : $regular,
            'discount' => OfferText::discount($offer['discount'] ?? null) ?? OfferText::percentOff($price, $regular),
            'valid_from' => $validFrom,
            'valid_until' => $validUntil,
            'region' => null,
        ];
    }

    private function dateWithin(mixed $date, string $first, string $last): ?string
    {
        return is_string($date) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $date) && $date >= $first && $date <= $last ? $date : null;
    }
}
