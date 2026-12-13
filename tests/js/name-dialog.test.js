import { describe, expect, it, vi } from 'vitest';
import { cleanName, nameDialog } from '../../resources/js/name-dialog.js';

describe('name popup', () => {
    it('cleans the name: trimmed, spaces collapsed, max. 255 characters, empty is not valid', () => {
        expect(cleanName('  Wochen   einkauf ')).toBe('Wochen einkauf');
        expect(cleanName('   ')).toBe('');
        expect(cleanName(null)).toBe('');
        expect(cleanName('x'.repeat(300))).toHaveLength(255);
    });

    it('submits the cleaned name once and closes; an empty name does nothing', () => {
        // No layer entry (layers.js): the callback runs right after closing.
        vi.stubGlobal('document', { querySelectorAll: () => [] });
        vi.stubGlobal('history', { state: null });
        const dialog = { open: true, close: vi.fn(function close() { this.open = false; }), querySelector: () => null };
        const scope = { ...nameDialog({ dialog: () => dialog }) };
        const submit = vi.fn();
        scope.naming = { title: 'Neue Liste', value: '  ', submit };
        expect(scope.nameValid()).toBe(false);
        scope.submitName();
        expect(submit).not.toHaveBeenCalled();

        scope.naming.value = ' Coop ';
        expect(scope.nameValid()).toBe(true);
        scope.submitName();
        expect(dialog.close).toHaveBeenCalled();
        expect(submit).toHaveBeenCalledWith('Coop');
        expect(scope.naming).toBeNull();
        // Duplicate names are allowed: nothing is compared.
        vi.unstubAllGlobals();
    });
});
