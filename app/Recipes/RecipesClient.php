<?php

namespace App\Recipes;

use App\Models\User;
use Illuminate\Contracts\Cache\LockTimeoutException;
use Illuminate\Http\Client\RequestException;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;

/**
 * API of the connected recipe app (OAuth 2 with Laravel Passport on the other side).
 * Tokens are stored per user (users.recipes_connection) and refreshed when expired.
 *
 * Passport rotates the refresh token and revokes the old access token on every refresh, so two
 * requests of the same user (two devices, or parallel requests of one) must never refresh with
 * the same refresh token: refreshing runs under a per-user lock and first takes tokens another
 * request stored meanwhile. Only a refresh token the recipe app refuses ends the connection; it
 * is then marked `expired_at` (the settings and the planner ask to connect again).
 */
class RecipesClient
{
    /** Seconds a refresh may wait for another request's refresh of the same user. */
    private const LOCK_WAIT = 25;

    public static function enabled(): bool
    {
        return filled(config('services.recipes.url')) && filled(config('services.recipes.client_id'));
    }

    public static function redirectUri(): string
    {
        return route('recipes.callback');
    }

    /**
     * `sso=1` only for users linked to the OIDC login: the recipe app then sends its guests
     * straight to the same provider, everybody else gets its login form.
     */
    public function authorizeUrl(string $state, ?User $user = null): string
    {
        return config('services.recipes.url').'/oauth/authorize?'.http_build_query(array_filter([
            'client_id' => config('services.recipes.client_id'),
            'redirect_uri' => self::redirectUri(),
            'response_type' => 'code',
            'scope' => '',
            'state' => $state,
            'sso' => filled($user?->oidc_sub) ? '1' : null,
        ], fn ($value) => $value !== null));
    }

    /**
     * Exchange the authorization code and store the connection.
     *
     * @throws RequestException
     */
    public function connect(User $user, string $code): void
    {
        $tokens = $this->token(['grant_type' => 'authorization_code', 'code' => $code, 'redirect_uri' => self::redirectUri()]);
        $this->store($user, $tokens);

        $account = $this->get($user, '/api/user');
        $user->recipes_connection = [...$user->recipes_connection, 'account' => [
            'name' => $account['name'] ?? null,
            'email' => $account['email'] ?? null,
        ]];
        $user->save();
    }

    public function disconnect(User $user): void
    {
        $user->forceFill(['recipes_connection' => null])->save();
    }

    public static function connected(User $user): bool
    {
        return self::enabled() && filled($user->recipes_connection['access_token'] ?? null);
    }

    /**
     * The connection as the app shows it (`/me` `recipes`, and with answers of requests that
     * needed the recipe app, so the device never keeps a stale "connected"). Null when not configured.
     *
     * @return array{name: mixed, url: mixed, connected: bool, expired: bool, account: mixed}|null
     */
    public static function state(User $user): ?array
    {
        if (! self::enabled()) {
            return null;
        }

        return [
            'name' => config('services.recipes.name'),
            'url' => config('services.recipes.url'),
            'connected' => self::connected($user),
            // The recipe app refused the refresh token: connect again (not shown after "Disconnect").
            'expired' => ! self::connected($user) && filled($user->recipes_connection['expired_at'] ?? null),
            'account' => $user->recipes_connection['account'] ?? null,
        ];
    }

