<?php

return [

    /*
    |--------------------------------------------------------------------------
    | Third Party Services
    |--------------------------------------------------------------------------
    |
    | This file is for storing the credentials for third party services such
    | as Resend, Postmark, AWS, and more. This file provides the de facto
    | location for this type of information, allowing packages to have
    | a conventional file to locate the various service credentials.
    |
    */

    'postmark' => [
        'key' => env('POSTMARK_API_KEY'),
    ],

    'resend' => [
        'key' => env('RESEND_API_KEY'),
    ],

    'ses' => [
        'key' => env('AWS_ACCESS_KEY_ID'),
        'secret' => env('AWS_SECRET_ACCESS_KEY'),
        'region' => env('AWS_DEFAULT_REGION', 'us-east-1'),
    ],

    // Legacy alias of config/ai.php `providers.openai` (same OPENAI_* variables): these values win there
    // (App\Ai\AiConfig::get), so changing them at runtime (tests) still applies. Providers, models and
    // capabilities: config/ai.php.
    'openai' => [
        'key' => env('OPENAI_API_KEY'),
        'model' => env('OPENAI_MODEL', 'gpt-6-luna'),
        // Only for reasoning models (gpt-5, o-series); empty to omit the parameter.
        'reasoning_effort' => env('OPENAI_REASONING_EFFORT', 'low'),
        'url' => env('OPENAI_URL', 'https://api.openai.com/v1'),
        'timeout' => (int) env('OPENAI_TIMEOUT', 150),
    ],

    // Recipe app connected with OAuth ("white label": name and URL from the environment).
    // Without URL and client the connection is hidden. See app/Recipes.
    'recipes' => [
        'name' => env('RECIPES_NAME', 'RecipeManager'),
        'url' => rtrim((string) env('RECIPES_URL'), '/'),
        'client_id' => env('RECIPES_CLIENT_ID'),
        'client_secret' => env('RECIPES_CLIENT_SECRET'),
    ],

    // Open Food Facts lookup of unknown barcodes (App\Http\Controllers\CodeLookupController, opt-in per user): only the
    // GTIN is sent, from our server, with the custom User-Agent OFF requires (`Shoppinglist/1.0 (<contact>)`).
    'openfoodfacts' => [
        'url' => rtrim((string) env('OPENFOODFACTS_URL', 'https://world.openfoodfacts.org'), '/'),
        'contact' => env('OPENFOODFACTS_CONTACT', 'technik@narrenhaus.ch'),
        'timeout' => 5,
        // Requests per minute to OFF for the whole server (all users share its IP; OFF allows 15 product reads/min).
        'per_minute' => 10,
        // Of these, per user (lookups that reach OFF; cached answers only count against the route's throttle).
        'per_user_per_minute' => 3,
    ],

    // Optional OpenID Connect login (see config/login.php).
    'oidc' => [
        'base_url' => env('AUTH_OIDC_ISSUER'),
        'client_id' => env('AUTH_OIDC_CLIENT_ID'),
        'client_secret' => env('AUTH_OIDC_CLIENT_SECRET'),
        'redirect' => env('AUTH_OIDC_REDIRECT_URI'),
        'verify_jwt' => true,
    ],

    'slack' => [
        'notifications' => [
            'bot_user_oauth_token' => env('SLACK_BOT_USER_OAUTH_TOKEN'),
            'channel' => env('SLACK_BOT_USER_DEFAULT_CHANNEL'),
        ],
    ],

];
