<?php

namespace App\Ai;

use App\Models\Offer;
use App\Models\User;
use App\Support\ShopRegions;
use App\Support\VoiceVocabulary;
use Illuminate\Http\UploadedFile;

/**
 * The AI tasks of the planner: read offers (flyers, app screenshots, PDFs, text), read the
 * pantry from photos, suggest recipes and turn the chosen recipes into a shopping list.
 * Prompts in English, answers in the user's language (German by default).
 */
class Assistant
{
    /**
     * Shops recognised in offers and their codes (items.store).
     */
    public const SHOPS = ['Migros' => 'M', 'Coop' => 'C', 'Aldi' => 'A', 'Lidl' => 'L', 'Denner' => 'D'];

    /** Answer language for German (the planner with a German locale, the offers import). */
    public const SWISS_GERMAN = 'Swiss Standard German (use "ss" instead of "ß", Swiss terms like Rüebli, Poulet, Rahm)';

    /** Complexities of the recipe app's import format, used when it cannot be asked. */
    public const COMPLEXITIES = ['simple', 'normal', 'difficult'];

    /** The user the requests are for (null: system requests like the offers import). */
    private ?User $user = null;

    /** Overrides the feature name of the next requests (metering), e.g. offers.import. */
    private ?string $feature = null;

    public function __construct(private AiGateway $gateway) {}

    /**
     * The assistant for a user's requests (and optionally another feature name); returns a copy.
     */
    public function for(?User $user, ?string $feature = null): static
    {
        $assistant = clone $this;
        $assistant->user = $user;
        $assistant->feature = $feature;

        return $assistant;
    }

    /**
     * @return list<array{name: string, brand: ?string, price: ?float, regular_price: ?float, discount: ?string, valid_from: ?string, valid_until: ?string, store: ?string, region: ?string}>
     */
    public function readOffers(?UploadedFile $file, ?string $text, string $language): array
    {
        $content = [AiInput::text('Extract all offers from this material.')];
        if ($file) {
            $content[] = AiInput::file($file);
        }
        if (filled($text)) {
            $content[] = AiInput::text("Offers as text:\n".$text);
        }

        $result = $this->structured('planner.offers',
            'You read weekly grocery offers (promotions) of Swiss supermarkets from flyers, app screenshots, PDFs or text. '
            .'Return every food or household product with a visible promotion (discount, reduced price, "Hit", "2 für 1"), '
            .'one entry per product; skip products without a visible promotion and cut-off cards. Use a short, generic product name a shopper '
            .'would write on a list (e.g. "Rindshackfleisch" instead of a long marketing title) and put the brand or product line '
            .'separately. Prices in CHF as numbers. "discount" is the offer as written, e.g. "−30 %" or "2 für 1". '
            .'"valid_from" and "valid_until" as YYYY-MM-DD if visible (the current year is '.now()->year.'). "shop" is the retailer of the offer if recognisable from logos, '
            .'brands (e.g. M-Classic, Migros Bio, Sélection → Migros; Naturaplan, Prix Garantie → Coop) or the app design; '
            .'one flyer or screenshot usually belongs to one retailer, so use the same shop for all its offers unless clearly different. '
            .'"region" is the regional company the offers apply to, only if the material names it (e.g. "Migros Aare", '
            .'"Genossenschaft Migros Zürich", "aare.migros.ch"), otherwise null; offers valid in all of Switzerland have none. Regions: '
            .json_encode(ShopRegions::ALL, JSON_UNESCAPED_UNICODE).'. '
            .'Ignore non-offer content. Write names in '.$language.'.',
            $content,
            'offers',
            $this->object(['offers' => $this->list($this->object([
                'name' => ['type' => 'string'],
                'brand' => $this->nullable('string'),
                'price' => $this->nullable('number'),
                'regular_price' => $this->nullable('number'),
                'discount' => $this->nullable('string'),
                'valid_from' => $this->nullable('string'),
                'valid_until' => $this->nullable('string'),
                'shop' => ['type' => ['string', 'null'], 'enum' => [...array_keys(self::SHOPS), null]],
                'region' => ['type' => ['string', 'null'], 'enum' => [...ShopRegions::keys(), null]],
            ]))]),
        );

        return collect($result['offers'] ?? [])
            ->filter(fn ($offer) => filled($offer['name'] ?? null))
            ->map(fn (array $offer) => [
                'name' => $offer['name'],
                'brand' => $offer['brand'] ?? null,
                'price' => $offer['price'] ?? null,
                'regular_price' => $offer['regular_price'] ?? null,
                'discount' => $offer['discount'] ?? null,
                'valid_from' => $offer['valid_from'] ?? null,
                'valid_until' => $offer['valid_until'] ?? null,
                'store' => $store = self::SHOPS[$offer['shop'] ?? ''] ?? null,
                'region' => ShopRegions::valid($store, $offer['region'] ?? null),
            ])
            ->values()
            ->all();
    }

