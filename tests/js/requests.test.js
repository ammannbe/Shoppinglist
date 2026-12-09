import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { requests } from '../../resources/js/requests.js';

function component() {
    return { ...requests(), $t: (text) => text };
}

describe('requests', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.stubGlobal('navigator', { onLine: true });
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it('counts the seconds of a running request and resets them afterwards', async () => {
        const request = component();
        let finish;
        const running = request.run('suggest', 'Looking for recipes …', () => new Promise((resolve) => { finish = resolve; }));
        expect(request.busyKey).toBe('suggest');
        expect(request.label('suggest', 'Suggest recipes')).toBe('Looking for recipes …');

        await vi.advanceTimersByTimeAsync(7000);
        expect(request.busySeconds).toBe(7);

        finish();
        await running;
        expect(request.busyKey).toBeNull();
        expect(request.busySeconds).toBe(0);

        await vi.advanceTimersByTimeAsync(3000);
        expect(request.busySeconds).toBe(0);
    });

    it('does not start offline', async () => {
        vi.stubGlobal('navigator', { onLine: false });
        const request = component();
        const action = vi.fn();
        await request.run('list', 'Creating …', action);
        expect(action).not.toHaveBeenCalled();
        expect(request.error).toBe('This needs an internet connection.');
        expect(request.errorKey).toBe('list');
    });
});
