<?php

namespace App\Models;

use App\Casts\EncryptedArrayOrNull;
use App\Models\Concerns\ReportsToAccountManager;
use Database\Factories\UserFactory;
use Illuminate\Contracts\Auth\MustVerifyEmail;
use Illuminate\Contracts\Translation\HasLocalePreference;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Attributes\Hidden;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Notifications\Notifiable;
use Laravel\Passkeys\Contracts\PasskeyUser;
use Laravel\Passkeys\PasskeyAuthenticatable;
use LogicException;
use NotificationChannels\WebPush\HasPushSubscriptions;

#[Fillable(['name', 'email', 'password', 'locale'])]
#[Hidden(['password', 'remember_token', 'recipes_connection'])]
class User extends Authenticatable implements HasLocalePreference, MustVerifyEmail, PasskeyUser
{
    /** @use HasFactory<UserFactory> */
    use HasFactory, HasPushSubscriptions, Notifiable, PasskeyAuthenticatable, ReportsToAccountManager;

    /**
     * Announcements by email: maintenance notices only until the user chooses (AnnouncementDispatcher).
     *
     * @var array<string, mixed>
     */
    protected $attributes = [
        'announcement_emails' => 'maintenance',
    ];

    protected static function booted(): void
    {
        // A linked account logs in through the OIDC provider only; link and unlink through App\Auth\OidcAccount.
        static::saving(function (User $user): void {
            if ($user->isLinkedToOidc() && $user->password !== null && $user->isDirty(['password', 'oidc_sub'])) {
                throw new LogicException('An account linked to the OIDC login cannot have a password.');
            }
        });

        // A stored entitlements snapshot belongs to the subject it was synced for (versions count per subject).
        static::updated(function (User $user): void {
            if ($user->wasChanged('oidc_sub')) {
                $user->entitlement()->delete();
                $user->unsetRelation('entitlement');
            }
        });
    }

    /**
     * Get the attributes that should be cast.
     *
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'email_verified_at' => 'datetime',
            'oidc_nudge_dismissed_at' => 'datetime',
            'last_login_at' => 'datetime',
            'password' => 'hashed',
            'preferences' => 'array',
            'recipes_connection' => EncryptedArrayOrNull::class,
        ];
    }

    /**
     * Mails (verification, password reset, invitations) use the user's language.
     */
    public function preferredLocale(): ?string
    {
        return $this->locale;
    }

    /**
     * Logs in through the OpenID Connect provider only (see App\Auth\OidcAccount).
     */
    public function isLinkedToOidc(): bool
    {
        return $this->oidc_sub !== null;
    }

    /**
     * Accounts without password (linked to the OIDC login) return an empty string: Laravel's SessionGuard
     * refuses remember-me cookies of users whose password is not a string, so they were signed out
     * whenever the session expired. Their cookies carry the hash of an empty password already, and
     * Hash::check() never accepts an empty hash, so this does not allow a login without password.
     */
    public function getAuthPassword(): string
    {
        return $this->password ?? '';
    }

    /**
     * Last entitlements snapshot of the AccountManager (linked users only, App\Entitlements\Entitlements).
     *
     * @return HasOne<UserEntitlement, $this>
     */
    public function entitlement(): HasOne
    {
        return $this->hasOne(UserEntitlement::class);
    }

    public function memberships(): HasMany
    {
        return $this->hasMany(Membership::class);
    }

    public function households(): BelongsToMany
    {
        return $this->belongsToMany(Household::class)->withPivot('role', 'joined_at');
    }

    /**
     * Open household invitations for the user's verified address (accepted or declined on the households page).
     * None with HOUSEHOLDS_DRIVER=account-manager, households are managed there.
     */
    public function householdInvitations(): Builder
    {
        return HouseholdInvitation::pending()
            ->where('email', mb_strtolower($this->email))
            ->unless($this->hasVerifiedEmail() && Household::managedLocally(), fn (Builder $query) => $query->whereRaw('1 = 0'))
            ->whereNotIn('household_id', $this->households()->select('households.id'));
    }

    /**
     * IDs of all non-deleted lists the user can access: shared by email (or own), or shared
     * with a household the user is a member of. Resolved at runtime, so it does not depend on
     * the sync rows of household members.
     */
    public function accessibleListIds(): Builder
    {
        return ShoppingList::query()
            ->select('shopping_lists.id')
            ->where(function (Builder $query) {
                $query->whereExists(fn ($sub) => $sub->from('shopping_list_user')
                    ->whereColumn('shopping_list_user.shopping_list_id', 'shopping_lists.id')
                    ->where('shopping_list_user.user_id', $this->id)
                    ->where('shopping_list_user.direct', true)
                    ->whereNull('shopping_list_user.deleted_at'))
                    ->orWhereExists(fn ($sub) => $sub->from('shopping_list_household')
                        ->join('household_user', 'household_user.household_id', '=', 'shopping_list_household.household_id')
                        ->whereColumn('shopping_list_household.shopping_list_id', 'shopping_lists.id')
                        ->where('household_user.user_id', $this->id));
            });
    }

    public function mealPlanMemberships(): HasMany
    {
        return $this->hasMany(MealPlanMembership::class);
    }

    /**
     * IDs of all non-deleted recipe week plans the user can access, like accessibleListIds(): shared by
     * email (or own), or shared with a household of the user.
     */
    public function accessibleMealPlanIds(): Builder
    {
        return MealPlan::query()
            ->select('meal_plans.id')
            ->where(function (Builder $query) {
                $query->whereExists(fn ($sub) => $sub->from('meal_plan_user')
                    ->whereColumn('meal_plan_user.meal_plan_id', 'meal_plans.id')
                    ->where('meal_plan_user.user_id', $this->id)
                    ->where('meal_plan_user.direct', true)
                    ->whereNull('meal_plan_user.deleted_at'))
                    ->orWhereExists(fn ($sub) => $sub->from('meal_plan_household')
                        ->join('household_user', 'household_user.household_id', '=', 'meal_plan_household.household_id')
                        ->whereColumn('meal_plan_household.meal_plan_id', 'meal_plans.id')
                        ->where('household_user.user_id', $this->id));
            });
    }
}