    /**
     * @param  list<UploadedFile>  $photos
     * @return list<array{name: string, amount: ?string}>
     */
    public function readPantry(array $photos, string $language): array
    {
        $content = [AiInput::text('What food is in these photos of a fridge, freezer or pantry?')];
        foreach ($photos as $photo) {
            $content[] = AiInput::file($photo);
        }

        $result = $this->structured('pantry.photo',
            'You list the food visible in photos of a fridge, freezer or pantry for a meal planner. Use short, generic names '
            .'(e.g. "Milch", "Eier", "Rüebli"), one entry per food, merge duplicates. "amount" is a rough amount if visible '
            .'(e.g. "1 l", "6 Stk.", "wenig"), otherwise null. Skip what you cannot recognise. Write names in '.$language.'.',
            $content,
            'pantry',
            $this->object(['items' => $this->list($this->object([
                'name' => ['type' => 'string'],
                'amount' => $this->nullable('string'),
            ]))]),
        );

        return collect($result['items'] ?? [])
            ->filter(fn ($item) => filled($item['name'] ?? null))
            ->map(fn (array $item) => ['name' => $item['name'], 'amount' => $item['amount'] ?? null])
            ->values()
            ->all();
    }

    /** Operations of the voice input in the Vorrat (POST /voice/interpret). */
    public const VOICE_OPS = ['set', 'add', 'consume', 'retract'];

    /** Most names of the device's vocabulary and local guesses (hints) sent with one interpretation. */
    public const VOICE_VOCABULARY = 200;

    public const VOICE_HINTS = 30;