    /**
     * @return array<string, mixed>
     *
     * @throws RecipesException
     */
    public function get(User $user, string $path, array $query = [], int $timeout = 20): array
    {
        return $this->request($user, fn (string $token) => Http::withToken($token)->acceptJson()->timeout($timeout)->get($this->url($path), $query));
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     *
     * @throws RecipesException
     */
    public function post(User $user, string $path, array $data): array
    {
        return $this->request($user, fn (string $token) => Http::withToken($token)->acceptJson()->timeout(20)->post($this->url($path), $data));
    }

    /**
     * @param  callable(string): Response  $send
     * @return array<string, mixed>
     */
    private function request(User $user, callable $send): array
    {
        if (! self::connected($user)) {
            throw new RecipesException('Not connected.');
        }

        if (self::expiresSoon($user->recipes_connection)) {
            $this->refresh($user, $user->recipes_connection['access_token']);
        }

        $token = $user->recipes_connection['access_token'];
        $response = $send($token);
        if ($response->status() === 401) {
            $this->refresh($user, $token);
            $response = $send($user->recipes_connection['access_token']);
        }

        if ($response->failed()) {
            throw RecipesException::fromResponse($response);
        }

        return $response->json() ?? [];
    }

    /**
     * New tokens for the user, unless another request stored newer ones than `$used` meanwhile (the
     * model of a longer request, e.g. an AI suggestion, may be older than the stored connection).
     * A refresh token the recipe app refuses (400/401: revoked or already used) ends the connection.
     *
     * @throws RecipesException
     */
    private function refresh(User $user, ?string $used): void
    {
        try {
            Cache::lock('recipes-refresh:'.$user->id, self::LOCK_WAIT + 5)->block(self::LOCK_WAIT, function () use ($user, $used) {
                $stored = $this->stored($user);
                if (! filled($stored['access_token'] ?? null)) {
                    throw new RecipesException('The connection expired.', 401);
                }
                if ($stored['access_token'] !== $used && ! self::expiresSoon($stored)) {
                    return;
                }

                try {
                    $this->store($user, $this->token([
                        'grant_type' => 'refresh_token',
                        'refresh_token' => $stored['refresh_token'] ?? '',
                    ]));
                } catch (RequestException $e) {
                    if (in_array($e->response->status(), [400, 401], true)) {
                        $this->expire($user);
                    }
                    throw new RecipesException('The connection expired.', 401, $e);
                }
            });
        } catch (LockTimeoutException $e) {
            throw new RecipesException('The connection is being renewed.', 503, $e);
        }
    }

    /**
     * Reloads the stored connection into the model (another request may have refreshed or ended it).
     *
     * @return array<string, mixed>|null
     */
    private function stored(User $user): ?array
    {
        $stored = User::query()->whereKey($user->getKey())->first()?->recipes_connection;
        $user->recipes_connection = $stored;
        $user->syncOriginalAttribute('recipes_connection');

        return $stored;
    }

    /**
     * The recipe app refused the refresh token: tokens are dropped, the account is kept to name it.
     */
    private function expire(User $user): void
    {
        $user->forceFill(['recipes_connection' => [
            'account' => $user->recipes_connection['account'] ?? null,
            'expired_at' => now()->timestamp,
        ]])->save();
    }

    /**
     * @param  array<string, mixed>|null  $connection
     */
    private static function expiresSoon(?array $connection): bool
    {
        return ($connection['expires_at'] ?? PHP_INT_MAX) < now()->addMinute()->timestamp;
    }

    /**
     * @param  array<string, string>  $params
     * @return array<string, mixed>
     *
     * @throws RequestException
     */
    private function token(array $params): array
    {
        return Http::asForm()->acceptJson()->timeout(20)->post(config('services.recipes.url').'/oauth/token', [
            ...$params,
            'client_id' => config('services.recipes.client_id'),
            'client_secret' => config('services.recipes.client_secret'),
        ])->throw()->json();
    }

    /**
     * @param  array<string, mixed>  $tokens
     */
    private function store(User $user, array $tokens): void
    {
        $user->recipes_connection = [
            ...collect($user->recipes_connection ?? [])->except('expired_at')->all(),
            'access_token' => $tokens['access_token'],
            'refresh_token' => $tokens['refresh_token'] ?? ($user->recipes_connection['refresh_token'] ?? null),
            'expires_at' => now()->addSeconds((int) ($tokens['expires_in'] ?? 3600))->timestamp,
        ];
        $user->save();
    }

    private function url(string $path): string
    {
        return config('services.recipes.url').$path;
    }
}
