<?php

namespace App\Support;

/**
 * The voice input's vocabulary (database/data/voice-vocabulary.json, shared with resources/js/voice/match.js and
 * repair.js): synonym groups (first = the name a new item gets), extra pantry terms and function words.
 */
class VoiceVocabulary
{
    /** @var array<string, mixed>|null */
    private static ?array $data = null;

    /** @return array{synonyms: list<list<string>>, hypernyms?: array<string, list<string>>, descriptors?: array<string, list<string>>, terms: list<string>, function_words: list<string>} */
    public static function data(): array
    {
        return self::$data ??= json_decode((string) file_get_contents(database_path('data/voice-vocabulary.json')), true, flags: JSON_THROW_ON_ERROR);
    }

    /** @return list<list<string>> */
    public static function groups(): array
    {
        return self::data()['synonyms'];
    }

    /**
     * Dialect and colloquial word => the name the list uses, for the prompt. Plain singular/plural forms of the main
     * name («Ei» for «Eier», «Tomate») are left out (the model knows them).
     *
     * @return array<string, string>
     */
    public static function synonyms(): array
    {
        $map = [];
        foreach (self::groups() as $group) {
            $main = $group[0];
            foreach (array_slice($group, 1) as $word) {
                $a = self::fold($word);
                $b = self::fold($main);
                if (str_starts_with($a, $b) || str_starts_with($b, $a)) {
                    continue;
                }
                $map[$word] = $main;
            }
        }

        return $map;
    }

    /**
     * Every name of the vocabulary that may be a correction target (main names, the other names, the terms).
     *
     * @return list<string>
     */
    public static function names(): array
    {
        return array_values(array_unique([...array_merge(...self::groups()), ...self::data()['terms']]));
    }

    /**
     * General name => the specific products it covers («Teigwaren» => Spaghetti, Penne …), for the prompt.
     *
     * @return array<string, list<string>>
     */
    public static function hypernyms(): array
    {
        return self::data()['hypernyms'] ?? [];
    }

    public static function fold(string $name): string
    {
        return str_replace('ß', 'ss', mb_strtolower(trim($name)));
    }
}