    /**
     * Voice input in the Vorrat: new sentences (already transcribed, maybe phonetic Swiss German) → operations on
     * the items of the chosen scope. Only refs of the sent items can be targets (enum built per call), names
     * normalised to Standard German product names. `mode`: add (Einräumen), use (Aufbrauchen), inventory.
     *
     * Transcript repair («Meintest du …?», in the same request): words the recognition got wrong («Sanft» for «Senf»)
     * are repaired to a name of `vocabulary` (the device's product names, local guesses first), of the items or of
     * the synonyms, preferred over anything else; every repair is listed in `corrections` and attached to its
     * operation (`correction`). A correction to a name nobody sent is kept with at most 0.5 confidence (the device
     * asks). Names the model could not map stay as said with `uncertain` (also listed in `unclear`).
     *
     * @param  list<string>  $sentences  new sentences only
     * @param  list<array{ref: string, name: string, amount: int|float|null, unit: ?string}>  $items
     * @param  list<array{ref: ?string, name: string, op: string, amount: int|float|null, unit: ?string}>  $preview  what earlier sentences gave
     * @param  list<string>  $places  names of the places in the scope
     * @param  list<string>  $units  units the user has
     * @param  list<string>  $vocabulary  product names of the device (local guesses first)
     * @param  list<array{heard: string, candidates: list<string>}>  $hints  the device's local guesses
     * @return array{operations: list<array{op: string, ref: ?string, name: string, amount: int|float|null, unit: ?string, note: ?string, used_up: bool, uncertain: bool, correction: ?array{heard: string, meant: string, confidence: float}}>, corrections: list<array{heard: string, meant: string, reason: string, confidence: float, free: bool}>, unclear: list<string>}
     */
    public function voicePantry(array $sentences, array $items, array $preview, array $places, array $units, string $mode, string $language, array $vocabulary = [], array $hints = []): array
    {
        $refs = array_values(array_unique(array_map(fn (array $item) => $item['ref'], $items)));
        $itemNames = array_column($items, 'name', 'ref');
        $modes = [
            'add' => 'MODE add (putting groceries away): a plain amount ("drei Eier", "noch 2 Packungen Pasta") is "add".',
            'use' => 'MODE use (using things up): a plain amount ("zwei Eier") is "consume" of that amount; a product named without amount is used up.',
            'inventory' => 'MODE inventory (counting what is there): EVERY mention with an amount is "set" (the stock now), never "add", '
                .'also with "noch", "mir händ no", "es hat" ("noch drei Deziliter Milch" = set 3 dl). A further mention of the same product '
                .'("und noch eine Packung …", "… dazu") is "set" with more true (the app sums the mentions up). "consume" only when none is left '
                .'("isch fertig", "keine … mehr"). Each mention keeps its own spoken amount: never sum mentions yourself, never add the item\'s stock. '
                .'Example: "Drei Packungen Hörnli, vier Rüebli und no es Päckli Magronen" → set Teigwaren 3 Pck.; set Karotten 4; set Teigwaren 1 Pck. more.',
        ];
        $vocabulary = array_values(array_slice($vocabulary, 0, self::VOICE_VOCABULARY));
        $hints = array_values(array_slice($hints, 0, self::VOICE_HINTS));
        $context = array_filter([
            'mode' => $mode,
            'items' => $items,
            'earlier' => $preview,
            'places' => $places,
            'units' => $units,
            'vocabulary' => $vocabulary ?: null,
            'hints' => $hints ?: null,
            'new_sentences' => $sentences,
        ], fn ($value) => $value !== null);

        $result = $this->structured('voice.interpret',
            $modes[$mode].' '
            .'You turn spoken sentences about a household pantry into operations for an app. The sentences come from speech recognition '
            .'and may be phonetic or Swiss German dialect ("es halbs Kilo Mähl" = ein halbes Kilo Mehl). '
            .'Operations: '.($mode === 'inventory' ? '"set" = the stock is now this amount; ' : '"add" = this amount more; ').'"consume" = this amount less, '
            .'or used up when the amount is null or the sentence says none is left ("keine Milch mehr", "d Milch isch fertig" → consume, used_up true, amount and unit null); '
            .'"retract" = an earlier statement (listed in "earlier") was wrong and is withdrawn ("nein, vier Eier" → retract Eier, then the corrected operation). '
            .'Explicit words win over the mode: '.($mode === 'inventory' ? '' : '"gekauft", "dazu" = add; ').'"gebraucht", "verbraucht", "gegessen" = consume. '
            .'One operation per MENTION, in the order said: a product named twice gives two operations, the app adds them up by product (synonyms count as one product). '
            .'"more" is true for a mention that adds to an earlier mention of the same product in these sentences or in "earlier" '
            .'("noch eine Packung …", "und noch …", "… dazu", "zusätzlich"), else false; a correction ("nein, vier") is retract + the new operation, never "more". '
            .'Only products named in "new_sentences" (never invent products, never repeat items that were not named: the app handles them). '
            .'A question ("Wo isch d Milch?", "Hend mir no Reis?") gives no operation; the other sentences still do. '
            .'"is_new" first: true when no item is the SAME product. "ref" is the ref of the item ONLY when it is the same product (plural/singular, dialect, synonym, '
            .'or a specific name of a general item and the other way round when no closer item exists: '.json_encode(VoiceVocabulary::hypernyms(), JSON_UNESCAPED_UNICODE).'), otherwise null; '
            .'another product is never the ref, even when it is the only item ("200 g Speck vom Bauernhof" with only the item Milch → is_new true, ref null). '
            .'Origin, shop, butcher, brand and storage place are notes, not part of the product. '
            .'"name": the item\'s name when ref is set, else a short generic product name in '.$language.' (Standard spelling, dialect words translated: '
            .json_encode(VoiceVocabulary::synonyms(), JSON_UNESCAPED_UNICODE).'). '
            .'"amount" as a number ("ein halbes" = 0.5, "anderthalb" = 1.5, "ein Dutzend" = 12, "es paar"/"ein paar" = null; said without amount = null, '
            .'never the item\'s amount or unit), "unit" as spoken in short form '
            .'(kg, g, l, dl, ml, Pck. for Packung/Päckli/Packig, Stk., Dose, Fl., Bund, Glas, Becher, Tube) or null for pieces. Copy amount and unit exactly as spoken, '
            .'a unit only when one is spoken ("zwei Joghurt" → 2, unit null; "zwöi Päckli Hefe" → 2, "Pck." also when the item has no unit), '
            .'even when the item uses another unit ("drei Deziliter Milch" for an item in l → amount 3, unit "dl"; "ein halbes Kilo" → 0.5, "kg"): the app converts. '
            .'"unit": prefer one of "units" (the app\'s and the user\'s units); a unit word that is none of them is copied as said (the app asks the user whether to create it); a unit never goes into the name or the note. '
            .'"note": what is said about the item that is not part of its product name, joined with ", ": quality and diet ("Bio", "laktosefrei", "ohne Zucker"), '
            .'origin or source ("aus dem Tessin", "vom Metzger"), where it is stored ("im Tiefkühler", "hinten links"), its state ("offen", "angebrochen") '
            .'and vague amounts ("ein paar", "wenig", "fast leer"); null without. These words are never the product or the unit ("Bio-Milch" = name "Milch", note "Bio"), '
            .'unless an item is called like that ("Bio Eier"). Sentences that are not about the pantry give no operation. '
            .'REPAIRS: speech recognition often turns Swiss German words into odd Standard German words that make no sense for groceries '
            .'("Sanft" for "Senf", "Eispock Spätzle" for "Eierspätzle", "Mähl" for "Mehl"; a unit cut off by a comma: "Tube, Senf" = 1 Tube Senf). '
            .'When a product word is implausible, repair it to a name of the items or of "vocabulary" (preferred; "hints" are guesses of a local matcher: heard words → candidates), '
            .'or to a common grocery term only when none of them fits. List every repair in "corrections" (heard = only the misrecognised word(s) as recognised, '
            .'without amount and unit; meant = the product name used; reason = a few words; confidence 0 to 1). Dialect words of the list above, '
            .'singular/plural, other spellings of the same word and units ("Kilo" = kg) are translations, not repairs: never list them. '
            .'A product word you cannot map to anything stays as said in "name" with "uncertain" true and is listed in "unclear". '
            .'Never invent products to repair a word.',
            [AiInput::text(json_encode($context, JSON_UNESCAPED_UNICODE | JSON_PRESERVE_ZERO_FRACTION))],
            'voice_pantry',
            $this->object([
                'operations' => $this->list($this->object([
                    'op' => ['type' => 'string', 'enum' => self::voiceOps($mode)],
                    // Decided before the ref: an unrelated item is not picked just because it is the only one.
                    'is_new' => ['type' => 'boolean'],
                    'ref' => ['type' => ['string', 'null'], 'enum' => [...$refs, null]],
                    'name' => ['type' => 'string'],
                    'amount' => $this->nullable('number'),
                    'unit' => $this->nullable('string'),
                    'note' => $this->nullable('string'),
                    'used_up' => ['type' => 'boolean'],
                    'uncertain' => ['type' => 'boolean'],
                    'more' => ['type' => 'boolean'],
                ])),
                'corrections' => $this->list($this->object([
                    'heard' => ['type' => 'string'],
                    'meant' => ['type' => 'string'],
                    'reason' => ['type' => 'string'],
                    'confidence' => ['type' => 'number'],
                ])),
                'unclear' => $this->list(['type' => 'string']),
            ]),
        );

        $fold = fn (?string $name) => VoiceVocabulary::fold((string) $name);
        // «Kilo» → «kg» is no repair either (the real run of 2026-12-25 listed units).
        $unitNames = array_map(fn ($unit) => rtrim(VoiceVocabulary::fold((string) $unit), '.'), [...$units, 'kg', 'g', 'l', 'dl', 'cl', 'ml', 'Pck.', 'Stk.', 'Fl.', 'Dose', 'Bund', 'Glas', 'Becher', 'Tube']);
        $allowed = collect([...array_column($items, 'name'), ...$vocabulary, ...VoiceVocabulary::names()])
            ->merge(collect($hints)->flatMap(fn ($hint) => (array) ($hint['candidates'] ?? [])))
            ->map($fold)->flip();
        $corrections = collect($result['corrections'] ?? [])
            ->filter(fn ($correction) => is_array($correction) && filled($correction['heard'] ?? null) && filled($correction['meant'] ?? null)
                && $fold($correction['heard']) !== $fold($correction['meant']) && ! $this->translation((string) $correction['heard'], (string) $correction['meant'])
                && ! in_array(rtrim($fold($correction['meant']), '.'), $unitNames, true))
            ->map(function (array $correction) use ($allowed, $fold) {
                // Only names somebody sent are sure; anything else the device asks about.
                $free = ! $allowed->has($fold($correction['meant']));
                $confidence = is_numeric($correction['confidence'] ?? null) ? max(0.0, min(1.0, (float) $correction['confidence'])) : 0.5;

                return [
                    'heard' => mb_substr(trim((string) $correction['heard']), 0, 120),
                    'meant' => mb_substr(trim((string) $correction['meant']), 0, 120),
                    'reason' => mb_substr(trim((string) ($correction['reason'] ?? '')), 0, 255),
                    'confidence' => round($free ? min($confidence, 0.5) : $confidence, 3),
                    'free' => $free,
                ];
            })
            ->take(self::VOICE_HINTS)
            ->values();
        $unclear = collect($result['unclear'] ?? [])->filter(fn ($word) => is_string($word) && filled($word))
            ->map(fn (string $word) => mb_substr(trim($word), 0, 120))->unique()->take(self::VOICE_HINTS)->values();

        $operations = collect($result['operations'] ?? [])
            ->filter(fn ($op) => is_array($op) && in_array($op['op'] ?? null, self::VOICE_OPS, true) && filled($op['name'] ?? null))
            ->map(function (array $op) use ($refs, $itemNames, $mode, $corrections, $unclear, $fold) {
                $amount = is_numeric($op['amount'] ?? null) && $op['amount'] > 0 && $op['amount'] <= 100000 ? round((float) $op['amount'], 3) : null;
                $name = mb_substr(trim((string) $op['name']), 0, 120);
                $correction = $corrections->first(fn (array $each) => $fold($each['meant']) === $fold($name) || str_contains($fold($name), $fold($each['meant'])));

                // Only a ref the device sent, and only for the same product: the real run of 2026-12-27 pointed
                // «Hackfleisch vom Metzger» at the only item «Milch» (the device then matches by name).
                $ref = in_array($op['ref'] ?? null, $refs, true) ? $op['ref'] : null;
                if ($ref !== null && ! self::sameVoiceProduct((string) $itemNames[$ref], $name, $correction['heard'] ?? null)) {
                    $ref = null;
                }
                // The name of exactly one item without a ref (the real run answered «Mayonnaise» as new): that item.
                if ($ref === null) {
                    $same = array_keys(array_filter($itemNames, fn ($each) => $fold((string) $each) === $fold($name)));
                    $ref = count($same) === 1 ? (string) $same[0] : null;
                }
                // Inventory counts the stock: an «add» (a provider without the per-mode enum) is a further mention.
                $more = (bool) ($op['more'] ?? false) && $op['op'] !== 'retract';
                $kind = $op['op'];
                if ($mode === 'inventory' && $kind === 'add') {
                    [$kind, $more] = ['set', true];
                } elseif ($mode === 'add' && $kind === 'set') {
                    $kind = 'add';
                }
                // Used up has no amount (the real run read «Keine Milch mehr» as the item's 2 l).
                $usedUp = (bool) ($op['used_up'] ?? false);
                $empty = $usedUp && $kind === 'consume';
                if ($empty) {
                    $amount = null;
                }

                return [
                    'op' => $kind,
                    'ref' => $ref,
                    'name' => $name,
                    'amount' => $amount !== null && floor($amount) == $amount ? (int) $amount : $amount,
                    'unit' => ! $empty && filled($op['unit'] ?? null) ? mb_substr(trim((string) $op['unit']), 0, 30) : null,
                    'note' => filled($op['note'] ?? null) ? mb_substr(trim((string) $op['note']), 0, 255) : null,
                    'used_up' => $usedUp,
                    'uncertain' => (bool) ($op['uncertain'] ?? false) || $unclear->contains(fn (string $word) => $fold($word) === $fold($name)),
                    'correction' => $correction ? ['heard' => $correction['heard'], 'meant' => $correction['meant'], 'confidence' => $correction['confidence']] : null,
                    // Adds to an earlier mention of the product («noch eine Packung …»): the device sums it up.
                    'more' => $more,
                    // An existing item or not follows the validated ref (the model's flag may contradict it).
                    'is_new' => $ref === null,
                ];
            })
            ->values()
            ->all();

        return ['operations' => $operations, 'corrections' => $corrections->all(), 'unclear' => $unclear->all()];
    }

