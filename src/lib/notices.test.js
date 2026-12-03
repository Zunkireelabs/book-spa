import { describe, it, expect } from 'vitest';
import { pickNotice, validateNotice, nepalToIso, isoToNepal, fmtNepal, span, inOrAgo, statusOf, isValidLink } from './notices';

const NOW = Date.parse('2026-12-01T12:15:00Z'); // 1 Dec 6:00 pm Nepal
const n = (o) => ({ id: 'x', tone: 'info', starts_at: '2026-12-01T00:00:00Z', ends_at: '2026-12-02T00:00:00Z', created_at: '2026-11-30T00:00:00Z', ...o });

describe('pickNotice', () => {
  it('returns null for nothing', () => {
    expect(pickNotice([], [], NOW)).toBeNull();
    expect(pickNotice(null, null, NOW)).toBeNull();
  });
  it('orders by tone: warning, then info, then celebration', () => {
    const list = [n({ id: 'c', tone: 'celebration' }), n({ id: 'i', tone: 'info' }), n({ id: 'w', tone: 'warning' })];
    expect(pickNotice(list, [], NOW).id).toBe('w');
    expect(pickNotice(list.slice(0, 2), [], NOW).id).toBe('i');
  });
  it('same tone: newest first', () => {
    const list = [n({ id: 'old', created_at: '2026-11-01T00:00:00Z' }), n({ id: 'new', created_at: '2026-11-29T00:00:00Z' })];
    expect(pickNotice(list, [], NOW).id).toBe('new');
  });
  it('skips dismissed ones (array or Set) and shows the next', () => {
    const list = [n({ id: 'w', tone: 'warning' }), n({ id: 'i' })];
    expect(pickNotice(list, ['w'], NOW).id).toBe('i');
    expect(pickNotice(list, new Set(['w', 'i']), NOW)).toBeNull();
  });
  it('only inside the time window: start inclusive, end exclusive', () => {
    expect(pickNotice([n({ starts_at: '2026-12-01T12:16:00Z' })], [], NOW)).toBeNull();
    expect(pickNotice([n({ ends_at: '2026-12-01T12:15:00Z' })], [], NOW)).toBeNull();
    expect(pickNotice([n({ starts_at: '2026-12-01T12:15:00Z' })], [], NOW)).not.toBeNull();
  });
});

describe('Nepal time', () => {
  it('converts typed Nepal time to UTC and back', () => {
    expect(nepalToIso('2026-12-01T20:00')).toBe('2026-12-01T14:15:00.000Z');
    expect(isoToNepal('2026-12-01T14:15:00.000Z')).toBe('2026-12-01T20:00');
    expect(nepalToIso('')).toBeNull();
  });
  it('shows 1 Dec 8:00 pm, 12 hours right', () => {
    expect(fmtNepal('2026-12-01T14:15:00Z')).toBe('1 Dec 8:00 pm');
    expect(fmtNepal('2026-12-23T18:15:00Z')).toBe('24 Dec 12:00 am');
    expect(fmtNepal('2026-12-24T00:15:00Z')).toBe('24 Dec 6:00 am');
  });
  it('words the distance one way only', () => {
    expect(span(NOW, NOW + 2 * 3600e3)).toBe('2 h');
    expect(span(NOW, NOW + 330 * 60e3)).toBe('5 h 30 min');
    expect(span(NOW, NOW + (39 * 60) * 60e3)).toBe('1 day 15 h');
    expect(inOrAgo(NOW + 2 * 3600e3, NOW)).toBe('in 2 h');
    expect(inOrAgo(NOW - 9 * 86400e3, NOW)).toBe('9 days ago');
  });
  it('status', () => {
    expect(statusOf(n({}), NOW)).toBe('live');
    expect(statusOf(n({ starts_at: '2026-12-02T00:00:00Z', ends_at: '2026-12-03T00:00:00Z' }), NOW)).toBe('scheduled');
    expect(statusOf(n({ ends_at: '2026-12-01T00:00:00Z', starts_at: '2026-11-30T00:00:00Z' }), NOW)).toBe('ended');
  });
});

describe('validateNotice', () => {
  const ok = { message: 'Maintenance tonight', tone: 'warning', starts: '2026-12-01T20:00', ends: '2026-12-01T23:30', who: 'all', org_ids: [] };
  it('accepts a good notice', () => expect(validateNotice(ok)).toEqual({}));
  it('end must be after start', () => expect(validateNotice({ ...ok, ends: '2026-12-01T19:00' }).ends).toMatch(/after the start/));
  it('message length 1..90', () => {
    expect(validateNotice({ ...ok, message: '  ' }).message).toBeTruthy();
    expect(validateNotice({ ...ok, message: 'a'.repeat(91) }).message).toBeTruthy();
    expect(validateNotice({ ...ok, message: 'a'.repeat(90) }).message).toBeUndefined();
  });
  it('link: https or /path only; a button label is then required', () => {
    expect(isValidLink('https://zennly.io/x')).toBe(true);
    expect(isValidLink('/reports')).toBe(true);
    expect(isValidLink('/')).toBe(true);
    ['//evil.com', 'http://x.com', 'javascript:alert(1)', 'https://a b'].forEach((u) => expect(isValidLink(u)).toBe(false));
    expect(validateNotice({ ...ok, link_url: '//evil.com', link_label: 'Go' }).link_url).toBeTruthy();
    expect(validateNotice({ ...ok, link_url: '/reports' }).link_label).toBeTruthy();
    expect(validateNotice({ ...ok, link_url: '/reports', link_label: 'Open' })).toEqual({});
  });
  it('chosen tenants need at least one', () => {
    expect(validateNotice({ ...ok, who: 'chosen', org_ids: [] }).org_ids).toBeTruthy();
    expect(validateNotice({ ...ok, who: 'chosen', org_ids: ['a'] })).toEqual({});
  });
});
