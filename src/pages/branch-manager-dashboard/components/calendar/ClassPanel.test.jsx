// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent, waitFor, screen, within } from '@testing-library/react';

const api = vi.hoisted(() => ({
  fetchClass: vi.fn(), bookClassSpot: vi.fn(), cancelClassSpot: vi.fn(), closeClass: vi.fn(), addToClassWaitlist: vi.fn(), bookFromClassWaitlist: vi.fn(), removeFromClassWaitlist: vi.fn(),
  cancelClass: vi.fn(), stopClassWeekly: vi.fn(), fetchClassPayments: vi.fn(), getCustomerOutstandingBalance: vi.fn(), fetchClassSessions: vi.fn(),
  fetchClassPayOptions: vi.fn(), giveBackClass: vi.fn(), fetchPackDue: vi.fn(),
}));
vi.mock('../../../../services/api', () => api);
const me = vi.hoisted(() => ({ profile: null, org: null }));
vi.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ profile: me.profile }), useOptionalAuth: () => ({ profile: me.profile }) }));
vi.mock('../../../../contexts/OrgContext', () => ({ useOrg: () => me.org }));
vi.mock('../../../../hooks/useIndustry', () => ({ useIndustry: () => ({ staffLabel: 'Instructor', locationLabel: 'Studio' }) }));
vi.mock('../../../../hooks/useUse24h', () => ({ useUse24h: () => [true], useClock: () => (t) => t }));
vi.mock('components/ui/CollectCheckout', () => ({ default: ({ primary, others, onClose }) => (
  <div role="dialog" aria-label="Checkout">{primary.bookingId} {primary.finalAmount} {primary.amountPaid} older:{others.length}<button type="button" onClick={onClose}>Close checkout</button></div>
) }));
vi.mock('../Packages/NewPackagePanel', () => ({ default: ({ forService, initialCustomer, onIssued }) => (
  <button type="button" onClick={() => onIssued({ id: 'sold', customer_id: initialCustomer?.id || 'cu-new', guest_name: 'Nina Rai', guest_info: null })}>Sell for {forService} to {initialCustomer?.full_name || initialCustomer?.id}</button>
) }));
vi.mock('components/ui/Bill/BillActions', () => ({ default: ({ bookingId }) => <span>bill of {bookingId}</span> }));
vi.mock('components/ui/CustomerPick', async (orig) => ({
  ...(await orig()),
  useCustomerList: () => [],
  default: ({ onChange }) => <button type="button" onClick={() => onChange({ kind: 'existing', customer: { id: 'cu9', gender: 'female' }, name: 'Nina Rai', phone: '', dial: '+977', email: '' })}>Pick Nina</button>,
}));

import ClassPanel from './ClassPanel';
import BookClassPanel from './BookClassPanel';
import ClassPanels from './ClassPanels';

beforeAll(() => {
  window.matchMedia = window.matchMedia || (() => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  window.HTMLElement.prototype.scrollIntoView = () => {};
});
const guest = (id, over = {}) => ({ booking_id: id, booking_number: `BK-${id}`, customer_id: `cu-${id}`, name: `Guest ${id}`, phone: '+9779841000001', email: null, is_walk_in: false, status: 'Confirmed', reason: null,
  payment_status: 'unpaid', added_after_start: false, price: 800, paid: 0, refunded: 0, due: 800, ...over });
const cls = (over = {}) => ({ id: 'c1', branch_id: 'br1', service_id: 'sv1', name: 'Mat Pilates', date: '2030-01-07', start_time: '07:00:00', end_time: '08:00:00', minutes: 60, price: 800, spots: 3, booked: 1, waiting: 0, status: 'open',
  schedule_id: null, weekday: null, therapist_name: 'Sara', room_name: 'Studio A', day_closed: false, people: [guest('a')], waitlist: [], ...over });
const pack = (id, over = {}) => ({ id, name: `Pack ${id}`, left: 4, total: 10, ends_on: '2030-03-05', ...over });
const options = (packs = [], drop_ins = true) => api.fetchClassPayOptions.mockResolvedValue({ data: { packs, drop_ins, price: 800 }, error: null });
const PAST = { date: '2026-01-05' };
const ok = (data) => ({ data, error: null });

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  me.profile = { id: 'u1', role: 'manager' };
  me.org = { classCancelHours: 12, classDropIns: true, requireCustomerPhone: true };
  api.getCustomerOutstandingBalance.mockResolvedValue(ok({ totalDue: 0, bookings: [] }));
  api.fetchPackDue.mockResolvedValue(ok(0));
  options();
});
afterEach(cleanup);

