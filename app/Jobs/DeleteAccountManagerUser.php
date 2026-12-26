<?php

namespace App\Jobs;

use App\Entitlements\AccountManagerEntitlements;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;

/**
 * Webhook user.deleted of the AccountManager (docs/ENTITLEMENTS-API.md 5.2): deletes the local user
 * with this subject and their private contents, shared ones by `shared_content` (queued, so the webhook
 * answers fast).
 */
class DeleteAccountManagerUser implements ShouldQueue
{
    use Queueable;

    public int $tries = 3;

    /**
     * "transfer" | "delete" of the event (`shared_content`); null = the app's default (UserDeletion::mode()).
     * A property with a default, so jobs queued before the field existed still run.
     */
    public ?string $sharedContent = null;

    public function __construct(public string $sub, ?string $sharedContent = null)
    {
        $this->sharedContent = $sharedContent;
    }

    public function handle(AccountManagerEntitlements $entitlements): void
    {
        $entitlements->handleDeleted($this->sub, $this->sharedContent);
    }
}
