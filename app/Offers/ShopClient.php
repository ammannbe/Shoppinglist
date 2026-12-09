<?php

namespace App\Offers;

use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Sleep;
use Throwable;

/**
 * HTTP for one shop and run, with the rules every fetcher has to follow: the honest user agent,
 * robots.txt of every host (read once, counts as a request), a pause between requests (at least
 * `offers.pause`, a longer Crawl-delay wins), at most `offers.max_requests` requests, the request
 * timeout, at most one retry (5xx, timeout) and the deadline of the run. A block (401, 403, 429,
 * a challenge page) or a disallowed path ends the shop's run: never try to get around it.
 */
class ShopClient
{
    private int $requests = 0;

    private ?float $lastRequestAt = null;

    /** @var array<string, Robots> by scheme://host */
    private array $robots = [];

    public function __construct(private readonly ?Carbon $deadline = null) {}

    public function requests(): int
    {
        return $this->requests;
    }

    /**
     * @param  array<string, mixed>  $query
     * @param  array<string, string>  $headers
     */
    public function get(string $url, array $query = [], array $headers = []): Response
    {
        if ($query !== []) {
            $url .= (str_contains($url, '?') ? '&' : '?').http_build_query($query);
        }

        return $this->send('GET', $url, null, $headers);
    }

    /**
     * @param  array<string, mixed>  $json
     * @param  array<string, string>  $headers
     */
    public function postJson(string $url, array $json, array $headers = []): Response
    {
        return $this->send('POST', $url, $json, $headers);
    }

    /**
     * Downloads a large file (a PDF flyer) straight into `$path`, never into memory: the same rules
     * as every request, but the timeout `offers.download_timeout`, at most `offers.max_download_bytes`
     * and no retry (a second download of a big file is not worth it). Returns false if the file does
     * not exist (404, e.g. not published yet).
     *
     * @param  array<string, string>  $headers
     */
    public function download(string $url, string $path, array $headers = []): bool
    {
        $robots = $this->robotsFor($url);
        $parts = parse_url($url);
        if (! $robots->allows($parts['path'] ?? '/')) {
            throw new FetchFailed("robots.txt disallows {$url}, skipped.");
        }

        $max = (int) config('offers.max_download_bytes');
        $tooLarge = fn () => new FetchFailed('The file is larger than '.round($max / 1048576)." MB ({$url}), skipped.");
        $this->beforeRequest($robots->crawlDelay);
        try {
            $response = $this->http()
                ->timeout((int) config('offers.download_timeout'))
                ->withHeaders($headers)
                ->sink($path)
                ->withOptions([
                    'on_headers' => function ($response) use ($max, $tooLarge) {
                        if ((int) $response->getHeaderLine('Content-Length') > $max) {
                            throw $tooLarge();
                        }
                    },
                    'progress' => function ($total, $downloaded) use ($max, $tooLarge) {
                        if ($downloaded > $max) {
                            throw $tooLarge();
                        }
                    },
                ])
                ->get($url);
        } catch (Throwable $exception) {
            // Guzzle wraps an exception of the size checks (on_headers, progress) one or two levels deep.
            for ($cause = $exception; $cause !== null; $cause = $cause->getPrevious()) {
                if ($cause instanceof FetchFailed) {
                    throw $cause;
                }
            }
            throw new FetchFailed("No answer from {$url} (".class_basename($exception).').');
        }

        if ($response->status() === 404) {
            return false;
        }
        $this->guardBlocked($url, $response);
        if (! $response->successful()) {
            throw new FetchFailed("HTTP {$response->status()} for {$url}.");
        }
        if (filesize($path) > $max) {
            throw $tooLarge();
        }

        return true;
    }

    /**
     * @param  array<string, mixed>|null  $json
     * @param  array<string, string>  $headers
     */
    private function send(string $method, string $url, ?array $json, array $headers): Response
    {
        $robots = $this->robotsFor($url);
        $parts = parse_url($url);
        $path = ($parts['path'] ?? '/').(isset($parts['query']) ? '?'.$parts['query'] : '');
        if (! $robots->allows($path)) {
            throw new FetchFailed("robots.txt disallows {$url}, skipped.");
        }

        $response = $this->attempt($method, $url, $json, $headers, $robots);
        if ($response === null || $response->serverError()) {
            // One retry for timeouts and server errors, never more.
            $response = $this->attempt($method, $url, $json, $headers, $robots);
        }
        if ($response === null) {
            throw new FetchFailed("No answer from {$url} (timeout).");
        }
        $this->guardBlocked($url, $response);
        if (! $response->successful()) {
            throw new FetchFailed("HTTP {$response->status()} for {$url}.");
        }

        return $response;
    }

    /**
     * @param  array<string, mixed>|null  $json
     * @param  array<string, string>  $headers
     */
    private function attempt(string $method, string $url, ?array $json, array $headers, Robots $robots): ?Response
    {
        $this->beforeRequest($robots->crawlDelay);
        try {
            $request = $this->http()->withHeaders($headers);

            return $json === null ? $request->get($url) : $request->post($url, $json);
        } catch (ConnectionException) {
            return null;
        }
    }

    private function robotsFor(string $url): Robots
    {
        $parts = parse_url($url);
        $origin = ($parts['scheme'] ?? 'https').'://'.($parts['host'] ?? '');
        if (isset($this->robots[$origin])) {
            return $this->robots[$origin];
        }

        $this->beforeRequest(null);
        try {
            $response = $this->http()->get($origin.'/robots.txt');
        } catch (ConnectionException) {
            throw new FetchFailed("robots.txt of {$origin} not reachable, skipped.");
        }
        $this->guardBlocked($origin.'/robots.txt', $response);

        return $this->robots[$origin] = match (true) {
            $response->successful() => Robots::parse($response->body(), config('offers.user_agent')),
            // RFC 9309: unavailable (4xx) allows everything, unreachable (5xx) nothing.
            $response->clientError() => Robots::allowAll(),
            default => throw new FetchFailed("robots.txt of {$origin} answers {$response->status()}, skipped."),
        };
    }

    private function beforeRequest(?float $crawlDelay): void
    {
        if ($this->requests >= (int) config('offers.max_requests')) {
            throw new FetchFailed('More than '.config('offers.max_requests').' requests needed, stopped.');
        }
        if ($this->deadline !== null && now()->greaterThan($this->deadline)) {
            throw new FetchFailed('Time limit of the run reached.');
        }
        if ($this->lastRequestAt !== null) {
            $wait = max((float) config('offers.pause'), $crawlDelay ?? 0) - (microtime(true) - $this->lastRequestAt);
            if ($wait > 0) {
                Sleep::for((int) ceil($wait * 1000))->milliseconds();
            }
        }
        $this->requests++;
        $this->lastRequestAt = microtime(true);
    }

    private function guardBlocked(string $url, Response $response): void
    {
        $challenge = $response->successful() && str_contains((string) $response->header('Content-Type'), 'html')
            && preg_match('/captcha|cf-challenge|challenge-platform|just a moment\.\.\./i', substr($response->body(), 0, 20000));
        if (in_array($response->status(), [401, 403, 429], true) || $challenge) {
            throw FetchFailed::blocked($url, $response->status());
        }
    }

    private function http(): PendingRequest
    {
        return Http::withUserAgent(config('offers.user_agent'))
            ->timeout((int) config('offers.timeout'))
            ->connectTimeout(10)
            ->withOptions(['allow_redirects' => ['max' => 2]]);
    }
}