const open = async (data, props = {}) => {
  api.fetchClass.mockResolvedValue(ok(data));
  const on = { onDone: vi.fn(), onChanged: vi.fn(), notify: vi.fn(), onClose: vi.fn(), onEdit: vi.fn() };
  render(<ClassPanel cls={{ id: 'c1' }} canManage {...on} {...props} />);
  await waitFor(() => expect(screen.queryByText('Loading class…')).toBeNull());
  return on;
};
const btn = (name) => screen.getByRole('button', { name });
const noBtn = (name) => expect(screen.queryByRole('button', { name })).toBeNull();
const dialogBtn = (name) => screen.getAllByRole('button', { name }).pop(); // the confirm dialog is drawn after the panel

const canAdd = () => waitFor(() => expect(btn('Add to class').disabled).toBe(false));

describe('adding people', () => {
  it('saves the spot first, then opens the checkout for it; closing the checkout keeps the spot', async () => {
    const on = await open(cls());
    fireEvent.click(btn('Pick Nina'));
    fireEvent.click(await screen.findByLabelText('Take payment now'));
    api.bookClassSpot.mockResolvedValue(ok({ booking_id: 'n' }));
    api.fetchClass.mockResolvedValue(ok(cls({ booked: 2, people: [guest('a'), guest('n', { name: 'Nina Rai' })] })));
    fireEvent.click(btn('Add to class'));
    const pay = await screen.findByRole('dialog', { name: 'Checkout' });
    expect(pay.textContent).toMatch(/^n 800 0/);
    expect(api.bookClassSpot.mock.calls[0][0]).toMatchObject({ sessionId: 'c1', who: { customerId: 'cu9' } });
    expect(on.onChanged).toHaveBeenCalled();
    fireEvent.click(btn('Close checkout'));
    expect(screen.queryByRole('dialog', { name: 'Checkout' })).toBeNull();
    expect(screen.getByText('Nina Rai')).toBeTruthy();
    expect(api.cancelClassSpot).not.toHaveBeenCalled();
  });
  it('no payment without the tick; a retry of the same person keeps its request id', async () => {
    await open(cls());
    fireEvent.click(btn('Pick Nina'));
    api.bookClassSpot.mockResolvedValueOnce({ data: null, error: { code: '', message: 'No connection' } }).mockResolvedValue(ok({ booking_id: 'n' }));
    await canAdd();
    fireEvent.click(btn('Add to class'));
    await screen.findByText('No connection');
    await canAdd();
    fireEvent.click(btn('Add to class'));
    await waitFor(() => expect(api.bookClassSpot).toHaveBeenCalledTimes(2));
    expect(api.bookClassSpot.mock.calls[0][0].requestId).toBe(api.bookClassSpot.mock.calls[1][0].requestId);
    expect(screen.queryByRole('dialog', { name: 'Checkout' })).toBeNull();
  });
  it.each([
    ['closed', { status: 'closed' }, /class is closed/], ['cancelled', { status: 'cancelled' }, /class is cancelled/], ['its day closed', { day_closed: true }, /day is closed/], ['full', { booked: 3 }, /class is full/],
  ])('says why when it is %s', async (_, over, text) => {
    await open(cls(over));
    expect(await screen.findByText(text)).toBeTruthy();
    noBtn('Add to class');
  });
  it('drop-ins switched off: nobody without a pack, and no Pay at studio', async () => {
    me.org.classDropIns = false;
    options([], false);
    await open(cls());
    fireEvent.click(btn('Pick Nina'));
    expect(await screen.findByText(/They need a pack for this class/)).toBeTruthy();
    expect(screen.queryByRole('radio')).toBeNull();
    expect(btn('Add to class').disabled).toBe(true);
    expect(btn('Sell a pack')).toBeTruthy();
  });
});

