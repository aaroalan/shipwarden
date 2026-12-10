import { describe, expect, it } from 'vitest';
import { nextCondensed } from './condensed-header';

describe('nextCondensed', () => {
    it('keeps the full header until the content scrolls more than the header height', () => {
        expect(nextCondensed(false, 0, 280)).toBe(false);
        expect(nextCondensed(false, 280, 280)).toBe(false);
        expect(nextCondensed(false, 281, 280)).toBe(true);
    });

    it('keeps the compact header until the content is at the top', () => {
        expect(nextCondensed(true, 40, 60)).toBe(true);
        expect(nextCondensed(true, 1, 60)).toBe(true);
        expect(nextCondensed(true, 0, 60)).toBe(false);
    });
});
