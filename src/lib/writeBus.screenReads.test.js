// ZNLY-495: a read RPC finishing (get_*_screen, list_*, customer_directory_*, service_eligibility_for_branch) must NOT drop the screen shared reads; a real write must.
import { describe, it, expect, vi } from 'vitest';
import { isReadRpc, onDataWrite, emitWrite } from './writeBus';

const rpc = (n) => `http://x/rest/v1/rpc/${n}`;
describe('onDataWrite', () => {
  it('ignores read RPCs, fires for real writes', () => {
    const fn = vi.fn();
    const off = onDataWrite(fn);
    ['get_bookings_screen', 'get_calendar_screen', 'get_dashboard_screen', 'get_dashboard', 'customer_directory_screen', 'service_eligibility_for_branch', 'list_membership_status_for_org', 'therapist_shifts_for_range', 'has_pin']
      .forEach((n) => emitWrite(rpc(n), 'POST'));
    emitWrite('http://x/rest/v1/bookings?select=id&limit=1', 'HEAD'); // a count read
    expect(fn).not.toHaveBeenCalled();
    emitWrite('http://x/rest/v1/bookings?id=eq.1', 'PATCH');
    emitWrite(rpc('record_payment'), 'POST');
    emitWrite('http://x/rest/v1/payments', 'POST');
    expect(fn).toHaveBeenCalledTimes(3);
    off?.();
  });
  it('a Storage signed-link request (a POST that changes no data) is not a write (ZNLY-637)', () => {
    const fn = vi.fn(); const off = onDataWrite(fn);
    emitWrite('http://x/storage/v1/object/sign/payment-qr', 'POST');
    expect(fn).not.toHaveBeenCalled();
    emitWrite('http://x/storage/v1/object/payment-qr/a.png', 'POST'); // an upload is a real write
    expect(fn).toHaveBeenCalledTimes(1);
    off?.();
  });
  it('isReadRpc is false for a table URL', () => { expect(isReadRpc('http://x/rest/v1/bookings')).toBe(false); expect(isReadRpc(rpc('confirm_booking'))).toBe(false); });
});