describe('money', () => {
  it('shows who still has to pay, and Take payment only for them, also after closing', async () => {
    await open(cls({ ...PAST, status: 'closed', people: [
      guest('a', { status: 'Completed', paid: 300, due: 500 }), guest('b', { status: 'Completed', paid: 800, due: 0 }),
      guest('c', { status: 'No Show', due: 0 }), guest('d', { status: 'Cancelled', paid: 800, refunded: 800, due: 0 }), guest('e', { status: 'No Show', reason: 'Late cancellation', paid: 800, due: 0 }),
    ] }));
    expect(await screen.findByText(/1 still to pay · NPR 500/)).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^Take payment from/ })).toHaveLength(1);
    expect(screen.getByText(/NPR 800 refunded/)).toBeTruthy();
    expect(screen.getByText(/NPR 800 kept/)).toBeTruthy();
    expect(screen.getByText('Late cancellation')).toBeTruthy();
    api.getCustomerOutstandingBalance.mockResolvedValue(ok({ totalDue: 450, bookings: [{ bookingId: 'old' }] }));
    fireEvent.click(btn('Take payment from Guest a'));
    expect((await screen.findByRole('dialog', { name: 'Checkout' })).textContent).toMatch(/^a 800 300 older:1/);
  });
  it('an own login gets no payment buttons, but books, cancels and closes', async () => {
    me.profile = { id: 'u1', role: 'staff', calendar_visibility: 'own', can_view_all_bookings: false };
    await open(cls({ ...PAST, people: [guest('a', { paid: 300, due: 500 })] }), { canManage: false });
    await screen.findByText('Guest a');
    noBtn(/^Take payment/); noBtn(/^Payments/);
    expect(screen.queryByText(/still to pay/)).toBeNull();
    fireEvent.click(btn('Pick Nina'));
    await canAdd();
    expect(screen.queryByLabelText('Take payment now')).toBeNull();
    noBtn('Sell a pack');
    expect(btn('Cancel Guest a')).toBeTruthy();
    expect(btn('Close class')).toBeTruthy();
  });
  it('a login without prices sees no amounts and no payments', async () => {
    me.profile = { id: 'u1', role: 'staff', can_view_prices: false };
    await open(cls({ price: null, people: [guest('a', { price: null, paid: null, refunded: null, due: null })] }), { canManage: false });
    await screen.findByText('Guest a');
    expect(document.body.textContent).not.toMatch(/NPR/);
    noBtn(/^Take payment/); noBtn(/^Payments/);
  });
  it('the history lists every payment and refund with who took it, what is left and the bill', async () => {
    api.fetchClassPayments.mockResolvedValue(ok({ due_holder: 'Asha Rai', payments: [{ id: 'p1', at: '2026-12-26T04:00:00Z', amount: 300, mode: 'Cash', by: 'Mina' }, { id: 'p2', at: '2026-12-26T05:00:00Z', amount: 200, mode: 'Card', by: 'Ravi' }],
      refunds: [{ id: 'r1', at: '2026-12-26T06:00:00Z', amount: 100, by: 'Sita' }] }));
    await open(cls({ people: [guest('a', { paid: 500, refunded: 100, due: 400 })] }));
    fireEvent.click(await screen.findByRole('button', { name: 'Payments from Guest a' }));
    const box = await screen.findByRole('region', { name: 'Payments from Guest a' });
    await within(box).findByText(/taken by Mina/);
    expect(box.textContent).toMatch(/taken by Ravi/);
    expect(box.textContent).toMatch(/given by Sita/);
    expect(box.textContent).toMatch(/Left to payNPR 400/);
    expect(box.textContent).toMatch(/Responsible: Asha Rai/);
    expect(box.textContent).toMatch(/bill of a/);
  });
});

