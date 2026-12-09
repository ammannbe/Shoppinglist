<?php

namespace Tests\Feature;

use App\Models\Offer;
use App\Models\User;
use App\Offers\Fetchers\OfferFetcher;
use App\Offers\OfferWeek;
use App\Offers\Robots;
use App\Offers\ShopClient;
use Carbon\CarbonInterval;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Sleep;
use Tests\TestCase;

class OfferFetchTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        Sleep::fake();
        // Friday: the offers week started on Thursday 3.12. (Lidl KW49, Aldi 30.11. + 3.12., Coop W49).
        $this->travelTo(Carbon::parse('2026-12-04 08:00', 'Europe/Zurich'));
        // Coop's flyer text goes to the AI; the fixture is a tiny PDF (tests/Fixtures/offers/coop-flyer.pdf).
        config([
            'services.openai.key' => 'test-key',
            'services.openai.url' => 'https://openai.test/v1',
            'offers.coop.min_text' => 100,
            'offers.coop.min_offers' => 2,
        ]);
    }

    public function test_the_offers_of_the_shops_are_imported_as_read_only_shared_offers(): void
    {
        $this->fakeShops();

        $this->artisan('offers:fetch')->assertSuccessful();

        $this->assertSame(['A' => 3, 'C' => 4, 'D' => 6, 'L' => 3], Offer::query()->selectRaw('store, count(*) as n')->groupBy('store')->orderBy('store')->pluck('n', 'store')->map(fn ($n) => (int) $n)->all());
        $this->assertSame(0, Offer::whereNotNull('user_id')->orWhere('shared', false)->count());

        // Denner: prices, "statt", dates of the label; assortment offers get their discount from the name.
        $beer = Offer::where('name', 'Feldschlösschen Bier Original')->sole();
        $this->assertSame([27.6, 46.0, '−40 %', '2026-12-03', '2026-12-09'], [$beer->price, $beer->regular_price, $beer->discount, $beer->valid_from->toDateString(), $beer->valid_until->toDateString()]);
        $loreal = Offer::where('store', 'D')->where('name', 'like', '%Oreal%')->sole();
        $this->assertSame(["L'Oreal Sortiment", null, '−30 % ab 2 Stück'], [$loreal->name, $loreal->price, $loreal->discount]);

        // Aldi: groceries only (no Christmas tree stand or scented candle), no end date, a reduction from "was".
        $this->assertEqualsCanonicalizing(['Olivenöl, Extra Nativ', 'Kochbutter', 'Nachfüllpackung, Instantkaffee, Classic'], Offer::where('store', 'A')->pluck('name')->all());
        $butter = Offer::where('name', 'Kochbutter')->sole();
        $this->assertSame(['Züger Frischkäse', 12.69, 12.89, '−2 %', '2026-12-03', null], [$butter->brand, $butter->price, $butter->regular_price, $butter->discount, $butter->valid_from->toDateString(), $butter->valid_until]);

        // Lidl: food of the flyer, the brand taken off the title, the flyer's dates.
        $this->assertEqualsCanonicalizing(['Milchdrink 1,5% UHT/Multipack', 'Avocado', 'Prosecco Valdobbiadene DOCG'], Offer::where('store', 'L')->pluck('name')->all());
        $milk = Offer::where('name', 'Milchdrink 1,5% UHT/Multipack')->sole();
        $this->assertSame(['Qualité Suisse', 6.95, '2026-12-10', '2026-12-16'], [$milk->brand, $milk->price, $milk->valid_from->toDateString(), $milk->valid_until->toDateString()]);

        // Honest user agent on every request, robots.txt read once per host, a pause between requests.
        Http::assertSent(fn (Request $request) => $request->header('User-Agent') === [config('offers.user_agent')]);
        Http::assertNotSent(fn (Request $request) => ! str_contains($request->url(), 'openai.test') && $request->header('User-Agent') !== [config('offers.user_agent')]);
        $this->assertCount(1, Http::recorded(fn (Request $request) => $request->url() === 'https://www.denner.ch/robots.txt'));
        // Denner 3, Aldi 4, Lidl 4, Coop 2 requests: every request after a shop's first one waits 5 s.
        Sleep::assertSlept(fn (CarbonInterval $duration) => $duration->totalMilliseconds >= 4900 && $duration->totalMilliseconds <= 5000, 9);
    }

    public function test_running_again_updates_instead_of_adding(): void
    {
        $this->fakeShops();
        $this->artisan('offers:fetch')->assertSuccessful();
        $ids = Offer::orderBy('id')->pluck('id')->all();

        $this->artisan('offers:fetch')->assertSuccessful();

        $this->assertSame($ids, Offer::orderBy('id')->pluck('id')->all());
    }

    public function test_an_offer_a_user_shared_already_is_not_added_again(): void
    {
        $this->fakeShops();
        $user = User::factory()->create();
        $this->actingAs($user)->postJson('/offers', ['store' => 'D', 'name' => 'Bohnen', 'price' => 1.79, 'valid_until' => '2026-12-09'])->assertCreated();
        Log::spy();

        $this->artisan('offers:fetch', ['shop' => 'denner'])->assertSuccessful();

        $this->assertSame(1, Offer::where('name', 'Bohnen')->count());
        $this->assertSame($user->id, Offer::where('name', 'Bohnen')->value('user_id'));
        Log::shouldHaveReceived('info')->withArgs(fn (string $line) => str_contains($line, 'offers:fetch denner (D') && str_contains($line, 'found 6, new 5, updated 0, skipped 1'))->once();

        // Reading the same offer later gives the imported one back, it is not added for the user.
        $this->actingAs($user)->postJson('/offers', ['store' => 'D', 'name' => 'Eisbergsalat', 'valid_until' => '2026-12-09'])->assertCreated()->assertJsonPath('offer.own', false);
        $this->assertSame(1, Offer::where('name', 'Eisbergsalat')->count());
    }

    public function test_users_cannot_change_or_delete_imported_offers(): void
    {
        $this->fakeShops();
        $this->artisan('offers:fetch', ['shop' => 'lidl'])->assertSuccessful();
        $user = User::factory()->create();
        $offer = Offer::where('name', 'Avocado')->sole();

        $this->actingAs($user)->getJson('/offers')->assertOk()->assertJsonCount(3, 'offers')
            ->assertJsonPath('offers.0.own', false)->assertJsonPath('offers.0.shared', true);
        $this->actingAs($user)->patchJson("/offers/{$offer->id}", ['price' => 0.5])->assertForbidden();
        $this->actingAs($user)->deleteJson("/offers/{$offer->id}")->assertForbidden();
        $this->actingAs($user)->deleteJson('/offers', ['store' => 'L'])->assertOk()->assertJsonPath('deleted', 0);
        $this->assertSame(3, Offer::count());
    }

    public function test_a_shop_with_far_fewer_offers_than_last_time_imports_nothing_and_the_others_go_on(): void
    {
        $this->fakeShops();
        Cache::forever('offers-fetch:denner:current:count', 100);

        $this->artisan('offers:fetch')->assertFailed();

        $this->assertSame(0, Offer::where('store', 'D')->count());
        $this->assertSame(3, Offer::where('store', 'A')->count());
        $this->assertSame(100, Cache::get('offers-fetch:denner:current:count'));
        $this->assertSame(3, Cache::get('offers-fetch:aldi:current:count'));
    }

    public function test_a_shop_without_offers_imports_nothing(): void
    {
        $this->fakeShops(['www.denner.ch/nuxt-api/*' => Http::response(['items' => [], 'stats' => ['totalPages' => 1]])]);

        $this->artisan('offers:fetch', ['shop' => 'D'])->assertFailed();

        $this->assertSame(0, Offer::count());
    }

    public function test_a_blocking_shop_is_skipped_without_retry(): void
    {
        $this->fakeShops(['www.denner.ch/nuxt-api/*' => Http::response('Forbidden', 403)]);

        $this->artisan('offers:fetch')->assertFailed();

        $this->assertCount(1, Http::recorded(fn (Request $request) => str_contains($request->url(), '/nuxt-api/')));
        $this->assertSame(0, Offer::where('store', 'D')->count());
        $this->assertSame(3, Offer::where('store', 'L')->count());
    }

    public function test_a_server_error_is_retried_once(): void
    {
        $this->fakeShops(['www.denner.ch/nuxt-api/*' => Http::response('Unavailable', 503)]);

        $this->artisan('offers:fetch', ['shop' => 'denner'])->assertFailed();

        $this->assertCount(2, Http::recorded(fn (Request $request) => str_contains($request->url(), '/nuxt-api/')));
    }

    public function test_paths_disallowed_by_robots_are_never_requested(): void
    {
        $this->fakeShops(['www.denner.ch/robots.txt' => Http::response("User-agent: *\nDisallow: /nuxt-api/\n")]);

        $this->artisan('offers:fetch', ['shop' => 'denner'])->assertFailed();

        Http::assertNotSent(fn (Request $request) => str_contains($request->url(), '/nuxt-api/'));
    }

    public function test_a_shop_needing_too_many_requests_is_stopped(): void
    {
        config(['offers.max_requests' => 2]);
        $this->fakeShops();

        $this->artisan('offers:fetch', ['shop' => 'denner'])->assertFailed();

        $this->assertCount(2, Http::recorded());
        $this->assertSame(0, Offer::count());
    }

    public function test_a_dry_run_imports_nothing(): void
    {
        $this->fakeShops();

        $this->artisan('offers:fetch', ['--dry-run' => true])->expectsOutputToContain('denner: Denner Pouletbrust, CHF 1.59 (statt 2.25), −29 %')->assertSuccessful();

        $this->assertSame(0, Offer::count());
        $this->assertNull(Cache::get('offers-fetch:denner:current:count'));
    }

    public function test_the_next_week_is_asked_for(): void
    {
        $this->fakeShops();

        $this->artisan('offers:fetch', ['shop' => 'denner', '--week' => 'next', '--dry-run' => true])->assertSuccessful();

        Http::assertSent(fn (Request $request) => str_contains($request->url(), '/nuxt-api/') && $request['promoFlag'] === 'promo_next_week');
    }

    public function test_regions_of_regional_shops_are_kept(): void
    {
        config(['offers.fetchers' => [RegionalTestFetcher::class]]);
        Http::fake();

        $this->artisan('offers:fetch')->assertSuccessful();

        $this->assertSame(['Lauch' => 'migros-luzern', 'Rüebli' => null], Offer::orderBy('name')->pluck('region', 'name')->all());
        $aare = User::factory()->create(['preferences' => ['regions' => ['M' => 'migros-aare']]]);
        $this->actingAs($aare)->getJson('/offers')->assertJsonCount(1, 'offers')->assertJsonPath('offers.0.name', 'Rüebli');
    }

    public function test_the_import_is_scheduled_on_thursday_morning(): void
    {
        $event = collect(app(Schedule::class)->events())->first(fn ($event) => str_contains($event->command ?? '', 'offers:fetch'));

        $this->assertNotNull($event);
        $this->assertSame(['30 5 * * 4', 'Europe/Zurich'], [$event->expression, $event->timezone]);
    }

    public function test_the_offers_week_runs_from_thursday_to_wednesday(): void
    {
        $wednesday = Carbon::parse('2026-12-09 23:30', 'Europe/Zurich');
        $thursday = Carbon::parse('2026-12-10 00:10', 'Europe/Zurich');

        $this->assertSame('2026-12-03', OfferWeek::make('current', $wednesday)->from->toDateString());
        $this->assertSame(['2026-12-10', '2026-12-16', 50], [OfferWeek::make('current', $thursday)->from->toDateString(), OfferWeek::make('current', $thursday)->until()->toDateString(), OfferWeek::make('current', $thursday)->number()]);
        $this->assertSame('2026-12-17', OfferWeek::make('next', $thursday)->from->toDateString());
    }

    public function test_the_coop_flyer_pdf_is_read_by_the_ai(): void
    {
        $this->fakeShops();

        $this->artisan('offers:fetch', ['shop' => 'coop'])->assertSuccessful();

        // The robots.txt and the PDF of week 49; the PDF's text in one AI request, without the Megastore insert.
        $this->assertCount(1, Http::recorded(fn (Request $request) => str_ends_with($request->url(), '/AM_AKMA_W49_2026_DE_ZZ--SHORTTERM/pdf/complete.pdf')));
        $this->assertCount(2, Http::recorded(fn (Request $request) => str_contains($request->url(), 'epaper.coop.ch')));
        $ai = Http::recorded(fn (Request $request) => str_contains($request->url(), 'openai.test'));
        $this->assertCount(1, $ai);
        $text = json_encode($ai->first()[0]->data()['input'], JSON_UNESCAPED_UNICODE);
        $this->assertStringContainsString('valid 2026-12-03 to 2026-12-09', $text);
        $this->assertStringContainsString('Coop Pistazien, geröstet und gesalzen', $text);
        $this->assertStringContainsString('Iliada Olivenöl Kalamata', $text);
        $this->assertStringNotContainsString('Staubsauger', $text);

        // Coop, national, the flyer's dates unless the AI read a day within them, "30%" as the pool writes it.
        $this->assertSame(4, Offer::where('store', 'C')->whereNull('region')->whereNull('user_id')->count());
        $nuts = Offer::where('name', 'Pistazien')->sole();
        $this->assertSame(['Coop', 8.3, 11.9, '−30 %', '2026-12-03', '2026-12-09'], [$nuts->brand, $nuts->price, $nuts->regular_price, $nuts->discount, $nuts->valid_from->toDateString(), $nuts->valid_until->toDateString()]);
        $oil = Offer::where('name', 'Olivenöl')->sole();
        $this->assertSame(['2026-12-03', '2026-12-03'], [$oil->valid_from->toDateString(), $oil->valid_until->toDateString()]);
        $lemons = Offer::where('name', 'Zitronen')->sole();
        $this->assertSame(['−25 %', '2026-12-03', '2026-12-09'], [$lemons->discount, $lemons->valid_from->toDateString(), $lemons->valid_until->toDateString()]);
    }

    public function test_a_coop_flyer_not_published_yet_is_no_failure(): void
    {
        $this->fakeShops(['epaper.coop.ch/catalogs/*' => Http::response('Not found', 404)]);
        Log::spy();

        $this->artisan('offers:fetch', ['shop' => 'C'])->assertSuccessful();

        $this->assertSame(0, Offer::count());
        $this->assertCount(1, Http::recorded(fn (Request $request) => str_contains($request->url(), '/catalogs/')));
        Http::assertNotSent(fn (Request $request) => str_contains($request->url(), 'openai.test'));
        Log::shouldHaveReceived('info')->withArgs(fn (string $line) => str_contains($line, 'offers:fetch coop (C') && str_contains($line, 'not published yet'))->once();
    }

    public function test_coop_flyers_of_weeks_below_ten_are_tried_with_and_without_zero(): void
    {
        $this->travelTo(Carbon::parse('2027-01-08 08:00', 'Europe/Zurich'));
        $this->fakeShops(['epaper.coop.ch/catalogs/*' => Http::response('Not found', 404)]);

        $this->artisan('offers:fetch', ['shop' => 'coop'])->assertSuccessful();

        $this->assertSame(
            ['/catalogs/AM_AKMA_W01_2027_DE_ZZ--SHORTTERM/pdf/complete.pdf', '/catalogs/AM_AKMA_W1_2027_DE_ZZ--SHORTTERM/pdf/complete.pdf'],
            collect(Http::recorded(fn (Request $request) => str_contains($request->url(), '/catalogs/')))->map(fn (array $pair) => parse_url($pair[0]->url(), PHP_URL_PATH))->values()->all(),
        );
    }

    public function test_a_coop_flyer_of_another_week_is_refused(): void
    {
        $this->fakeShops(['epaper.coop.ch/catalogs/AM_AKMA_W50_2026_DE_ZZ--SHORTTERM/pdf/complete.pdf' => fn () => Http::response($this->coopPdf(), 200, ['Content-Type' => 'application/pdf'])]);

        $this->artisan('offers:fetch', ['shop' => 'coop', '--week' => 'next'])->expectsOutputToContain('not in the week of 2026-12-10')->assertFailed();

        Http::assertNotSent(fn (Request $request) => str_contains($request->url(), 'openai.test'));
        $this->assertSame(0, Offer::count());
    }

    public function test_coop_needing_too_many_ai_requests_or_a_too_large_pdf_is_skipped(): void
    {
        $this->fakeShops();
        config(['offers.coop.chunk' => 400, 'offers.coop.max_ai_calls' => 1]);

        $this->artisan('offers:fetch', ['shop' => 'coop'])->expectsOutputToContain('AI requests, more than 1')->assertFailed();

        config(['offers.coop.chunk' => 18000, 'offers.max_download_bytes' => 1000]);
        $this->artisan('offers:fetch', ['shop' => 'coop'])->expectsOutputToContain('larger than')->assertFailed();

        Http::assertNotSent(fn (Request $request) => str_contains($request->url(), 'openai.test'));
        $this->assertSame(0, Offer::count());
    }

    public function test_coop_offers_too_few_to_be_the_flyer_import_nothing(): void
    {
        config(['offers.coop.min_offers' => 5]);
        $this->fakeShops();

        $this->artisan('offers:fetch', ['shop' => 'coop'])->expectsOutputToContain('Only 4 offers read')->assertFailed();

        $this->assertSame(0, Offer::count());
    }

    public function test_coop_is_skipped_without_the_ai(): void
    {
        config(['services.openai.key' => null]);
        $this->fakeShops();

        $this->artisan('offers:fetch', ['shop' => 'coop'])->expectsOutputToContain('not configured')->assertFailed();

        Http::assertNotSent(fn (Request $request) => str_contains($request->url(), 'epaper.coop.ch'));
    }

    public function test_running_coop_again_replaces_its_imported_offers_of_the_flyer(): void
    {
        $renamed = $this->coopOffers();
        $renamed[0]['name'] = 'Pistazien geröstet';
        $this->fakeShops(['openai.test/*' => Http::sequence()->push($this->coopAi())->push($this->coopAi($renamed))]);
        $user = User::factory()->create();
        $this->actingAs($user)->postJson('/offers', ['store' => 'C', 'name' => 'Kaki', 'price' => 1, 'valid_from' => '2026-12-03', 'valid_until' => '2026-12-09'])->assertCreated();
        $this->artisan('offers:fetch', ['shop' => 'coop'])->assertSuccessful();

        $this->artisan('offers:fetch', ['shop' => 'coop'])->expectsOutputToContain('OK')->assertSuccessful();

        // The AI named one offer differently: no near duplicate, the user's offer stays.
        $this->assertEqualsCanonicalizing(['Pistazien geröstet', 'Babysalat', 'Zitronen', 'Olivenöl', 'Kaki'], Offer::where('store', 'C')->pluck('name')->all());
    }

    public function test_robots_rules_are_applied_like_rfc_9309(): void
    {
        $migros = Robots::parse((string) file_get_contents(base_path('tests/Fixtures/offers/robots-migros.txt')), config('offers.user_agent'));

        $this->assertTrue($migros->allows('/de/offers/home'));
        $this->assertFalse($migros->allows('/de/offers/instore/12345'));
        $this->assertFalse($migros->allows('/de/offers/coupons/'));
        // The promotion search of the offers page is disallowed too (*/promotion/).
        $this->assertFalse($migros->allows('/product-display/public/web/v3/products/promotion/search'));
        $this->assertFalse($migros->allows('/de/search?query=milch'));

        $robots = Robots::parse("User-agent: *\nDisallow: /\n\nUser-agent: NarrenEinkauf\nDisallow: /private\nAllow: /private/offers$\nCrawl-delay: 7\n", 'NarrenEinkauf/1.0 (+https://example.test)');
        $this->assertTrue($robots->allows('/de/aktionen'));
        $this->assertFalse($robots->allows('/private/x'));
        $this->assertTrue($robots->allows('/private/offers'));
        $this->assertFalse($robots->allows('/private/offers/1'));
        $this->assertSame(7.0, $robots->crawlDelay);
        $this->assertTrue(Robots::parse("User-agent: *\nDisallow:\n", 'NarrenEinkauf/1.0')->allows('/x'));
    }

    public function test_a_longer_crawl_delay_is_respected(): void
    {
        Http::fake([
            'shop.test/robots.txt' => Http::response("User-agent: *\nCrawl-delay: 8\n"),
            'shop.test/*' => Http::response('ok'),
        ]);
        $http = new ShopClient;

        $http->get('https://shop.test/a');
        $http->get('https://shop.test/b');

        Sleep::assertSlept(fn (CarbonInterval $duration) => $duration->totalMilliseconds > 7900, 2);
    }

    /**
     * @param  array<string, mixed>  $overrides
     */
    private function fakeShops(array $overrides = []): void
    {
        $fixture = fn (string $name) => (string) file_get_contents(base_path("tests/Fixtures/offers/{$name}"));
        Http::preventStrayRequests();
        // Overrides first: the first matching stub answers.
        Http::fake($overrides + [
            'www.denner.ch/robots.txt' => Http::response($fixture('robots-denner.txt')),
            'www.denner.ch/nuxt-api/promotions' => fn (Request $request) => Http::response($fixture('denner-page-'.$request['page'].'.json')),
            'www.aldi-suisse.ch/robots.txt' => Http::response($fixture('robots-aldi.txt')),
            'www.aldi-suisse.ch/de' => Http::response($fixture('aldi-home.html'), 200, ['Content-Type' => 'text/html']),
            'www.aldi-suisse.ch/de/aktionen-und-angebote/*' => Http::response($fixture('aldi-offers.html'), 200, ['Content-Type' => 'text/html']),
            'www.lidl.ch/robots.txt' => Http::response($fixture('robots-lidl.txt')),
            'www.lidl.ch/c/de-CH/werbeprospekte-als-pdf/*' => Http::response($fixture('lidl-overview.html'), 200, ['Content-Type' => 'text/html']),
            'endpoints.leaflets.schwarz/robots.txt' => Http::response('Not found', 404),
            'endpoints.leaflets.schwarz/v4/flyer*' => Http::response($fixture('lidl-flyer.json')),
            'epaper.coop.ch/robots.txt' => Http::response('Not found', 404),
            // A new answer per request: the download streams the body into a file.
            'epaper.coop.ch/catalogs/AM_AKMA_W49_2026_DE_ZZ--SHORTTERM/pdf/complete.pdf' => fn () => Http::response($this->coopPdf(), 200, ['Content-Type' => 'application/pdf']),
            'epaper.coop.ch/*' => Http::response('Not found', 404),
            'openai.test/*' => Http::response($this->coopAi()),
        ]);
    }

    private function coopPdf(): string
    {
        return (string) file_get_contents(base_path('tests/Fixtures/offers/coop-flyer.pdf'));
    }

    /**
     * The AI's answer for the Coop flyer fixture (coopOffers) or other offers.
     *
     * @param  list<array<string, mixed>>|null  $offers
     * @return array<string, mixed>
     */
    private function coopAi(?array $offers = null): array
    {
        return ['output' => [['type' => 'message', 'content' => [['type' => 'output_text', 'text' => json_encode(['offers' => $offers ?? $this->coopOffers()])]]]]];
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function coopOffers(): array
    {
        return [
            ['name' => 'Pistazien', 'brand' => 'Coop', 'price' => 8.3, 'regular_price' => 11.9, 'discount' => '30%', 'valid_from' => '2026-12-03', 'valid_until' => '2026-12-09', 'shop' => 'Coop', 'region' => null],
            ['name' => 'Babysalat', 'brand' => null, 'price' => 1.75, 'regular_price' => 2.5, 'discount' => '30%', 'valid_from' => null, 'valid_until' => null, 'shop' => 'Coop', 'region' => null],
            // Read wrongly: dates outside the flyer, a region of another shop.
            ['name' => 'Zitronen', 'brand' => 'Naturaplan Bio', 'price' => 2.2, 'regular_price' => 2.95, 'discount' => '25%', 'valid_from' => '2025-01-01', 'valid_until' => '2027-01-01', 'shop' => 'Migros', 'region' => 'migros-aare'],
            // Flowers are no groceries.
            ['name' => 'Rosen, 30 Stück', 'brand' => 'Fairtrade Max Havelaar', 'price' => 12.65, 'regular_price' => null, 'discount' => 'Superpreis', 'valid_from' => null, 'valid_until' => null, 'shop' => 'Coop', 'region' => null],
            // An offer of one day.
            ['name' => 'Olivenöl', 'brand' => 'Iliada', 'price' => 10.95, 'regular_price' => 18.5, 'discount' => '40%', 'valid_from' => '2026-12-03', 'valid_until' => '2026-12-03', 'shop' => 'Coop', 'region' => null],
        ];
    }
}

/**
 * A regional shop for the region test (no requests).
 */
class RegionalTestFetcher implements OfferFetcher
{
    public function shop(): string
    {
        return 'M';
    }

    public function name(): string
    {
        return 'regional';
    }

    public function fetch(ShopClient $http, OfferWeek $week): array
    {
        return [
            ['name' => 'Lauch', 'brand' => null, 'price' => 3.5, 'regular_price' => null, 'discount' => '−20 %', 'valid_from' => '2026-12-03', 'valid_until' => '2026-12-09', 'region' => 'migros-luzern'],
            ['name' => 'Rüebli', 'brand' => null, 'price' => 1.5, 'regular_price' => null, 'discount' => null, 'valid_from' => '2026-12-03', 'valid_until' => '2026-12-09', 'region' => 'unknown'],
        ];
    }
}
