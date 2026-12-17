// @vitest-environment jsdom
// ZNLY-791: a combo step card carries no shared-card markers (no connector lines between a combo's cards); a shared-staff card still does.
import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
vi.mock('./categoryColors', () => ({ useCategoryColors: () => ({ flagOn: false, colorsFor: () => ({ bar: '#2D5A27', bg: '#fff', text: '#000', border: '#ddd' }) }) }));
import CalendarBookingCard from './CalendarBookingCard';

const base = { id: 'b1', bookingId: 'b1', customerName: 'Walk-in', date: '2026-12-12', startTime: '09:00', endTime: '09:30', status: 'Confirmed', paymentStatus: 'unpaid', serviceName: 'Massage' };
const html = (b) => render(<CalendarBookingCard booking={b} style={{}} onClick={vi.fn()} />).container.firstChild;

describe('combo step card markers (ZNLY-791)', () => {
  it('a combo step has no data-shared / data-booking-id / data-bar', () => {
    const el = html({ ...base, isCombo: true, comboItemId: 'i0' });
    expect(el.getAttribute('data-shared')).toBe(null);
    expect(el.getAttribute('data-booking-id')).toBe(null);
    expect(el.getAttribute('data-bar')).toBe(null);
  });
  it('a shared-staff card still has them', () => {
    const el = html({ ...base, isShared: true });
    expect(el.getAttribute('data-shared')).toBe('true');
    expect(el.getAttribute('data-booking-id')).toBe('b1');
  });
});
