// Profile picture of the signed-in user ("Manage account" in the settings, partials/account.blade.php).
// `/me` `avatar_url` is the OIDC `picture` claim (App\Auth\OidcAvatar: https on the issuer only) and is kept with
// the rest of the user on the device (shoppinglist.user). The image itself is not cached (the service worker
// has no route for it): offline, without a URL or when it fails to load, the initials are shown.
// Same file as in Chorelist.

/**
 * Up to two initials of the name (first and last word), otherwise of the address; "?" without either.
 *
 * @param {string|null|undefined} name
 * @param {string|null|undefined} email
 */
export function initials(name, email) {
    const words = String(name ?? '').trim().split(/\s+/u).filter((word) => /\p{L}|\p{N}/u.test(word));
    const letter = (word) => [...word].find((char) => /\p{L}|\p{N}/u.test(char)) ?? '';

    if (words.length) {
        const first = letter(words[0]);
        const last = words.length > 1 ? letter(words[words.length - 1]) : '';
        return (first + last).toLocaleUpperCase();
    }

    return letter(String(email ?? '').trim()).toLocaleUpperCase() || '?';
}

/**
 * The URL to load, or null for the initials: offline, no URL, or this URL failed to load before.
 *
 * @param {string|null|undefined} url
 * @param {{ online?: boolean, failed?: string|null }} state
 */
export function avatarSrc(url, { online = true, failed = null } = {}) {
    if (!url || typeof url !== 'string' || !online || url === failed) return null;

    return url.startsWith('https://') ? url : null;
}

/**
 * Alpine component of the avatar: `x-data="userAvatar"` inside the app (uses `$store.sync`).
 */
export function userAvatar() {
    return {
        // URL whose image failed to load (the `error` event): initials until /me brings another one.
        avatarFailedUrl: null,

        get avatarSrc() {
            const sync = this.$store.sync;
            return avatarSrc(sync.user?.avatar_url, { online: sync.online, failed: this.avatarFailedUrl });
        },

        get avatarInitials() {
            return initials(this.$store.sync.user?.name, this.$store.sync.user?.email);
        },

        avatarFailed(url) {
            this.avatarFailedUrl = url;
        },
    };
}