describe('cancelling a spot', () => {
  it('late and paid: asks, then keeps or refunds', async () => {
    await open(cls({ people: [guest('a', { paid: 800, due: 0 })] }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel Guest a' }));
    api.cancelClassSpot.mockResolvedValueOnce({ data: null, error: { code: 'CHOOSE_REFUND', message: 'x' } }).mockResolvedValue(ok({ success: true, late: true, kept: true, refunded: false, waiting: 0 }));
    fireEvent.click(dialogBtn('Cancel spot'));
    await screen.findByText(/less than 12 hours before the class, and NPR 800 was already taken/);
    fireEvent.click(dialogBtn('Keep payment'));
    await waitFor(() => expect(api.cancelClassSpot).toHaveBeenCalledTimes(2));
    expect(api.cancelClassSpot.mock.calls.map((c) => c[0].keepPayment)).toEqual([null, true]);
  });
  it('on time: says what to give back and that people are waiting', async () => {
    const on = await open(cls({ people: [guest('a', { paid: 800, due: 0 })] }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel Guest a' }));
    api.cancelClassSpot.mockResolvedValue(ok({ success: true, late: false, kept: false, refunded: true, waiting: 2 }));
    fireEvent.click(dialogBtn('Cancel spot'));
    await waitFor(() => expect(on.notify).toHaveBeenCalledWith('Guest a cancelled. Give back NPR 800. A spot is free. 2 people waiting.'));
  });
});

describe('attendance', () => {
  const started = cls({ ...PAST, booked: 3, people: [guest('a'), guest('b'), guest('w', { added_after_start: true, paid: 800, due: 0 })] });
  it('people added after the start are ticked; the closing message counts no-shows and who still owes', async () => {
    const on = await open(started);
    fireEvent.click(await screen.findByRole('checkbox', { name: /Guest a/ }));
    fireEvent.click(btn('Close class'));
    expect(await screen.findByText(/2 came\. 1 person not ticked becomes a no-show\. 1 still has to pay \(NPR 800\)\./)).toBeTruthy();
    api.closeClass.mockResolvedValue(ok({ success: true, came: 2, no_show: 1 }));
    fireEvent.click(dialogBtn('Close class'));
    await waitFor(() => expect(api.closeClass).toHaveBeenCalledWith({ sessionId: 'c1', came: ['a', 'w'] }));
    await waitFor(() => expect(on.notify).toHaveBeenCalledWith('Class closed. 1 person marked no-show. 1 still to pay.'));
  });
  it('Tick everyone; a class that has not started cannot be closed', async () => {
    await open(started);
    fireEvent.click(await screen.findByRole('button', { name: 'Tick everyone' }));
    expect(screen.getAllByRole('checkbox').every((b) => b.checked)).toBe(true);
    cleanup();
    await open(cls());
    await screen.findByText('Guest a');
    noBtn('Close class');
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
  });
});

describe('paying with a pack', () => {
  const radio = (name) => screen.findByRole('radio', { name });
  it('the pack that ends first is already picked; no payment is asked for', async () => {
    options([pack('soon'), pack('later')]);
    await open(cls());
    fireEvent.click(btn('Pick Nina'));
    expect((await radio(/Pack soon/)).getAttribute('aria-checked')).toBe('true');
    expect(screen.getAllByRole('radio').map((r) => r.textContent)).toEqual([expect.stringContaining('4 of 10 classes left'), expect.stringContaining('Pack later'), expect.stringContaining('Pay at studioNPR 800')]);
    expect(api.fetchClassPayOptions).toHaveBeenCalledWith('c1', 'cu9');
    expect(screen.queryByLabelText('Take payment now')).toBeNull();
    noBtn('Sell a pack');
    api.bookClassSpot.mockResolvedValue(ok({ booking_id: 'n' }));
    fireEvent.click(btn('Add to class'));
    await waitFor(() => expect(api.bookClassSpot).toHaveBeenCalledWith(expect.objectContaining({ packageId: 'soon' })));
  });
  it('paying another way after a failed try is a new request', async () => {
    options([pack('soon')]);
    await open(cls());
    fireEvent.click(btn('Pick Nina'));
    await radio(/Pack soon/);
    api.bookClassSpot.mockResolvedValue({ data: null, error: { code: '', message: 'No connection' } });
    fireEvent.click(btn('Add to class'));
    await screen.findByText('No connection');
    fireEvent.click(await radio(/Pay at studio/));
    fireEvent.click(btn('Add to class'));
    await waitFor(() => expect(api.bookClassSpot).toHaveBeenCalledTimes(2));
    const [a, b] = api.bookClassSpot.mock.calls.map((x) => x[0]);
    expect([a.packageId, b.packageId]).toEqual(['soon', null]);
    expect(a.requestId).not.toBe(b.requestId);
  });
  it('no pack: sell one for this class and go on with it picked', async () => {
    await open(cls());
    fireEvent.click(btn('Pick Nina'));
    fireEvent.click(await screen.findByRole('button', { name: 'Sell a pack' }));
    options([pack('older'), pack('sold')]);
    fireEvent.click(btn('Sell for sv1 to cu9'));
    expect((await radio(/Pack sold/)).getAttribute('aria-checked')).toBe('true');
    api.bookClassSpot.mockResolvedValue(ok({ booking_id: 'n' }));
    fireEvent.click(btn('Add to class'));
    await waitFor(() => expect(api.bookClassSpot).toHaveBeenCalledWith(expect.objectContaining({ packageId: 'sold', who: expect.objectContaining({ customerId: 'cu9' }) })));
  });
  it('when the packs cannot be read nobody is booked as unpaid by accident', async () => {
    options([pack('soon')]);
    api.fetchClassPayOptions.mockResolvedValueOnce({ data: null, error: { message: "Couldn't load how they can pay." } });
    await open(cls());
    fireEvent.click(btn('Pick Nina'));
    await screen.findByText("Couldn't load how they can pay.");
    expect(btn('Add to class').disabled).toBe(true);
    fireEvent.click(btn('Try again'));
    await radio(/Pack soon/);
  });
  it('a late cancel and a no-show show Class used with Give back; who came does not', async () => {
    const p = { pack: 'Ten classes', due: 0 };
    const on = await open(cls({ ...PAST, status: 'closed', people: [guest('a', { ...p, status: 'Completed', paid: 800 }), guest('b', { ...p, status: 'No Show' }), guest('c', { ...p, status: 'Cancelled', reason: 'Late cancellation' })] }));
    expect(await screen.findAllByText(/Ten classes · class used/)).toHaveLength(2);
    expect(screen.getByText('Late cancellation')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^Give the class back/ })).toHaveLength(2);
    noBtn(/^Payments/);
    api.giveBackClass.mockResolvedValue(ok({ success: true, returned: true }));
    fireEvent.click(btn('Give the class back to Guest b'));
    await waitFor(() => expect(api.giveBackClass).toHaveBeenCalledWith('b'));
    await waitFor(() => expect(on.notify).toHaveBeenCalledWith('Guest b has the class back on their pack'));
  });
  it('the owed note adds what is left on their packs', async () => {
    api.getCustomerOutstandingBalance.mockResolvedValue(ok({ totalDue: 500, bookings: [] }));
    api.fetchPackDue.mockResolvedValue(ok(3500));
    await open(cls());
    fireEvent.click(btn('Pick Nina'));
    expect(await screen.findByText('Nina still owes NPR 4,000 from before.')).toBeTruthy();
  });
});

describe('waitlist', () => {
  const w = { id: 'w1', customer_id: 'cu1', name: 'Wendy', phone: '+9779841000002', email: null };
  it('a full class takes people on the waitlist, not into the class', async () => {
    await open(cls({ booked: 3, waitlist: [w] }));
    fireEvent.click(await screen.findByRole('button', { name: 'Pick Nina' }));
    noBtn('Add Wendy to class');
    api.addToClassWaitlist.mockResolvedValue(ok({ id: 'w2' }));
    fireEvent.click(btn('Add to waitlist'));
    await waitFor(() => expect(api.addToClassWaitlist).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'c1' })));
  });
  it('a free spot: says so and books the person picked', async () => {
    await open(cls({ booked: 2, waitlist: [w] }));
    expect(await screen.findByText('A spot is free. 1 person is waiting.')).toBeTruthy();
    api.bookFromClassWaitlist.mockResolvedValue(ok({ booking_id: 'x' }));
    fireEvent.click(btn('Add Wendy to class'));
    await waitFor(() => expect(btn('Book Wendy').disabled).toBe(false));
    fireEvent.click(btn('Book Wendy'));
    await waitFor(() => expect(api.bookFromClassWaitlist).toHaveBeenCalledWith('w1', null));
  });
  it('someone waiting pays with their pack, or with one sold on the spot', async () => {
    await open(cls({ booked: 2, waitlist: [w] }));
    api.bookFromClassWaitlist.mockResolvedValue(ok({ booking_id: 'x' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Add Wendy to class' }));
    options([pack('old'), pack('sold')]);
    fireEvent.click(await screen.findByRole('button', { name: 'Sell a pack' }));
    fireEvent.click(btn('Sell for sv1 to Wendy'));
    expect((await screen.findByRole('radio', { name: /Pack sold/ })).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(btn('Book Wendy'));
    await waitFor(() => expect(api.bookFromClassWaitlist).toHaveBeenCalledWith('w1', 'sold'));
  });
});

describe('stopping a weekly class', () => {
  it('shows the dates and people before anything is written, then hands over the list to call', async () => {
    const on = await open(cls({ schedule_id: 's1', weekday: 1 }));
    fireEvent.click(await screen.findByRole('button', { name: 'Class actions' }));
    fireEvent.click(screen.getByText('Stop every Monday'));
    const callList = [{ name: 'Guest a', phone: '1', date: '2030-01-14', start_time: '07:00:00', waiting: false }];
    api.stopClassWeekly.mockResolvedValueOnce(ok({ success: false, dates: ['2030-01-14'], people: 1 })).mockResolvedValue(ok({ success: true, stopped: 4, people: callList }));
    fireEvent.click(dialogBtn('Stop'));
    await screen.findByText(/1 person booked or waiting on/);
    expect(on.onDone).not.toHaveBeenCalled();
    fireEvent.click(dialogBtn('Stop'));
    await waitFor(() => expect(on.onDone).toHaveBeenCalledWith(expect.any(String), callList));
    expect(api.stopClassWeekly.mock.calls.map((c) => c[0].confirm)).toEqual([false, true]);
  });
});

describe('Add menu, Booking', () => {
  const list = (over) => [{ id: 'c1', branch_id: 'br1', service_id: 'sv1', name: 'Mat Pilates', date: '2030-01-07', start_time: '07:00:00', end_time: '08:00:00', spots: 3, booked: 1, price: 800, status: 'open', ...over }];
  const book = async (over) => {
    const onSaved = vi.fn();
    api.fetchClassSessions.mockResolvedValue(ok(list(over)));
    render(<BookClassPanel branchId="br1" onClose={() => {}} onSaved={onSaved} onPrivateSession={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /Mat Pilates/ }));
    fireEvent.click(btn('Pick Nina'));
    if (!(over?.booked >= 3)) await waitFor(() => expect(btn('Add booking').disabled).toBe(false));
    return onSaved;
  };
  it('books, and hands the spot over for payment when ticked', async () => {
    const onSaved = await book();
    fireEvent.click(screen.getByLabelText('Take payment now'));
    api.bookClassSpot.mockResolvedValue(ok({ booking_id: 'n' }));
    fireEvent.click(btn('Add booking'));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('Nina Rai added to Mat Pilates', { sessionId: 'c1', bookingId: 'n' }));
  });
  it('Sell pack sells any pack, then closes with a message', () => {
    const setPanel = vi.fn(); const onSaved = vi.fn();
    render(<ClassPanels panel={{ type: 'sell' }} setPanel={setPanel} branchId="br1" onSaved={onSaved} />);
    fireEvent.click(btn(/^Sell for\s+to/));
    expect(onSaved).toHaveBeenCalledWith('Pack sold');
    expect(setPanel).toHaveBeenCalledWith(null);
  });
  it('a full class offers the waitlist instead', async () => {
    const onSaved = await book({ booked: 3 });
    expect(screen.queryByLabelText('Take payment now')).toBeNull();
    api.addToClassWaitlist.mockResolvedValue(ok({ id: 'w' }));
    fireEvent.click(btn('Add to waitlist'));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('Nina Rai is on the waitlist for Mat Pilates', null));
    expect(api.bookClassSpot).not.toHaveBeenCalled();
  });
});