    /**
     * The operations the model may answer with in a mode (the strict schema's enum): inventory counts the stock, so
     * no «add» (the real run of 2026-12-27 answered «add» for 17 of 45 inventory sentences despite the prompt);
     * «set» is inventory only (the prompt reads «noch …» as add in the other modes; a later run answered «set»
     * for «Ein Kilo Äpfel aus dem Tessin» while putting groceries away).
     *
     * @return list<string>
     */
    public static function voiceOps(string $mode): array
    {
        return $mode === 'inventory' ? ['set', 'consume', 'retract'] : ['add', 'consume', 'retract'];
    }

    /**
     * Whether the model's name for a mention can be the item it points at (its ref): the same name, singular/plural or
     * another ending («Eierspätzle», «Eierspätzli»), a word of it («Bio Eier», «Eier»), one synonym group, a general
     * and a specific name (hypernyms, compound heads: «Ruchmehl», «Mehl»), or a repair of the model (`heard`). Lenient on
     * purpose: a dropped ref is matched by name on the device again; it only stops refs to another product.
     */
    public static function sameVoiceProduct(string $itemName, string $name, ?string $heard = null): bool
    {
        if ($heard !== null) {
            return true;
        }
        $stem = fn (string $word) => mb_strlen($cut = (string) preg_replace('/(en|er|n|e|s|li|i)$/u', '', $word)) >= 2 ? $cut : $word;
        $words = fn (string $text) => array_values(array_filter(array_map($stem, preg_split('/[\s,\-]+/u', VoiceVocabulary::fold($text)) ?: []), fn ($w) => mb_strlen($w) >= 2));
        [$a, $b] = [implode(' ', $words($itemName)), implode(' ', $words($name))];
        if ($a === '' || $b === '') {
            return false;
        }
        $close = fn (string $x, string $y) => $x === $y
            || (min(mb_strlen($x), mb_strlen($y)) >= 4 && (str_ends_with($x, $y) || str_ends_with($y, $x) || str_starts_with($x, $y) || str_starts_with($y, $x)))
            || (min(mb_strlen($x), mb_strlen($y)) >= 5 && levenshtein($x, $y) <= max(1, intdiv(strlen($x), 5)));
        if ($close($a, $b) || array_intersect($words($itemName), $words($name)) !== []) {
            return true;
        }
        $related = [];
        foreach (VoiceVocabulary::groups() as $group) {
            $related[] = $group;
        }
        foreach (VoiceVocabulary::hypernyms() as $general => $specific) {
            $related[] = [$general, ...$specific];
        }
        foreach ($related as $group) {
            $stems = array_map(fn (string $each) => implode(' ', $words($each)), $group);
            $hasA = collect($stems)->contains(fn (string $each) => $each !== '' && $close($each, $a));
            $hasB = collect($stems)->contains(fn (string $each) => $each !== '' && $close($each, $b));
            if ($hasA && $hasB) {
                return true;
            }
        }

        return false;
    }

