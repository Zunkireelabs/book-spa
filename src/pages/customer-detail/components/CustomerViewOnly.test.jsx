// @vitest-environment jsdom
// ZNLY-703: a view-only admin is shown no customer write control.
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';

let viewOnly = true;
vi.mock('../../../contexts/AuthContext', () => ({ useViewOnly: () => viewOnly, useCanAddCustomerPhoto: () => !viewOnly, useAuth: () => ({ profile: { role: 'manager' } }) }));
vi.mock('../../../services/api', () => ({
  fetchCustomerPhotos: async () => ({ data: [] }), countCustomerPhotos: async () => ({ data: 0 }), uploadCustomerPhoto: vi.fn(), updateCustomerProfileDetails: vi.fn(),
  fetchDuplicateCandidates: async () => ({ data: [{ customer_id_a: 'a', customer_id_b: 'b', name_a: 'Sita Rai', name_b: 'Sita R' }] }),
  mergeCustomers: vi.fn(), dismissDuplicateCandidate: vi.fn(),
}));
import CustomerHeader from './CustomerHeader';
import CustomerNotesTab from './CustomerNotesTab';
import DuplicateCustomersPanel from '../../branch-manager-dashboard/components/CRM/DuplicateCustomersPanel';

afterEach(cleanup);
const data = { customer: { id: 'c1', fullName: 'Sita Rai', isActive: true }, stats: { segment: null } };
const mount = () => {
  render(<><CustomerHeader data={data} isAdmin showMessages /><CustomerNotesTab customer={data.customer} /></>);
  const more = screen.getByLabelText('More');
  fireEvent.click(more);
};
const WRITES = ['Edit', 'Merge', 'Block', 'Delete', 'Send a message', 'Save note'];

describe('customer profile write controls', () => {
  it('a viewer sees none', () => {
    viewOnly = true;
    mount();
    for (const name of WRITES) expect(screen.queryByText(name)).toBeNull();
    expect(screen.getByText('View sent messages')).toBeTruthy();
    expect(screen.getByRole('textbox').readOnly).toBe(true);
  });
  it('an admin keeps them', () => {
    viewOnly = false;
    mount();
    for (const name of WRITES) expect(screen.queryAllByText(name).length).toBeGreaterThan(0);
  });
});

describe('potential duplicates actions', () => {
  it('a viewer sees the pair but no Merge / Not a duplicate', async () => {
    viewOnly = true;
    render(<DuplicateCustomersPanel orgId="o1" />);
    await screen.findByText('Sita R');
    expect(screen.queryByText(/^Merge into/)).toBeNull();
    expect(screen.queryByText('Not a duplicate')).toBeNull();
    expect(screen.queryByText(/keep this one|irreversible/i) || screen.queryAllByRole('button').find((b) => b.textContent.includes('Sita R'))).toBeFalsy();
  });
  it('an admin keeps them', async () => {
    viewOnly = false;
    render(<DuplicateCustomersPanel orgId="o1" />);
    await screen.findByText('Merge into Record A');
    expect(screen.getByText('Not a duplicate')).toBeTruthy();
  });
});
