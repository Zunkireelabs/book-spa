// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';

afterEach(cleanup);

const fetchDob = vi.fn();
vi.mock('../../services/api', () => ({ fetchCustomerDateOfBirth: (...a) => fetchDob(...a) }));
import ExistingBirthdayChip from './ExistingBirthdayChip';

describe('ExistingBirthdayChip', () => {
  it('shows the saved birthday of the picked customer, read-only', async () => {
    fetchDob.mockResolvedValue({ data: '1990-03-12', error: null });
    const { container } = render(<ExistingBirthdayChip customerId="c1" />);
    await waitFor(() => expect(container.querySelector('[data-existing-birthday]')).toBeTruthy());
    expect(screen.queryByRole('button')).toBeNull();
    expect(fetchDob).toHaveBeenCalledWith('c1');
  });
  it('renders nothing when the customer has no birthday', async () => {
    fetchDob.mockResolvedValue({ data: null, error: null });
    const { container } = render(<ExistingBirthdayChip customerId="c2" />);
    await waitFor(() => expect(fetchDob).toHaveBeenCalledWith('c2'));
    expect(container.firstChild).toBeNull();
  });
});