    /**
     * Whether a «correction» of the model only translates a dialect word or synonym of voice-vocabulary.json («Rüebli»
     * → «Karotten», also said with its amount: «es Kilo Rüebli»): no repair, the device does not ask about it.
     */
    private function translation(string $heard, string $meant): bool
    {
        $words = preg_split('/\s+/u', VoiceVocabulary::fold($heard)) ?: [];
        $target = VoiceVocabulary::fold($meant);
        foreach (VoiceVocabulary::groups() as $group) {
            $names = array_map(VoiceVocabulary::fold(...), $group);
            if (in_array($target, $names, true) || collect($names)->contains(fn (string $name) => str_ends_with($target, ' '.$name))) {
                if (array_intersect($words, $names) !== []) {
                    return true;
                }
            }
        }

        return false;
    }

    /**
     * Food ids of the recipe app for offers and pantry items (null if nothing fits).
     *
     * @param  list<string>  $names
     * @param  list<array{id: int, name: string}>  $foods
     * @return array<string, int|null> name => food id
     */
    public function matchFoods(array $names, array $foods): array
    {
        if ($names === [] || $foods === []) {
            return [];
        }

        $result = $this->structured('planner.food_match',
            'Match grocery product names to the foods of a recipe database. For each product return the id of the food it is '
            .'(or mainly consists of), e.g. "Rindshackfleisch" → "Hackfleisch", "Cherry-Tomaten" → "Tomaten". Use null when no '
            .'food fits. Only use ids from the list.',
            [AiInput::text(json_encode([
                'products' => $names,
                'foods' => array_map(fn (array $food) => [$food['id'], $food['name']], $foods),
            ], JSON_UNESCAPED_UNICODE))],
            'food_matches',
            $this->object(['matches' => $this->list($this->object([
                'product' => ['type' => 'string'],
                'food_id' => $this->nullable('integer'),
            ]))]),
        );

        $ids = array_column($foods, 'id');

        return collect($result['matches'] ?? [])
            ->mapWithKeys(fn (array $match) => [
                $match['product'] => in_array($match['food_id'] ?? null, $ids, true) ? $match['food_id'] : null,
            ])
            ->all();
    }

