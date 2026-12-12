// @vitest-environment jsdom
// ZNLY-703: a view-only admin is shown no customer write control.
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';

let viewOnly = true;
vi.mock('../../../contexts/AuthContext', () => ({ useViewOnly: () => viewOnly }));
vi.mock('../../../services/api', () => ({ fetchCustomerPhotos: async () => ({ data: [] }), updateCustomerProfileDetails: vi.fn() }));
import CustomerHeader from './CustomerHeader';
import CustomerNotesTab from './CustomerNotesTab';

afterEach(cleanup);
const data = { customer: { id: 'c1', fullName: 'Sita Rai', isActive: true }, stats: { segment: null } };
const mount = () => {
  render(<><CustomerHeader data={data} isAdmin showMessages /><CustomerNotesTab customer={data.customer} /></>);
  const more = screen.getByLabelText('More');
  fireEvent.click(more);
};
const WRITES = ['Edit', 'Merge', 'Block', 'Delete', 'Send a message', 'Save'];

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
