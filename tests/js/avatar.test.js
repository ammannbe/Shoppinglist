import { describe, expect, it } from 'vitest';
import { avatarSrc, initials, userAvatar } from '../../resources/js/avatar.js';

const URL = 'https://login.example.com/api/users/sub-123/profile-picture.png';

describe('initials', () => {
    it('takes the first letters of the first and the last word', () => {
        expect(initials('Anna Maria Muster', 'anna@example.com')).toBe('AM');
        expect(initials('élise', null)).toBe('É');
        expect(initials('  Bob  ', null)).toBe('B');
    });

    it('falls back to the address, then to a question mark', () => {
        expect(initials(null, 'zoe@example.com')).toBe('Z');
        expect(initials('   ', '')).toBe('?');
        expect(initials(undefined, undefined)).toBe('?');
    });
});

describe('avatarSrc', () => {
    it('renders the URL when online', () => {
        expect(avatarSrc(URL)).toBe(URL);
        expect(avatarSrc(URL, { online: true, failed: null })).toBe(URL);
    });

    it('shows the initials without a URL, offline, after a failed load and for anything but https', () => {
        expect(avatarSrc(null)).toBeNull();
        expect(avatarSrc('')).toBeNull();
        expect(avatarSrc(URL, { online: false })).toBeNull();
        expect(avatarSrc(URL, { failed: URL })).toBeNull();
        expect(avatarSrc('javascript:alert(1)')).toBeNull();
        expect(avatarSrc('http://login.example.com/p.png')).toBeNull();
    });

    it('tries a new URL after another one failed', () => {
        expect(avatarSrc(`${URL}?v=2`, { failed: URL })).toBe(`${URL}?v=2`);
    });
});

describe('userAvatar', () => {
    const component = (user, online = true) => Object.assign(userAvatar(), { $store: { sync: { user, online } } });

    it('renders the picture of the signed-in user and the initials on error', () => {
        const avatar = component({ name: 'Pocket Shopper', email: 'shopper@example.com', avatar_url: URL });

        expect(avatar.avatarSrc).toBe(URL);
        expect(avatar.avatarInitials).toBe('PS');

        avatar.avatarFailed(URL);
        expect(avatar.avatarSrc).toBeNull();
    });

    it('shows the initials offline and without a picture', () => {
        expect(component({ name: 'Pocket Shopper', avatar_url: URL }, false).avatarSrc).toBeNull();
        expect(component({ name: 'Pocket Shopper', avatar_url: null }).avatarSrc).toBeNull();
        expect(component(null).avatarInitials).toBe('?');
    });
});