    /**
     * Recipe suggestions: picks from the recipe app (candidates) and new ideas.
     *
     * @param  list<array<string, mixed>>  $offers
     * @param  list<array<string, mixed>>  $pantry
     * @param  list<array{id: int, name: string, foods: list<string>}>  $candidates
     * @param  array{categories?: list<string>, units?: list<string>, complexities?: list<string>}|null  $vocabulary  of the recipe app
     * @param  list<string>  $exclude  names of dishes already suggested
     * @param  list<string>  $seasonal  foods in season in Switzerland this month
     * @param  list<string>  $rejected  names of dishes the user rejected
     * @return array{picks: list<array<string, mixed>>, ideas: list<array<string, mixed>>}
     */
    public function suggest(array $offers, array $pantry, array $candidates, int $servings, int $count, bool $ideas, ?string $wishes, string $language, ?array $vocabulary = null, array $exclude = [], array $seasonal = [], array $rejected = []): array
    {
        $complexities = ($vocabulary['complexities'] ?? []) ?: self::COMPLEXITIES;
        $categories = $vocabulary['categories'] ?? [];
        $units = $vocabulary['units'] ?? [];

        $result = $this->structured('planner.suggestions',
            'You are a meal planner. Suggest '.$count.' dinners for the coming week that use the current supermarket offers and '
            .'what is already at home (pantry) as much as possible. Be efficient: prefer dishes that combine several offers at once '
            .'(and pantry items) over one offer per dish, and spread the offers over the week so most of them get used. '
            .'Prefer the user\'s own recipes ("candidates", pick by id; their "offers" and "pantry" list what they use, best first); '
            .($seasonal !== [] ? 'Next to the offers, prefer what is in season in Switzerland now ("seasonal"; a candidate\'s "season" lists its seasonal foods): '
                .'among similar candidates pick the more seasonal ones, and build ideas around seasonal vegetables and fruit rather than out-of-season ones. ' : '')
            .($ideas ? 'fill up with new recipe ideas if fewer than '.$count.' candidates fit well. ' : 'do not invent new recipes, return no ideas. ')
            .'Ideas should combine at least two offers that go well together. '
            .'Ideas are complete recipes for '.$servings.' servings with ingredients (amount as number or null, unit like g, kg, '
            .'ml, dl, l, Stk., EL, TL, Prise or null) and short step-by-step instructions as a numbered list. '
            .'Ingredients have short, generic names without brand, label or quality (e.g. "Kartoffeln", not "Bio-Kartoffeln" or '
            .'"M-Classic Rindshackfleisch"), even if an offer is used for them. '
            .($units !== [] ? 'Use these units where possible: '.implode(', ', $units).'. ' : '')
            .'"category" is '.($categories !== [] ? 'one of: '.implode(', ', $categories) : 'a short dish category like "Suppen"').'. '
            .'"complexity" is how hard the recipe is. "reason" is one short sentence why it fits. '
            .'"uses_offers" and "uses_pantry" contain the exact names from the input. Vary the dishes. '
            .($exclude !== [] ? 'The user already has these dishes, suggest different ones: '.implode('; ', $exclude).'. ' : '')
            .($rejected !== [] ? 'The user rejected these dishes, never suggest them (or the same dish under another name) again: '.implode('; ', $rejected).'. ' : '')
            .'Write in '.$language.'.',
            [AiInput::text(json_encode(compact('offers', 'pantry', 'candidates', 'wishes', 'seasonal'), JSON_UNESCAPED_UNICODE))],
            'suggestions',
            $this->object([
                'picks' => $this->list($this->object([
                    'recipe_id' => ['type' => 'integer'],
                    'reason' => ['type' => 'string'],
                    'uses_offers' => $this->list(['type' => 'string']),
                    'uses_pantry' => $this->list(['type' => 'string']),
                ])),
                'ideas' => $this->list($this->object([
                    'name' => ['type' => 'string'],
                    'reason' => ['type' => 'string'],
                    'servings' => ['type' => 'integer'],
                    'category' => ['type' => 'string'],
                    'complexity' => ['type' => 'string', 'enum' => array_values($complexities)],
                    'ingredients' => $this->list($this->ingredient()),
                    'instructions' => ['type' => 'string'],
                    'uses_offers' => $this->list(['type' => 'string']),
                    'uses_pantry' => $this->list(['type' => 'string']),
                ])),
            ]),
        );

        $ids = array_column($candidates, 'id');

        return [
            'picks' => collect($result['picks'] ?? [])->filter(fn ($pick) => in_array($pick['recipe_id'] ?? null, $ids, true))->unique('recipe_id')->values()->all(),
            'ideas' => $ideas ? array_values($result['ideas'] ?? []) : [],
        ];
    }

