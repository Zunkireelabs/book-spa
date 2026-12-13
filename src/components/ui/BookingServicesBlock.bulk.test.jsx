// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import BookingServicesBlock from './BookingServicesBlock';
import BookingCustomerLine from './BookingCustomerLine';
import { buildBookingBlock } from '../../utils/bookingBlock';

const raw = (id, status) => ({ id, booking_number: `BK-${id}`, status, payment_status: 'unpaid', start_time: '11:30:00', end_time: '12:00:00', service: { name: `Svc ${id}`, duration_minutes: 30 }, base_amount: 100, final_amount: 100 });

window.matchMedia = window.matchMedia || (() => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));

describe('booking panel (section 10)', () => {
  it('shows the banner, runs the one black button and offers Add service', () => {
    const block = buildBookingBlock([raw('a', 'Confirmed'), raw('b', 'Pending')], 'a');
    const run = vi.fn(); const add = vi.fn();
    render(<BookingServicesBlock block={block} mode="full" bulk={{ tone: 'pending', text: '1 of 2 waiting for confirmation', label: 'Confirm all', run }} onAddService={add} dateLine="Wed 9 Dec · 11:30am" />);
    expect(screen.getByText('1 of 2 waiting for confirmation')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm all' })); expect(run).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Add service/ })); expect(add).toHaveBeenCalled();
    expect(screen.getByText('To pay now')).toBeTruthy();
  });
  it('birthday chip opens the month/day picker and Save names the date', () => {
    render(<BookingCustomerLine booking={{ customerId: 'c1', customerPhone: '' }} knownDob="" canEdit />);
    fireEvent.click(screen.getByText('Add date of birth'));
    fireEvent.click(screen.getByRole('button', { name: 'Mar' })); fireEvent.click(screen.getByRole('button', { name: '12' }));
    expect(screen.getByRole('button', { name: 'Save · 12 Mar' }).disabled).toBe(true); // year still needed
    fireEvent.change(screen.getByLabelText('Year'), { target: { value: '1994' } });
    expect(screen.getByRole('button', { name: 'Save · 12 Mar' }).disabled).toBe(false);
  });
});
