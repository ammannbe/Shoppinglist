<?php

namespace App\Providers;

use App\Ai\AiRateLimit;
use App\Ai\Credentials\CredentialChain;
use App\Ai\Credentials\CredentialResolver;
use App\Ai\Credentials\GlobalKeyResolver;
use App\Ai\VoiceLimits;
use App\Auth\OidcProvider;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\ServiceProvider;
use SocialiteProviders\Manager\SocialiteWasCalled;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        // Keys of the AI requests: only the app's key for now (see CredentialChain for the own keys of users).
        $this->app->bind(CredentialResolver::class, fn () => new CredentialChain([new GlobalKeyResolver]));
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        Event::listen(function (SocialiteWasCalled $event): void {
            $event->extendSocialite('oidc', OidcProvider::class);
        });

        // The AI requests use one key for all users: limit them per user.
        RateLimiter::for(AiRateLimit::NAME, fn (Request $request) => Limit::perHour(AiRateLimit::PER_HOUR)->by((string) $request->user()?->id));
        // Voice input: interpretations per day, transcriptions per minute (the audio seconds: VoiceLimits).
        RateLimiter::for(VoiceLimits::NAME, fn (Request $request) => VoiceLimits::limit($request));
    }
}