    /**
     * Ingredients and preparation of a dish the user typed (planner step 3, `custom`), for its servings.
     * Same shape as the ingredients and instructions of an AI idea.
     *
     * @return array{ingredients: list<array{amount: int|float|null, unit: ?string, name: string}>, instructions: string}
     */
    public function dishDetails(string $name, int $servings, string $language): array
    {
        $result = $this->structured('planner.dish',
            'You write the recipe of a dish a user typed into a meal planner. Use the usual, home-style version of the dish '
            .'(if the name is unclear, the most common dish of that name). Give the ingredients for '.$servings.' servings '
            .'(amount as number or null, unit like g, kg, ml, dl, l, Stk., EL, TL, Prise or null) and short step-by-step '
            .'instructions as a numbered list. Ingredients have short, generic names without brand, label or quality '
            .'(e.g. "Kartoffeln", not "Bio-Kartoffeln"). Write in '.$language.'.',
            [AiInput::text(json_encode(['dish' => $name, 'servings' => $servings], JSON_UNESCAPED_UNICODE))],
            'dish',
            $this->object([
                'ingredients' => $this->list($this->ingredient()),
                'instructions' => ['type' => 'string'],
            ]),
        );

        return [
            'ingredients' => collect($result['ingredients'] ?? [])
                ->filter(fn ($ingredient) => filled($ingredient['name'] ?? null))
                ->map(fn (array $ingredient) => [
                    'amount' => is_numeric($ingredient['amount'] ?? null) && $ingredient['amount'] > 0 ? $ingredient['amount'] : null,
                    'unit' => filled($ingredient['unit'] ?? null) ? mb_substr($ingredient['unit'], 0, 50) : null,
                    'name' => mb_substr($ingredient['name'], 0, 255),
                ])
                ->take(100)
                ->values()
                ->all(),
            'instructions' => mb_substr(trim((string) ($result['instructions'] ?? '')), 0, 20000),
        ];
    }

