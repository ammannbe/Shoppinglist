<?php

namespace App\Http\Controllers;

use App\Support\WebManifest;
use Illuminate\Http\Response;

/**
 * `GET /manifest.webmanifest`: the manifest with the names of `APP_NAME`/`APP_SHORT_NAME` (see `WebManifest`).
 * Outside the web middleware (no session cookie, no locale or access checks), cached for an hour with an ETag
 * (`cache.headers`, 304 on a match).
 */
class WebManifestController extends Controller
{
    public function __invoke(): Response
    {
        return response(WebManifest::json(), 200, ['Content-Type' => 'application/manifest+json']);
    }
}
