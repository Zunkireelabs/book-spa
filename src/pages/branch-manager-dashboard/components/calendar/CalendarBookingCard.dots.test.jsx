// @vitest-environment jsdom
// ZNLY-566: "WALK-IN", a tag and "outside hours" are joined by one dot each, never "· ·".
import { it, expect, vi } from 'vitest';
import React from 'react';
import { render } from '@testing-library/react';
vi.mock('./categoryColors', () => ({ useCategoryColors: () => ({ flagOn: false, colorsFor: () => ({ bar: '#2D5A27', bg: '#fff', text: '#000', border: '#ddd' }) }) }));
import CalendarBookingCard from './CalendarBookingCard';

const base = { id: 'b1', bookingId: 'b1', customerName: 'Walk-in', date: '2026-12-12', startTime: '21:00', endTime: '22:00', status: 'Confirmed', paymentStatus: 'unpaid', serviceName: 'Massage' };

// jsdom has no layout: give the card a width, or it falls back to the initials-only lane that has no service line.
Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 400 });

it('never doubles the separator', () => {
  for (const isWalkIn of [true, false]) {
    for (const extra of [{}, { isNewClient: true }, { isFirstVisit: true }]) {
      const { container, unmount } = render(<CalendarBookingCard booking={{ ...base, ...extra, isWalkIn }} style={{ height: 120 }} outsideHours="outside hours" onClick={vi.fn()} />);
      expect(container.textContent).toContain('outside hours');
      expect(container.textContent).not.toMatch(/·\s*·/);
      for (const line of container.querySelectorAll('div.font-body')) expect(line.textContent).not.toMatch(/^\s*·/);
      unmount();
    }
  }
});
