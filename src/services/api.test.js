import { describe, it, expect, vi, beforeEach } from 'vitest';
import { dedupeTransfersByKey } from './transferDedup';
import { renderTemplatePreview, submitGroupBooking, getDayMoneyForDate } from './api';
import { supabase } from '../lib/supabase';

// Regression coverage for the getCalendarBookings dedup fix: a therapist transferred
// out and back twice in the same viewed range must collapse to one calendar column,
// keeping the chronologically LATEST transfer (rows arrive pre-sorted ascending by
// effective_date/start_time from the live Supabase query's .order() calls).
describe('getCalendarBookings transfer dedup shape', () => {
  it('collapses two transferred-out rows for the same therapist to the latest one', () => {
    const rows = [
      {
        therapist: { id: 't1', name: 'Srijana Baram' },
        effective_date: '2026-09-09',
        start_time: '04:45:00',
        revert_at: '2026-09-09T07:00:00+05:45',
      },
      {
        therapist: { id: 't1', name: 'Srijana Baram' },
        effective_date: '2026-09-09',
        start_time: '16:45:00',
        revert_at: '2026-09-09T18:50:00+05:45',
      },
    ];
    const result = dedupeTransfersByKey(rows, t => t.therapist?.id);
    expect(result).toHaveLength(1);
    expect(result[0].start_time).toBe('16:45:00');
  });

  it('collapses two transferred-in rows for the same therapist_id to the latest one', () => {
    const rows = [
      { therapist_id: 't2', effective_date: '2026-09-09', start_time: '09:00:00', revert_at: '2026-09-09T10:00:00+05:45' },
      { therapist_id: 't2', effective_date: '2026-09-09', start_time: '15:00:00', revert_at: '2026-09-09T16:00:00+05:45' },
    ];
    const result = dedupeTransfersByKey(rows, t => t.therapist_id);
    expect(result).toHaveLength(1);
    expect(result[0].start_time).toBe('15:00:00');
  });

  it('keeps separate columns for different therapists', () => {
    const rows = [
      { therapist: { id: 't1' }, start_time: '04:45:00' },
      { therapist: { id: 't2' }, start_time: '09:00:00' },
    ];
    const result = dedupeTransfersByKey(rows, t => t.therapist?.id);
    expect(result).toHaveLength(2);
  });
});

describe('getCalendarBookings transferredIn column for an already-returned visitor', () => {
  it('builds a visiting column when the therapist is no longer in the active list', () => {
    const activeTherapistIds = new Set(['t-home-1', 't-home-2']); // visitor t-visitor-1 NOT in this set
    const inRows = [
      {
        therapist_id: 't-visitor-1',
        revert_at: '2026-09-09T18:50:00+05:45',
        effective_date: '2026-09-09',
        start_time: '16:45:00',
        fromBranch: { name: 'Thamel' },
        therapist: { id: 't-visitor-1', name: 'Srijana Baram', gender: 'female', specialties: [], position: 'therapist', is_service_staff: true, display_order: 3 },
      },
    ];
    const transferredInTherapists = inRows
      .filter(t => t.therapist && !activeTherapistIds.has(t.therapist.id))
      .map(t => ({
        ...t.therapist,
        transferredIn: true,
        fromBranch: t.fromBranch?.name || null,
        returnsAt: t.revert_at,
        transferStartAt: t.effective_date && t.start_time ? `${t.effective_date}T${t.start_time}+05:45` : null,
      }));

    expect(transferredInTherapists).toHaveLength(1);
    expect(transferredInTherapists[0]).toMatchObject({
      id: 't-visitor-1',
      name: 'Srijana Baram',
      transferredIn: true,
      fromBranch: 'Thamel',
      returnsAt: '2026-09-09T18:50:00+05:45',
      transferStartAt: '2026-09-09T16:45:00+05:45',
    });
  });

  it('does NOT build a visiting column when the therapist is still actively present', () => {
    const activeTherapistIds = new Set(['t-visitor-1']); // still here — tagged via transferredInById instead
    const inRows = [
      {
        therapist_id: 't-visitor-1',
        therapist: { id: 't-visitor-1', name: 'Srijana Baram' },
        fromBranch: { name: 'Thamel' },
        revert_at: '2026-09-09T18:50:00+05:45',
        effective_date: '2026-09-09',
        start_time: '16:45:00',
      },
    ];
    const transferredInTherapists = inRows
      .filter(t => t.therapist && !activeTherapistIds.has(t.therapist.id))
      .map(t => ({ ...t.therapist, transferredIn: true }));

    expect(transferredInTherapists).toHaveLength(0);
  });
});

