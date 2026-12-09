<?php

namespace App\Offers;

/**
 * The rules of a robots.txt for one user agent (RFC 9309): the group naming our product token,
 * otherwise the `*` group. Longest matching rule wins, Allow wins a tie; `*` and `$` are supported.
 */
class Robots
{
    /**
     * @param  list<array{allow: bool, pattern: string}>  $rules
     */
    public function __construct(private array $rules = [], public readonly ?float $crawlDelay = null) {}

    public static function allowAll(): self
    {
        return new self;
    }

    public static function disallowAll(): self
    {
        return new self([['allow' => false, 'pattern' => '/']]);
    }

    /**
     * @param  string  $agent  our user agent; its product token (before the "/") selects the group
     */
    public static function parse(string $content, string $agent): self
    {
        $token = strtolower(trim(explode('/', $agent, 2)[0]));
        // Groups: user agents followed by their rules; consecutive user-agent lines share a group.
        $groups = [];
        $current = null;
        $inAgents = false;
        foreach (preg_split('/\r\n|\r|\n/', $content) as $line) {
            $line = trim(preg_replace('/#.*$/', '', $line));
            if (! str_contains($line, ':')) {
                continue;
            }
            [$key, $value] = array_map('trim', explode(':', $line, 2));
            $key = strtolower($key);
            if ($key === 'user-agent') {
                if (! $inAgents) {
                    $groups[] = ['agents' => [], 'rules' => [], 'delay' => null];
                    $current = array_key_last($groups);
                }
                $groups[$current]['agents'][] = strtolower($value);
                $inAgents = true;

                continue;
            }
            $inAgents = false;
            if ($current === null) {
                continue;
            }
            if ($key === 'allow' || $key === 'disallow') {
                // An empty Disallow allows everything.
                if ($value !== '') {
                    $groups[$current]['rules'][] = ['allow' => $key === 'allow', 'pattern' => $value];
                }
            } elseif ($key === 'crawl-delay' && is_numeric($value)) {
                $groups[$current]['delay'] = (float) $value;
            }
        }

        $matching = array_filter($groups, fn (array $group) => collect($group['agents'])->contains(fn (string $name) => $name === $token));
        if ($matching === []) {
            $matching = array_filter($groups, fn (array $group) => in_array('*', $group['agents'], true));
        }
        $rules = array_merge(...array_values(array_map(fn (array $group) => $group['rules'], $matching)) ?: [[]]);
        $delays = array_filter(array_map(fn (array $group) => $group['delay'], $matching), fn ($delay) => $delay !== null);

        return new self($rules, $delays === [] ? null : max($delays));
    }

    /**
     * Whether the path (with query) may be fetched.
     */
    public function allows(string $path): bool
    {
        $best = null;
        foreach ($this->rules as $rule) {
            if (! $this->matches($rule['pattern'], $path)) {
                continue;
            }
            $length = strlen($rule['pattern']);
            if ($best === null || $length > $best['length'] || ($length === $best['length'] && $rule['allow'])) {
                $best = ['length' => $length, 'allow' => $rule['allow']];
            }
        }

        return $best === null || $best['allow'];
    }

    private function matches(string $pattern, string $path): bool
    {
        $anchored = str_ends_with($pattern, '$');
        $regex = implode('.*', array_map(fn (string $part) => preg_quote($part, '#'), explode('*', rtrim($pattern, '$'))));

        return (bool) preg_match('#^'.$regex.($anchored ? '$' : '').'#', $path);
    }
}
