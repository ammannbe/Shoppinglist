<?php

namespace App\Notifications;

use App\Models\MealPlan;
use App\Models\User;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;
use Illuminate\Support\Facades\Password;

/**
 * A recipe week plan was shared by email (like ShoppingListShared).
 */
class MealPlanShared extends Notification implements ShouldQueue
{
    use Queueable;

    public function __construct(
        private User $sharedBy,
        private MealPlan $plan,
        private bool $invited,
    ) {}

    /**
     * @return array<int, string>
     */
    public function via(object $notifiable): array
    {
        return ['mail'];
    }

    public function toMail(User $notifiable): MailMessage
    {
        $message = (new MailMessage)
            ->subject(__('Week plan shared'))
            ->line(__(':email shared the week plan ":plan" with you.', [
                'email' => $this->sharedBy->email,
                'plan' => $this->plan->name,
            ]));

        if (! $this->invited) {
            return $message->action(__('Open week plan'), url('/#/recipes'));
        }

        // Invited users choose a password, which also verifies their email address.
        $url = url(route('password.reset', [
            'token' => Password::broker()->createToken($notifiable),
            'email' => $notifiable->email,
        ], false));

        return $message
            ->line(__('An account has been created for you. Choose a password to get started.'))
            ->action(__('Choose password'), $url);
    }
}
