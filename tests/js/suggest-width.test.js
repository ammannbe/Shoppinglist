import { describe, expect, it } from 'vitest';
import { SUGGEST_EDGE_GAP, suggestionInsets } from '../../resources/js/suggest-width.js';

describe('suggestion list width', () => {
    it('spans the content box of the surrounding box', () => {
        // Unit field on the right half of the edit dialog (390 px window, content box 39–351).
        expect(suggestionInsets({ left: 201, right: 351 }, { left: 39, right: 351 }, 390)).toEqual({ left: -162, right: 0 });
        // Quick add field between the shop picker and the mic of the composer card.
        expect(suggestionInsets({ left: 67, right: 261 }, { left: 21, right: 369 }, 390)).toEqual({ left: -46, right: -108 });
    });

    it('keeps the gap to the window edges', () => {
        expect(SUGGEST_EDGE_GAP).toBe(8);
        expect(suggestionInsets({ left: 100, right: 200 }, { left: 0, right: 390 }, 390)).toEqual({ left: -92, right: -182 });
    });

    it('is never narrower than the field and keeps it without a box', () => {
        expect(suggestionInsets({ left: 2, right: 388 }, { left: 20, right: 370 }, 390)).toEqual({ left: 0, right: 0 });
        expect(suggestionInsets({ left: 50, right: 150 }, null, 390)).toEqual({ left: 0, right: 0 });
    });

    it('rounds to whole pixels', () => {
        expect(suggestionInsets({ left: 60.6, right: 200.2 }, { left: 20.2, right: 300.7 }, 1280)).toEqual({ left: -40, right: -100 });
    });
});
