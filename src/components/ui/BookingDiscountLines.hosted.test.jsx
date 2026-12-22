// @vitest-environment jsdom
import React from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import { describe, it, expect, afterEach } from 'vitest';
import BookingDiscountLines from './BookingDiscountLines';

afterEach(cleanup);

// Inside Checkout the services are listed above the form: the hosted form shows only the totals, and the per-service fields come back on "Discount per service".
const rows = [
  { id: 'a', name: 'Brow', base: 500, final: 500, discount: 0, paymentStatus: 'unpaid', start: '10:00', minutes: 20 },
  { id: 'b', name: 'Chin', base: 99, final: 99, discount: 0, paymentStatus: 'unpaid', start: '10:20', minutes: 10 },
];
const props = { rows, plan: { total: 0, lines: [] }, type: 'percentage', values: {}, onChange: () => {}, onTogglePer: () => {}, onRemove: () => {}, canEdit: true, existingTotal: 0 };

describe('BookingDiscountLines hosted in Checkout', () => {
  it('shows only the new total, no second list of services', () => {
    const { container } = render(<BookingDiscountLines {...props} hosted perService={false} />);
    expect(container.querySelector('[data-discount-hosted]')).toBeTruthy();
    expect(screen.getByText('New total')).toBeTruthy();
    expect(screen.queryByText('Brow')).toBeNull();
  });
  it('per service shows the full list again, with a field on each service', () => {
    const { container } = render(<BookingDiscountLines {...props} hosted perService />);
    expect(container.querySelector('[data-discount-hosted]')).toBeNull();
    expect(screen.getByText('Brow')).toBeTruthy();
    expect(screen.getByText('Chin')).toBeTruthy();
  });
});
