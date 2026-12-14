import { describe, it, expect, vi } from 'vitest';
import { friendlyCheckoutError, parseStockError, ALREADY_PAID_MESSAGE, NOT_PAYABLE_MESSAGE, PRICE_CHANGED_MESSAGE, CHECKOUT_FALLBACK_MESSAGE, REOPEN_NOTE } from './checkoutAllocation';

// ZNLY-668 part 2 follow-up: the checkout reads errors AFTER the api wrapper (plainError), which moves the server's text to rawMessage.
// Built with the real wrapper, so a change to its shape breaks this test, not the screen.
vi.mock('../lib/supabase', () => ({ supabase: { from: vi.fn(), rpc: vi.fn(), auth: {} } }));
const { plainError } = await import('./api');
const uuid = '3f2b8c1e-9a4d-4e7b-8c5a-1d2e3f4a5b6c';
const wrapped = (message, extra = {}) => plainError({ code: 'P0001', message, ...extra });

describe('friendlyCheckoutError on the wrapped error (what PaymentModal really gets)', () => {
  it('a second tab collecting the same booking: "already paid", and paidElsewhere is set', () => {
    expect(friendlyCheckoutError(wrapped(`record_group_payment: booking ${uuid} has already been paid`))).toEqual({ message: ALREADY_PAID_MESSAGE, alreadyPaid: true, stale: true });
  });
  it('a service cancelled after checkout opened: the not-payable words', () => {
    expect(friendlyCheckoutError(wrapped(`record_group_payment: booking ${uuid} is not in a payable state (Cancelled)`))).toEqual({ message: `${NOT_PAYABLE_MESSAGE} ${REOPEN_NOTE}`, alreadyPaid: false, stale: true });
  });
  it('a price changed on another device: the price words, stale', () => {
    expect(friendlyCheckoutError(wrapped('OVERPAYMENT_PRICE_CHANGED: amount exceeds remaining balance'))).toEqual({ message: `${PRICE_CHANGED_MESSAGE} ${REOPEN_NOTE}`, alreadyPaid: false, stale: true });
  });
  it('keeps the wrapper\'s own plain copy for other known errors', () => {
    expect(friendlyCheckoutError(wrapped('ROOM_AT_CAPACITY: room full')).message).toBe('That room is fully booked at this time. Choose another time or room.');
  });
  it('the wrapper\'s generic copy becomes the checkout one (nothing was charged)', () => {
    expect(friendlyCheckoutError(wrapped(`record_group_payment: booking ${uuid} is locked`))).toEqual({ message: CHECKOUT_FALLBACK_MESSAGE, alreadyPaid: false, stale: false });
  });
  it('a stock refusal keeps the server\'s product words', () => {
    const e = wrapped('checkout_booking_with_products: Herbal Balm: only 1 left at Lazimpat', { hint: 'STOCK:11111111-2222-3333-4444-555555555555:1' });
    expect(parseStockError(e).message).toBe('Herbal Balm: only 1 left at Lazimpat');
  });
});
