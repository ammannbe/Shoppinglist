<?php

namespace Tests\Feature;

use App\Auth\OidcAccount;
use App\Auth\OidcAvatar;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Tests\Feature\Concerns\MocksOidcProvider;
use Tests\TestCase;

/**
 * Profile picture of linked accounts from the OIDC `picture` claim (App\Auth\OidcAvatar), shown by the settings.
 */
class OidcAvatarTest extends TestCase
{
    use MocksOidcProvider, RefreshDatabase;

    private const PICTURE = 'https://login.example.com/api/users/sub-123/profile-picture.png';

    protected function setUp(): void
    {
        parent::setUp();

        config([
            'login.oidc.enabled' => true,
            'login.oidc.label' => 'Pocket ID',
            'login.oidc.registration' => true,
            'login.oidc.required_group' => null,
            'services.oidc.base_url' => 'https://login.example.com',
        ]);
    }

    public function test_a_new_account_gets_the_picture_of_the_login(): void
    {
        $this->signIn(['picture' => self::PICTURE])->assertRedirect('/');

        $this->assertSame(self::PICTURE, User::query()->sole()->avatar_url);
        $this->getJson('/me')->assertJsonPath('avatar_url', self::PICTURE);
    }

    public function test_every_login_refreshes_the_picture_and_clears_it_when_the_claim_is_gone(): void
    {
        $user = User::factory()->linked()->create(['avatar_url' => 'https://login.example.com/old.png']);
        $this->provider()->shouldReceive('user')->andReturn(
            $this->identity(['picture' => self::PICTURE.'?v=2']),
            $this->identity(),
            $this->identity(['picture' => '']),
        );

        $this->get(route('oidc.callback'))->assertRedirect('/');
        $this->assertSame(self::PICTURE.'?v=2', $user->fresh()->avatar_url);

        Auth::logout();
        $this->get(route('oidc.callback'))->assertRedirect('/');
        $this->assertNull($user->fresh()->avatar_url);

        $user->forceFill(['avatar_url' => self::PICTURE])->save();
        Auth::logout();
        $this->get(route('oidc.callback'))->assertRedirect('/');
        $this->assertNull($user->fresh()->avatar_url);
    }

    public function test_linking_an_account_by_email_and_in_the_settings_takes_the_picture(): void
    {
        $byEmail = User::factory()->create(['email' => 'shopper@example.com']);
        $this->provider()->shouldReceive('user')->andReturn(
            $this->identity(['picture' => self::PICTURE]),
            $this->identity(['sub' => 'sub-456', 'email' => 'other@example.com', 'picture' => self::PICTURE]),
        );
        $this->get(route('oidc.callback'))->assertRedirect('/');
        $this->assertSame(self::PICTURE, $byEmail->fresh()->avatar_url);

        Auth::logout();
        $user = User::factory()->create(['email' => 'local@example.com', 'password' => null]);
        $this->actingAs($user);

        $this->postJson(route('oidc.link'))->assertOk();
        $this->get(route('oidc.redirect', ['link' => 1]));
        $this->get(route('oidc.callback'))->assertRedirect('/#/settings');

        $this->assertSame('sub-456', $user->fresh()->oidc_sub);
        $this->assertSame(self::PICTURE, $user->fresh()->avatar_url);
    }

    public function test_pictures_outside_the_issuer_are_ignored(): void
    {
        $user = User::factory()->linked()->create(['avatar_url' => self::PICTURE]);
        $pictures = [
            'https://evil.example.net/api/users/sub-123/profile-picture.png',
            'https://login.example.com.evil.net/picture.png',
            'https://login.example.com@evil.net/picture.png',
            'https://user:pass@login.example.com/picture.png',
            'https://login.example.com:8443/picture.png',
            'http://login.example.com/api/users/sub-123/profile-picture.png',
            'javascript:alert(1)',
            'data:image/png;base64,AAAA',
            '//login.example.com/picture.png',
            '/api/users/sub-123/profile-picture.png',
            'https://login.example.com/'.str_repeat('a', OidcAvatar::MAX_LENGTH),
            ['https://login.example.com/picture.png'],
            42,
        ];
        $this->provider()->shouldReceive('user')->andReturn(...array_map(fn (mixed $picture) => $this->identity(['picture' => $picture]), $pictures));

        foreach ($pictures as $picture) {
            Auth::logout();

            $this->get(route('oidc.callback'))->assertRedirect('/');
            $this->assertNull($user->fresh()->avatar_url, 'accepted: '.json_encode($picture));

            $user->forceFill(['avatar_url' => self::PICTURE])->save();
        }
    }

    public function test_the_host_of_the_issuer_decides(): void
    {
        $this->assertSame('https://LOGIN.example.com/p.png', OidcAvatar::accept('https://LOGIN.example.com/p.png'));
        $this->assertSame('https://login.example.com:443/p.png', OidcAvatar::accept('https://login.example.com:443/p.png'));

        // No issuer or one without https (the local DDEV Pocket ID): no pictures.
        config(['services.oidc.base_url' => null]);
        $this->assertNull(OidcAvatar::accept(self::PICTURE));
        config(['services.oidc.base_url' => 'http://login.example.com']);
        $this->assertNull(OidcAvatar::accept('http://login.example.com/p.png'));
    }

    public function test_confirming_at_the_provider_refreshes_the_picture(): void
    {
        $user = User::factory()->linked()->create();
        $this->provider()->shouldReceive('user')->andReturn($this->identity(['picture' => self::PICTURE]));
        $this->actingAs($user);

        $this->get(route('oidc.redirect', ['confirm' => 1]));
        $this->get(route('oidc.callback'))->assertRedirect('/?account=unlink#/settings');

        $this->assertSame(self::PICTURE, $user->fresh()->avatar_url);
    }

    public function test_unlinking_clears_the_picture(): void
    {
        $user = User::factory()->linked()->create(['avatar_url' => self::PICTURE]);

        app(OidcAccount::class)->unlink($user, 'new-secret-password');

        $this->assertNull($user->fresh()->avatar_url);
        $this->actingAs($user->fresh())->getJson('/me')->assertJsonPath('avatar_url', null);
    }

    public function test_the_app_shell_loads_the_picture_without_referrer_and_without_user_data(): void
    {
        User::factory()->linked()->create(['avatar_url' => self::PICTURE]);

        $shell = $this->get('/')->assertOk()->getContent();
        $this->assertIsString($shell);

        preg_match('/<img :src="avatarSrc"[^>]*>/', $shell, $image);
        $this->assertNotEmpty($image);
        foreach (['alt=""', 'width="48"', 'height="48"', 'loading="lazy"', 'referrerpolicy="no-referrer"', 'x-on:error='] as $attribute) {
            $this->assertStringContainsString($attribute, $image[0]);
        }
        $this->assertStringNotContainsString(self::PICTURE, $shell);
    }

    public function test_accounts_without_sso_have_no_picture_and_cannot_set_one(): void
    {
        $user = User::factory()->create(['name' => 'Anna']);

        $this->actingAs($user)->getJson('/me')->assertOk()->assertJsonPath('avatar_url', null);

        // Not fillable: the profile form drops it.
        $user->fill(['avatar_url' => self::PICTURE]);
        $this->assertNull($user->avatar_url);

        // A leftover value of an unlinked account is not handed out.
        $user->forceFill(['avatar_url' => self::PICTURE])->save();
        $this->getJson('/me')->assertJsonPath('avatar_url', null);
    }
}
