<?php

namespace Tests\Feature;

use App\Http\Controllers\CodeLookupController;
use App\Models\CodeLookup;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Request as HttpRequest;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\RateLimiter;
use Tests\TestCase;

/**
 * Open Food Facts lookup of unknown barcodes (barcode scanning phase 6): only through our server, only the GTIN,
 * cached, rate limited for the whole server. Never calls OFF: every request is faked.
 */
class CodeLookupTest extends TestCase
{
    use RefreshDatabase;

    private const MILK = '7610200000002';

    private const OFF = 'world.openfoodfacts.org/api/v2/product/*';

    protected function setUp(): void
    {
        parent::setUp();
        Http::preventStrayRequests();
        RateLimiter::clear(CodeLookupController::LIMITER);
    }

    /**
     * @param  array<string, mixed>  $product
     * @return array<string, mixed>
     */
    private static function found(array $product = []): array
    {
        return ['code' => self::MILK, 'status' => 1, 'status_verbose' => 'product found', 'product' => [
            'product_name' => 'Lait entier UHT',
            'product_name_de' => 'Vollmilch UHT',
            'product_name_fr' => 'Lait entier UHT',
            'brands' => 'Valflora,Migros',
            'quantity' => '1 l',
            'categories_tags' => ['en:dairies', 'en:milks', 'en:whole-milks'],
            ...$product,
        ]];
    }

    private function user(string $locale = 'de_CH'): User
    {
        return User::factory()->create(['locale' => $locale]);
    }

    public function test_an_unknown_code_is_asked_once_with_only_the_gtin_and_the_custom_user_agent(): void
    {
        Http::fake([self::OFF => Http::response(self::found())]);
        $user = $this->user();

        $this->actingAs($user)->getJson('/codes/lookup/'.self::MILK)->assertOk()->assertExactJson([
            'code' => '0'.self::MILK,
            'status' => 'found',
            'source' => 'Open Food Facts',
            'license' => 'ODbL',
            'url' => 'https://world.openfoodfacts.org/product/'.self::MILK,
            'suggestion' => ['name' => 'Vollmilch UHT 1 l', 'label' => 'Vollmilch UHT 1 l (Valflora)', 'product_name' => 'Vollmilch UHT', 'brand' => 'Valflora', 'quantity' => '1 l'],
        ]);

        Http::assertSentCount(1);
        Http::assertSent(function (HttpRequest $request) use ($user) {
            $query = [];
            parse_str((string) parse_url($request->url(), PHP_URL_QUERY), $query);

            return str_starts_with($request->url(), 'https://world.openfoodfacts.org/api/v2/product/'.self::MILK.'?')
                && $query === ['fields' => implode(',', CodeLookupController::FIELDS)]
                && $request->header('User-Agent') === ['Shoppinglist/1.0 (technik@narrenhaus.ch)']
                && ! $request->hasHeader('Cookie')
                && ! str_contains(json_encode($request->headers()), $user->email);
        });

        $cached = CodeLookup::where('gtin', '0'.self::MILK)->firstOrFail();
        $this->assertSame('found', $cached->status);
        $this->assertSame('Vollmilch UHT', $cached->data['product_name_de']);
        $this->assertEqualsWithDelta(now()->addDays(30)->timestamp, $cached->expires_at->timestamp, 5);
    }

    public function test_cached_answers_never_call_open_food_facts_again(): void
    {
        Http::fake([self::OFF => Http::response(self::found())]);

        $this->actingAs($this->user())->getJson('/codes/lookup/'.self::MILK)->assertJsonPath('status', 'found');
        // Another user, another form of the same GTIN (GTIN-14): from the cache.
        $this->actingAs($this->user('en'))->getJson('/codes/lookup/0'.self::MILK)
            ->assertJsonPath('status', 'found')
            ->assertJsonPath('suggestion.name', 'Lait entier UHT 1 l');

        Http::assertSentCount(1);
    }

    public function test_the_name_follows_the_language_of_the_user(): void
    {
        Http::fake([
            '*/product/7610200000002*' => Http::response(self::found()),
            // No German name: the German generic name, the quantity is not doubled, the brand is in the name already.
            '*/product/4006381333931*' => Http::response(self::found(['product_name_de' => '', 'generic_name_de' => 'Butter 250 g', 'quantity' => '250 g', 'brands' => 'Butter'])),
            // Only a French name.
            '*/product/4006381333948*' => Http::response(self::found(['product_name' => '', 'product_name_de' => null, 'generic_name_de' => null, 'product_name_fr' => 'Beurre', 'quantity' => '', 'brands' => ''])),
        ]);

        $this->actingAs($this->user())->getJson('/codes/lookup/7610200000002')->assertJsonPath('suggestion.name', 'Vollmilch UHT 1 l');
        $this->actingAs($this->user('en'))->getJson('/codes/lookup/7610200000002')->assertJsonPath('suggestion.label', 'Lait entier UHT 1 l (Valflora)');
        $this->actingAs($this->user())->getJson('/codes/lookup/4006381333931')
            ->assertJsonPath('suggestion.name', 'Butter 250 g')->assertJsonPath('suggestion.label', 'Butter 250 g');
        $this->actingAs($this->user())->getJson('/codes/lookup/4006381333948')
            ->assertJsonPath('suggestion.name', 'Beurre')->assertJsonPath('suggestion.brand', null)->assertJsonPath('suggestion.quantity', null);
    }

