import { describe, it, expect } from 'vitest';
import { routePage } from './routePage';

describe('routePage', () => {
  it('gives a signed-out visitor only public pages', () => {
    for (const path of ['/', '/spa/dashboard', '/spa/bookings/1', '/spa/staff/new', '/spa/customers/1']) expect(routePage(path, false)).toBeNull();
    expect(routePage('/login', false)).toBe('orgFinder');
    expect(routePage('/spa/login', false)).toBe('login');
    expect(routePage('/spa', false)).toBe('book');
    expect(routePage('/spa/book', false)).toBe('book');
    expect(routePage('/spa/bill/abc', false)).toBe('bill');
  });
  it('maps a signed-in URL to its page', () => {
    expect(routePage('/', true)).toBe('dashboard');
    expect(routePage('/spa/dashboard', true)).toBe('dashboard');
    expect(routePage('/spa/bookings/1', true)).toBe('booking');
    expect(routePage('/spa/customers/1', true)).toBe('customer');
    expect(routePage('/spa/customers/1/messages', true)).toBeNull();
  });
  it('fetches nothing for old and platform addresses', () => {
    for (const path of ['/branch-staff-dashboard', '/branch-manager-dashboard', '/booking-details/1', '/platform/login']) expect(routePage(path, true)).toBeNull();
  });
});
