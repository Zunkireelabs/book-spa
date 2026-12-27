// @vitest-environment jsdom
import React from 'react';
import { render } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import BookingServicesBlock from './BookingServicesBlock';
import { buildBookingBlock } from '../../utils/bookingBlock';

const block = buildBookingBlock([{ id: 'a', booking_number: '1', status: 'Confirmed', base_amount: 5000, discount_amount: 0, final_amount: 5000 }], 'a');
const was = (lineEdits) => render(<BookingServicesBlock block={block} mode="full" lineEdits={lineEdits} />).container.querySelector('[data-was-price]')?.textContent;

describe('edited price on the service row', () => {
  it('crosses out the old price after a raise', () => {
    expect(was([{ booking_id: 'a', new_base: 5000, booked_price: 500 }])).toMatch(/500/);
  });
  it('shows nothing when the row was repriced since the edit', () => {
    expect(was([{ booking_id: 'a', new_base: 700, booked_price: 500 }])).toBeUndefined();
  });
});
