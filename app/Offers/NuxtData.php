<?php

namespace App\Offers;

/**
 * Reads the `__NUXT_DATA__` payload of a server-rendered Nuxt page (devalue format: a flat
 * array, objects and arrays refer to other entries by index).
 */
class NuxtData
{
    /** @var array<int, mixed> */
    private array $data;

    /** @var array<int, mixed> */
    private array $resolved = [];

    private function __construct(array $data)
    {
        $this->data = $data;
    }

    /**
     * The payload of the page, null if it has none.
     *
     * @return array<string, mixed>|null
     */
    public static function fromHtml(string $html): ?array
    {
        if (! preg_match('#<script[^>]*id="__NUXT_DATA__"[^>]*>(.*?)</script>#s', $html, $match)) {
            return null;
        }
        $data = json_decode($match[1], true);
        if (! is_array($data) || $data === []) {
            return null;
        }
        $root = (new self($data))->resolve(0);

        return is_array($root) ? $root : null;
    }

    private function resolve(int $index, int $depth = 0): mixed
    {
        if (array_key_exists($index, $this->resolved)) {
            return $this->resolved[$index];
        }
        if ($depth > 64 || ! array_key_exists($index, $this->data)) {
            return null;
        }
        $value = $this->data[$index];
        if (is_array($value) && array_is_list($value) && isset($value[0]) && is_string($value[0])) {
            // Wrapped values: ["Reactive", ref], ["Ref", ref], ["Date", "..."], ["Set", ...] …
            return $this->resolved[$index] = in_array($value[0], ['Reactive', 'ShallowReactive', 'Ref', 'ShallowRef'], true) && isset($value[1])
                ? $this->resolve((int) $value[1], $depth + 1)
                : null;
        }
        if (is_array($value)) {
            $result = [];
            foreach ($value as $key => $ref) {
                $result[$key] = is_int($ref) && $ref >= 0 ? $this->resolve($ref, $depth + 1) : null;
            }

            return $this->resolved[$index] = $result;
        }

        return $this->resolved[$index] = $value;
    }
}
