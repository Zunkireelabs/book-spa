import { describe, it, expect } from 'vitest';
import { timeAgo } from './NotificationBell';

describe('timeAgo (ZNLY-555)', () => {
  it('gives a relative time for a valid date', () => {
    expect(timeAgo(new Date(Date.now() - 5 * 60000))).toBe('5 mins ago');
    expect(timeAgo(new Date(Date.now() - 2 * 86400000).toISOString())).toBe('2 days ago');
  });
  it('prints nothing, never NaN, for a missing or invalid date', () => {
    for (const d of [undefined, null, '', 'not a date']) expect(timeAgo(d)).toBe('');
  });
});
