import { NEPAL_TZ } from '../../utils/nepalTime';
import React, { useEffect, useState } from 'react';
import Icon from '../AppIcon';
import { fetchAuditLogs } from '../../services/api';
import { humanizePaymentMethod } from '../../services/paymentMethods';
import { describeClientAdded, describeDetailsChanged } from '../../utils/bookingHistoryText';
import { formatStampNow } from '../../utils/clockTime';
import { withMoveHistory } from '../../lib/movedBooking';

// Booking history (managers/admins; audit_logs is not readable by staff). Shows the staff-availability override rows
// written by migration-353's guard: what was skipped, the reason the manager gave, who and when (panel C, right).
const when = (iso) => {
  try {
    return formatStampNow(iso, false);
  } catch { return ''; }
};

const npr = (n) => `NPR ${Number(n).toLocaleString('en-IN')}`;

const describe = (log) => {
  const d = log.new_data || {};
  if (log.table_name === 'payments' && log.action_type === 'ADMIN_CORRECTION') {
    const o = log.old_data || {};
    if (d.payment_mode !== undefined) return { icon: 'PenLine', title: `Payment method corrected: ${humanizePaymentMethod(o.payment_mode)} → ${humanizePaymentMethod(d.payment_mode)}`, reason: log.reason };
    if (d.amount !== undefined) return { icon: 'PenLine', title: `Payment amount corrected: ${npr(o.amount)} → ${npr(d.amount)}`, reason: log.reason };
  }
  switch (log.action_type) {
    case 'AVAILABILITY_OVERRIDE':
      // ZNLY-418: booked someone who is not on the service's staff list (same audit action, distinct code)
      if (d.code === 'THERAPIST_NOT_ELIGIBLE') return { icon: 'ShieldAlert', title: 'Booked with someone who doesn\'t usually do this service', detail: [d.therapist_name, d.service_name].filter(Boolean).join(' · '), reason: d.override_reason };
      return { icon: 'ShieldAlert', title: `Booked outside availability (${d.message || d.code})`, reason: d.override_reason };
    case 'LENGTH_CHANGED': // ZNLY-407
      return { icon: 'Clock', title: `Length changed ${log.old_data?.length_minutes} → ${d.length_minutes} min`, reason: log.reason };
    case 'ADMIN_CORRECTION':
      return { icon: 'PenLine', title: 'Corrected by admin', reason: log.reason };
    case 'CUSTOMER_MOVE': // ZNLY-807: built on the client from the move (the audit row only says the status changed)
      return { icon: 'ArrowLeftRight', title: 'Rescheduled by customer on Zennly' };
    case 'STATUS_CHANGE':
      return { icon: 'Repeat', title: `Status ${log.old_data?.status || '?'} → ${d.status || '?'}` };
    case 'CLIENT_ADDED':
      return { icon: 'UserPlus', title: describeClientAdded(d) };
    case 'DETAILS_CHANGED':
      return { icon: 'PenLine', title: describeDetailsChanged(log.old_data, d) };
    default:
      return null;
  }
};

// `seed`: the booking's history rows from get_booking_panel (ZNLY-495 step 9); null = the panel is still loading (show nothing, ask nothing). After an action in the panel
// (reloadKey > 0) the history is read again, as before.
const BookingHistory = ({ bookingId, paymentIds = [], reloadKey = 0, seed = null, move = null }) => {
  const [fetched, setFetched] = useState(null);
  const paymentKey = paymentIds.join(',');
  useEffect(() => { setFetched(null); }, [bookingId]);

  useEffect(() => {
    let cancelled = false;
    if (!bookingId || reloadKey === 0) return undefined;
    // The booking's own rows, plus any admin correction on one of its payments (those are logged against the payment).
    Promise.all([
      fetchAuditLogs({ tableName: 'bookings', recordId: bookingId, limit: 30 }),
      ...paymentKey.split(',').filter(Boolean).map((id) => fetchAuditLogs({ tableName: 'payments', recordId: id, limit: 10 })),
    ]).then((results) => {
      if (cancelled) return;
      setFetched(results.flatMap((r) => r.data || []));
    });
    return () => { cancelled = true; };
  }, [bookingId, paymentKey, reloadKey]);

  const base = fetched ?? seed ?? [];
  const rows = [...(move ? withMoveHistory(base, move) : base)].sort((a, b) => String(b.changed_at).localeCompare(String(a.changed_at)));

  const entries = rows.map((log) => ({ log, info: describe(log) })).filter((e) => e.info);
  if (entries.length === 0) return null;

  return (
    <div data-testid="booking-history" className="pt-3 border-t border-border">
      <p className="text-caption-1-medium uppercase tracking-wide text-text-secondary mb-3">History</p>
      <ul>
        {entries.map(({ log, info }, i) => (
          <li key={log.id} className="relative flex items-start gap-3 pb-3 last:pb-0">
            {/* a thin line joins each entry's icon to the next one: reads as a timeline, newest first */}
            {i < entries.length - 1 && <span aria-hidden="true" className="absolute start-3 top-7 bottom-0 w-px -translate-x-1/2 bg-border" />}
            <span className="w-6 h-6 rounded-full bg-background border border-border grid place-items-center shrink-0">
              <Icon name={info.icon} size={12} className="text-text-secondary" />
            </span>
            <div className="min-w-0 flex-1 pt-0.5">
              <div className="flex items-baseline justify-between gap-3">
                <p className="min-w-0 text-body-medium text-text-primary">{info.title}</p>
                <time className="shrink-0 text-caption-1-regular text-text-tertiary tabular-nums">{when(log.changed_at)}</time>
              </div>
              {info.detail && <p className="text-caption-1-regular text-text-secondary">{info.detail}</p>}
              {info.reason && <p className="text-caption-1-regular text-text-secondary">Reason: “{info.reason}”</p>}
              <p className="text-caption-1-regular text-text-tertiary">by {log.changed_by_name || 'System'}</p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
};

export default BookingHistory;