describe('renderTemplatePreview with a layout', () => {
  it('wraps the body in the layout and substitutes {{content}} before {{customer_name}}', () => {
    const template = { subject: 'Hi {{customer_name}}', body: '<p>Welcome back, {{customer_name}}!</p>' };
    const layoutHtml = '<div class="wrapper">{{content}}</div>';
    const result = renderTemplatePreview(template, 'Jane Doe', layoutHtml);
    expect(result.body).toBe('<div class="wrapper"><p>Welcome back, Jane Doe!</p></div>');
    expect(result.subject).toBe('Hi Jane Doe');
  });

  it('falls back to the raw body when no layout is passed (existing behavior)', () => {
    const template = { subject: 'Hi {{customer_name}}', body: '<p>Hi {{customer_name}}</p>' };
    const result = renderTemplatePreview(template, 'Jane Doe');
    expect(result.body).toBe('<p>Hi Jane Doe</p>');
  });

  it('falls back to the raw body when layoutHtml is explicitly null', () => {
    const template = { subject: '', body: 'plain {{customer_name}} text' };
    const result = renderTemplatePreview(template, 'Jane Doe', null);
    expect(result.body).toBe('plain Jane Doe text');
  });

  it('substitutes {{org_name}} in a layout header, after {{content}} is slotted in', () => {
    const template = { subject: 'Hi {{customer_name}} from {{org_name}}', body: '<p>Hi {{customer_name}}</p>' };
    const layoutHtml = '<div><span>{{org_name}}</span>{{content}}</div>';
    const result = renderTemplatePreview(template, 'Jane Doe', layoutHtml, 'DemoSpa');
    expect(result.body).toBe('<div><span>DemoSpa</span><p>Hi Jane Doe</p></div>');
    expect(result.subject).toBe('Hi Jane Doe from DemoSpa');
  });

  it('falls back to "Your Business" when no orgName is passed', () => {
    const template = { subject: '', body: '{{org_name}}' };
    const result = renderTemplatePreview(template, 'Jane Doe', null);
    expect(result.body).toBe('Your Business');
  });
});

