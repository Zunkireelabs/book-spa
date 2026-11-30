import { screen, fireEvent, waitFor } from '@testing-library/react';

// Test helper for panels that use CustomerPick: open the picker row, choose "New customer", type the details.
export async function pickNewCustomer(prefix, { name = '', phone = '', email = '' } = {}) {
  fireEvent.click(await screen.findByText('＋ Pick a customer'));
  fireEvent.click(await waitFor(() => { const el = document.querySelector('[data-pick-id="new"]'); if (!el) throw new Error('no New customer row'); return el; }));
  if (name) fireEvent.change(document.getElementById(`${prefix}-name`), { target: { value: name } });
  if (phone) fireEvent.change(document.getElementById(`${prefix}-phone`), { target: { value: phone } });
  if (email) fireEvent.change(document.getElementById(`${prefix}-email`), { target: { value: email } });
}
