import { describe, expect, it } from 'vitest';
import { serverReachable, UPDATE_SNOOZE, updateNoticeVisible } from '../../resources/js/update-notice.js';

const now = 1_800_000_000_000;

describe('serverReachable', () => {
    it('needs the connection and a sync that does not fail', () => {
        expect(serverReachable(true, 'synced')).toBe(true);
        expect(serverReachable(true, 'starting')).toBe(true);
        expect(serverReachable(true, 'local')).toBe(true);
        expect(serverReachable(false, 'synced')).toBe(false);
        expect(serverReachable(true, 'offline')).toBe(false);
        expect(serverReachable(true, 'error')).toBe(false);
    });
});

describe('updateNoticeVisible', () => {
    it('shows a waiting version while the server is reachable', () => {
        expect(updateNoticeVisible({ ready: true, online: true, status: 'synced', now })).toBe(true);
        expect(updateNoticeVisible({ ready: false, online: true, status: 'synced', now })).toBe(false);
    });

    it('never shows offline or with the server unreachable', () => {
        expect(updateNoticeVisible({ ready: true, online: false, status: 'offline', now })).toBe(false);
        expect(updateNoticeVisible({ ready: true, online: true, status: 'offline', now })).toBe(false);
        expect(updateNoticeVisible({ ready: true, online: true, status: 'error', now })).toBe(false);
    });

    it('«Später» hides it for about 12 hours', () => {
        expect(updateNoticeVisible({ ready: true, online: true, status: 'synced', dismissedAt: now, now: now + 1000 })).toBe(false);
        expect(updateNoticeVisible({ ready: true, online: true, status: 'synced', dismissedAt: now, now: now + UPDATE_SNOOZE - 1 })).toBe(false);
        expect(updateNoticeVisible({ ready: true, online: true, status: 'synced', dismissedAt: now, now: now + UPDATE_SNOOZE })).toBe(true);
        expect(UPDATE_SNOOZE).toBe(12 * 60 * 60 * 1000);
    });
});
