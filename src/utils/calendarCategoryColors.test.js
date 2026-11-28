import { describe, it, expect } from 'vitest';
import { getCardColors, nextUnusedColor, CATEGORY_PALETTE, NO_CATEGORY_FILL } from './calendarCategoryColors';
import { getBookingStatusColors, BOOKING_STATUS_COLORS } from './bookingStatusColors';

const cats = [{ name: 'Brows', color: 'pink' }, { name: 'Lashes', color: 'lavender' }, { name: 'Plain', color: null }];

describe('getCardColors', () => {
  it('switch off: identical to the status colours, whatever the category', () => {
    Object.keys(BOOKING_STATUS_COLORS).forEach((s) => {
      expect(getCardColors(s, 'Brows', cats, false)).toEqual(getBookingStatusColors(s));
    });
  });
  it('switch on: category fill, status bar', () => {
    const c = getCardColors('Confirmed', 'Brows', cats, true);
    expect(c.fill).toBe('#FBDDEE');
    expect(c.bar).toBe(BOOKING_STATUS_COLORS.Confirmed.bar);
  });
  it('category name matches case-insensitively and ignores spaces', () => {
    expect(getCardColors('Pending', '  lashes ', cats, true).fill).toBe('#E6DDFB');
  });
  it('no category, unknown category, or a category without a colour: white, never a status fill', () => {
    [null, undefined, '', 'Gone', 'Plain'].forEach((n) => expect(getCardColors('Confirmed', n, cats, true).fill).toBe(NO_CATEGORY_FILL));
    expect(getCardColors('Confirmed', 'Brows', null, true).fill).toBe(NO_CATEGORY_FILL);
  });
  it('cancelled and no-show keep their own bar and text colours', () => {
    ['Cancelled', 'No Show'].forEach((s) => {
      const c = getCardColors(s, 'Brows', cats, true);
      expect(c.bar).toBe(BOOKING_STATUS_COLORS[s].bar);
      expect(c.text).toBe(BOOKING_STATUS_COLORS[s].text);
      expect(c.fill).toBe('#FBDDEE');
    });
  });
});

describe('nextUnusedColor', () => {
  it('first colour when nothing is used, then the first unused one', () => {
    expect(nextUnusedColor([])).toBe('sky');
    expect(nextUnusedColor([{ color: 'sky' }, { color: 'lavender' }])).toBe('indigo');
  });
  it('ignores missing or unknown colours', () => {
    expect(nextUnusedColor([{ color: null }, { color: 'nope' }])).toBe('sky');
  });
  it('wraps round once all 12 are used', () => {
    const all = CATEGORY_PALETTE.map((p) => ({ color: p.key }));
    expect(nextUnusedColor(all)).toBe('sky');
    expect(nextUnusedColor([...all, { color: 'sky' }])).toBe('indigo');
  });
});