    /**
     * Shopping list for the chosen recipes: merged ingredients, offers marked (shop, note),
     * what is at home flagged.
     *
     * @param  list<array{name: string, servings: int|float|null, ingredients: list<array<string, mixed>>}>  $recipes
     * @param  list<array<string, mixed>>  $offers
     * @param  list<array<string, mixed>>  $pantry
     * @return list<array{name: string, amount: ?float, unit: ?string, store: ?string, note: ?string, at_home: bool, recipes: list<string>}>
     */
    public function shoppingList(array $recipes, array $offers, array $pantry, string $language): array
    {
        $result = $this->structured('planner.list',
            'Turn the ingredients of these recipes into one shopping list. Merge the same ingredient across recipes and add up the '
            .'amounts when the units fit (convert g/kg, ml/dl/l); keep separate entries otherwise. Use short, generic names. '
            .'Skip water, salt, pepper and other basics a household always has unless listed with a large amount. '
            .'If an offer can be bought for an entry, set "offer" to the exact offer name (also for a more specific product, '
            .'e.g. "Kürbis" ↔ "Butternusskürbis", "Kartoffeln" ↔ "Bio-Kartoffeln"), but keep the generic name for the entry '
            .'(e.g. "Kartoffeln", not "Bio-Kartoffeln"; the offer is linked by "offer"). '
            .'If it is in the pantry, set "at_home" true. '
            .'"recipes" lists the recipe names that need it. '
            .'A recipe without ingredients is a dish the user typed whose details were not created: use the usual ingredients of that dish for its servings. '
            .'Write in '.$language.'.',
            [AiInput::text(json_encode(compact('recipes', 'offers', 'pantry'), JSON_UNESCAPED_UNICODE))],
            'shopping_list',
            $this->object(['items' => $this->list($this->object([
                'name' => ['type' => 'string'],
                'amount' => $this->nullable('number'),
                'unit' => $this->nullable('string'),
                'offer' => $this->nullable('string'),
                'at_home' => ['type' => 'boolean'],
                'recipes' => $this->list(['type' => 'string']),
            ]))]),
        );

        $offersByName = collect($offers)->keyBy('name');

        return collect($result['items'] ?? [])
            ->filter(fn ($item) => filled($item['name'] ?? null))
            ->map(function (array $item) use ($offersByName) {
                $offer = $offersByName->get($item['offer'] ?? '');

                return [
                    'name' => $item['name'],
                    'amount' => $this->roundForShopping($item['amount'] ?? null, $item['unit'] ?? null),
                    'unit' => $item['unit'] ?? null,
                    'store' => $offer['store'] ?? null,
                    'note' => $offer ? Offer::note($offer, $item['name']) : null,
                    'at_home' => (bool) ($item['at_home'] ?? false),
                    'recipes' => array_values($item['recipes'] ?? []),
                ];
            })
            ->values()
            ->all();
    }

    /**
     * Scaled recipes give amounts like 3.33 onions or 66.67 g: round up to what one buys.
     * Pieces (no unit, Stk., Bund, …) to whole numbers, weights and volumes to sensible steps.
     */
    public function roundForShopping(int|float|null $amount, ?string $unit): int|float|null
    {
        if ($amount === null || $amount <= 0) {
            return null;
        }

        $unit = mb_strtolower(trim((string) $unit, ' .'));
        $step = match (true) {
            in_array($unit, ['g', 'ml'], true) => $amount >= 200 ? 50 : ($amount >= 50 ? 10 : 5),
            in_array($unit, ['kg', 'l'], true) => 0.1,
            in_array($unit, ['dl', 'cl'], true) => 0.5,
            default => 1,
        };

        return round(ceil(round($amount / $step, 6)) * $step, 2);
    }

    /**
     * One structured request through the gateway (capability vision when photos or files are sent).
     *
     * @param  list<array<string, mixed>>  $content
     * @param  array<string, mixed>  $schema
     * @return array<string, mixed>
     *
     * @throws AiException
     */
    private function structured(string $feature, string $instructions, array $content, string $name, array $schema): array
    {
        return $this->gateway->structured($this->feature ?? $feature, $this->user, new StructuredRequest($instructions, $content, $name, $schema));
    }

    /**
     * @return array<string, mixed>
     */
    private function ingredient(): array
    {
        return $this->object([
            'amount' => $this->nullable('number'),
            'unit' => $this->nullable('string'),
            'name' => ['type' => 'string'],
        ]);
    }

    /**
     * Strict JSON schema object: every property required, nothing else allowed.
     *
     * @param  array<string, mixed>  $properties
     * @return array<string, mixed>
     */
    private function object(array $properties): array
    {
        return ['type' => 'object', 'properties' => $properties, 'required' => array_keys($properties), 'additionalProperties' => false];
    }

    /**
     * @param  array<string, mixed>  $items
     * @return array<string, mixed>
     */
    private function list(array $items): array
    {
        return ['type' => 'array', 'items' => $items];
    }

    /**
     * @return array<string, mixed>
     */
    private function nullable(string $type): array
    {
        return ['type' => [$type, 'null']];
    }
}