describe('submitGroupBooking', () => {
  beforeEach(() => vi.restoreAllMocks());

  // createBooking lives in this same module — vi.spyOn on the module namespace
  // cannot intercept submitGroupBooking's own internal call to it (ES module
  // bindings aren't rerouted through a spied namespace object for same-module
  // calls). submitGroupBooking takes createBookingFn as an injectable seam
  // (defaulting to the real createBooking for every real caller) specifically
  // so tests can supply a stub here instead of hitting the network.
  it('creates one row per person sequentially, sharing one bookingGroupId', async () => {
    const calls = [];
    const createBookingFn = vi.fn(async (args) => {
      calls.push(args);
      return { data: { bookingId: `booking-${calls.length}` }, error: null };
    });
    const result = await submitGroupBooking({
      branchId: 'b1', orgSlug: 'nuad', date: '2026-11-02', startTime: '10:00',
      leadContact: { name: 'Anish', email: 'a@x.com', phone: '9800000000', gender: 'male' },
      people: [
        { isLead: true, service: { id: 's1' }, therapistId: null },
        { isLead: false, name: 'Guest 2', service: { id: 's2' }, therapistId: 't1' },
      ],
      createBookingFn,
    });
    expect(result.error).toBeNull();
    expect(calls).toHaveLength(2);
    expect(calls[0].bookingGroupId).toBe(calls[1].bookingGroupId);
    expect(calls[1].customerPhone).toBe(calls[0].customerPhone); // guest inherits lead phone
  });

  it('rolls back already-created rows and surfaces the failing person error on partial failure', async () => {
    vi.spyOn(supabase, 'rpc').mockResolvedValue({ data: 1, error: null });
    const createBookingFn = vi.fn()
      .mockResolvedValueOnce({ data: { bookingId: 'booking-1' }, error: null })
      .mockResolvedValueOnce({ data: null, error: { message: 'Room is full' } });
    const result = await submitGroupBooking({
      branchId: 'b1', orgSlug: 'nuad', date: '2026-11-02', startTime: '10:00',
      leadContact: { name: 'Anish', email: 'a@x.com', phone: '9800000000' },
      people: [
        { isLead: true, service: { id: 's1' }, therapistId: null },
        { isLead: false, name: 'Guest 2', service: { id: 's2' }, therapistId: null },
      ],
      createBookingFn,
    });
    expect(result.error.message).toContain('Room is full');
    expect(supabase.rpc).toHaveBeenCalledWith('public_cancel_booking_group', expect.objectContaining({ p_booking_group_id: expect.any(String) }));
  });

  it('bypasses grouping entirely for a solo submission (no guests)', async () => {
    const calls = [];
    const createBookingFn = vi.fn(async (args) => {
      calls.push(args);
      return { data: { bookingId: 'booking-1' }, error: null };
    });
    const result = await submitGroupBooking({
      branchId: 'b1', orgSlug: 'nuad', date: '2026-11-02', startTime: '10:00',
      leadContact: { name: 'Anish', email: 'a@x.com', phone: '9800000000' },
      people: [{ isLead: true, service: { id: 's1' }, therapistId: null }],
      createBookingFn,
    });
    expect(result.error).toBeNull();
    expect(calls).toHaveLength(1);
    expect(calls[0].bookingGroupId).toBeUndefined();
  });

  // ZNLY-582: a combo person's lines ride on their own INSERT (never a second, swallowed request); a refusal surfaces and rolls back.
  it('sends a combo person\'s lines with the booking and surfaces a combo refusal', async () => {
    const components = [
      { id: 'cp1', service_id: 'x1', display_order: 0, default_timing: 'sequential', default_same_staff: true, default_same_room: true, service: { id: 'x1', name: 'A', duration_minutes: 60, price_npr: 1 } },
      { id: 'cp2', service_id: 'x2', display_order: 1, default_timing: 'concurrent', default_same_staff: false, default_same_room: true, service: { id: 'x2', name: 'B', duration_minutes: 30, price_npr: 1 } },
    ];
    const chain = { select: () => chain, eq: () => chain, order: async () => ({ data: components, error: null }) };
    vi.spyOn(supabase, 'from').mockReturnValue(chain);
    vi.spyOn(supabase, 'rpc').mockResolvedValue({ data: 1, error: null });
    const createBookingFn = vi.fn()
      .mockResolvedValueOnce({ data: { bookingId: 'booking-1' }, error: null })
      .mockResolvedValueOnce({ data: null, error: { code: 'COMBO_STAFF_CLASH', message: 'That time needs a second staff member. Choose another time.' } });
    const result = await submitGroupBooking({
      branchId: 'b1', orgSlug: 'nuad', date: '2026-11-02', startTime: '10:00',
      leadContact: { name: 'Anish', email: 'a@x.com', phone: '9800000000' },
      people: [
        { isLead: true, service: { id: 's1' }, therapistId: null },
        { isLead: false, name: 'Guest 2', service: { id: 'combo', is_combo: true }, therapistId: 't1' },
      ],
      createBookingFn,
    });
    expect(createBookingFn.mock.calls[0][0].comboItems).toBeNull();
    expect(createBookingFn.mock.calls[1][0].comboItems.map((r) => [r.service_id, r.therapist_id, r.start_time]))
      .toEqual([['x1', 't1', '10:00:00'], ['x2', null, '10:00:00']]);
    expect(result.error.code).toBe('COMBO_STAFF_CLASH');
    expect(supabase.rpc).toHaveBeenCalledWith('public_cancel_booking_group', expect.any(Object));
  });
});

// ZNLY-258: a missing cash_refunds (an RPC that predates it) must stay undefined, not 0 — 0 would mean "no refund was cash" and hide it from the drawer.
describe('getDayMoneyForDate cashRefunds', () => {
  it('keeps a missing cash_refunds undefined (live and at close) and a real 0 as 0', async () => {
    vi.spyOn(supabase, 'rpc').mockResolvedValue({ data: { refunds: 50, at_close: { refunds: 20, closed_at: 'x' } }, error: null });
    const old = await getDayMoneyForDate(null, '2026-11-18');
    expect(old.cashRefunds).toBeUndefined();
    expect(old.atClose.cashRefunds).toBeUndefined();
    vi.spyOn(supabase, 'rpc').mockResolvedValue({ data: { refunds: 50, cash_refunds: 0, at_close: { refunds: 20, cash_refunds: 5, closed_at: 'x' } }, error: null });
    const now = await getDayMoneyForDate(null, '2026-11-18');
    expect(now.cashRefunds).toBe(0);
    expect(now.atClose.cashRefunds).toBe(5);
  });
});