    public function test_unknown_products_are_cached_as_not_found_for_a_week(): void
    {
        Http::fake([
            '*/product/7610200000002*' => Http::response(['code' => self::MILK, 'status' => 0, 'status_verbose' => 'product not found'], 404),
            '*/product/4006381333931*' => Http::response(['status' => 0]),
            // A product without any name helps nobody.
            '*/product/4006381333948*' => Http::response(self::found(['product_name' => '', 'product_name_de' => '', 'product_name_fr' => '', 'generic_name_de' => ''])),
        ]);
        $user = $this->user();

        foreach (['7610200000002', '4006381333931', '4006381333948', '7610200000002'] as $code) {
            $this->actingAs($user)->getJson("/codes/lookup/{$code}")->assertOk()->assertJsonPath('status', 'not_found')->assertJsonMissingPath('suggestion');
        }

        Http::assertSentCount(3);
        $this->assertEqualsWithDelta(now()->addDays(7)->timestamp, CodeLookup::where('gtin', '0'.self::MILK)->value('expires_at')->timestamp, 5);
    }

    public function test_an_unavailable_service_is_cached_for_five_minutes_without_retries(): void
    {
        Http::fake([
            '*/product/7610200000002*' => Http::sequence()->push('busy', 503)->push(self::found()),
            '*/product/4006381333931*' => Http::response('slow down', 429),
            '*/product/4006381333948*' => fn () => throw new ConnectionException('timed out'),
        ]);
        $user = $this->user();

        foreach (['7610200000002', '4006381333931', '4006381333948'] as $code) {
            $this->actingAs($user)->getJson("/codes/lookup/{$code}")->assertOk()->assertJsonPath('status', 'unavailable');
        }
        // (The faked timeout throws before the request is recorded.)
        Http::assertSentCount(2);
        $this->assertSame(3, CodeLookup::where('status', CodeLookup::UNAVAILABLE)->count());

        // Within the 5 minutes: from the cache; afterwards asked again.
        $this->actingAs($user)->getJson('/codes/lookup/7610200000002')->assertJsonPath('status', 'unavailable');
        Http::assertSentCount(2);
        $this->travel(6)->minutes();
        RateLimiter::clear(CodeLookupController::LIMITER);
        $this->actingAs($user)->getJson('/codes/lookup/7610200000002')->assertJsonPath('status', 'found');
        Http::assertSentCount(3);
    }

    public function test_the_whole_server_asks_open_food_facts_at_most_ten_times_a_minute(): void
    {
        Http::fake([self::OFF => Http::response(['status' => 0], 404)]);
        $codes = ['7610200000002', '4006381333931', '4006381333948', '4006381333955', '4006381333962', '4006381333979',
            '4006381333986', '4006381333993', '4006381334006', '4006381334013', '4006381334020'];

        foreach ($codes as $i => $code) {
            // Several users: the limit is for the server's IP, not per user.
            $this->actingAs($this->user())->getJson("/codes/lookup/{$code}")->assertOk()
                ->assertJsonPath('status', $i < 10 ? 'not_found' : 'unavailable');
        }

        Http::assertSentCount(10);
        // The answer beyond the limit is not cached: it is asked next time.
        $this->assertFalse(CodeLookup::where('gtin', '04006381334020')->exists());
        $this->travel(61)->seconds();
        $this->actingAs($this->user())->getJson('/codes/lookup/4006381334020')->assertJsonPath('status', 'not_found');
        Http::assertSentCount(11);
    }

    public function test_only_valid_gtins_are_looked_up(): void
    {
        Http::fake();
        $user = $this->user();

        // Wrong check digit, in-store codes (weighed goods, shop labels), not a GTIN length.
        $this->actingAs($user)->getJson('/codes/lookup/7610200000003')->assertUnprocessable();
        $this->actingAs($user)->getJson('/codes/lookup/2112345012506')->assertUnprocessable();
        $this->actingAs($user)->getJson('/codes/lookup/21234569')->assertUnprocessable();
        $this->actingAs($user)->getJson('/codes/lookup/1234567890')->assertUnprocessable();
        // Other codes never reach the route.
        $this->actingAs($user)->getJson('/codes/lookup/ABC-123')->assertNotFound();
        $this->actingAs($user)->getJson('/codes/lookup/123')->assertNotFound();
        $this->actingAs($user)->getJson('/codes/lookup/'.str_repeat('1', 20))->assertNotFound();

        Http::assertNothingSent();
    }

    public function test_verified_users_only_and_throttled_per_user(): void
    {
        Http::fake([self::OFF => Http::response(self::found())]);

        $this->getJson('/codes/lookup/'.self::MILK)->assertUnauthorized();
        $this->actingAs(User::factory()->unverified()->create())->getJson('/codes/lookup/'.self::MILK)->assertForbidden();

        // The opt-in is a setting of the device; the server answers anyway, but at most 30 times a minute per user.
        $user = $this->user();
        $this->assertFalse($user->preferences['code_lookup'] ?? false);
        for ($i = 0; $i < 30; $i++) {
            $this->actingAs($user)->getJson('/codes/lookup/'.self::MILK)->assertOk();
        }
        $this->actingAs($user)->getJson('/codes/lookup/'.self::MILK)->assertTooManyRequests();
        $this->actingAs($this->user())->getJson('/codes/lookup/'.self::MILK)->assertOk();
        Http::assertSentCount(1);
    }

    public function test_expired_answers_are_pruned(): void
    {
        CodeLookup::remember('0'.self::MILK, CodeLookup::NOT_FOUND);
        CodeLookup::remember('04006381333931', CodeLookup::UNAVAILABLE);
        $this->travel(10)->minutes();

        $this->artisan('model:prune', ['--model' => [CodeLookup::class]])->assertSuccessful();

        $this->assertSame(['0'.self::MILK], CodeLookup::pluck('gtin')->all());
    }
}
