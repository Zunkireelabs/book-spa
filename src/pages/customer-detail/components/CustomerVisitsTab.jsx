import React, { useState } from 'react';
import { SegmentedControl, SegmentedControlItem } from 'components/base/segmented-control/segmented-control';
import { Card, EmptyRow, VisitRow, visitMoney, npr, clock } from './CustomerVisitRow';
import { VisitActivity } from './CustomerCharts';
import { nepalToday } from '../../../utils/nepalTime';
import { shortDate } from '../../../utils/customerDirectory';

const UPCOMING_STATUS = ['Pending', 'Confirmed'];
const void_ = ['Cancelled', 'No Show'];

// One list for every booking (was Visit History + Appointments). "Upcoming N · Past N bookings" is a toggle, not a tab count,
// so the word "visits" only ever means the header's visits that actually happened.
const CustomerVisitsTab = ({ data, detail, onOpenBooking }) => {
  const today = detail?.today || '';
  const upcoming = data.history.filter((h) => UPCOMING_STATUS.includes(h.status) && h.date >= today).sort((a, b) => a.date.localeCompare(b.date));
  const past = data.history.filter((h) => !upcoming.includes(h));
  const [which, setWhich] = useState(upcoming.length > 0 ? 'upcoming' : 'past');
  const owedById = Object.fromEntries((detail?.owed || []).map((o) => [o.bookingId, o]));
  const rows = which === 'upcoming' ? upcoming : past;
  return (
    <div className="flex flex-col gap-4">
    <Card title={which === 'upcoming' ? 'Upcoming' : 'Past bookings'} headline={String(rows.length)} sub={rows.length === 1 ? 'booking' : 'bookings'}
      action={(
        <SegmentedControl aria-label="Visits" selectedKeys={[which]} onSelectionChange={(k) => { const v = [...k][0]; if (v) setWhich(v); }}>
          <SegmentedControlItem id="upcoming">{`Upcoming ${upcoming.length}`}</SegmentedControlItem>
          <SegmentedControlItem id="past">{`Past ${past.length}`}</SegmentedControlItem>
        </SegmentedControl>
      )}>
      {rows.length === 0 ? <EmptyRow>{which === 'upcoming' ? 'No upcoming bookings' : 'No past bookings'}</EmptyRow> : rows.map((h) => {
        const mo = void_.includes(h.status) && !h.refundTotal ? { text: 'Nothing owed', tone: 'neutral' } : visitMoney(h, owedById);
        const dep = which === 'upcoming' ? Math.min(h.paidTotal || 0, h.finalAmount) : 0;
        return (
          <VisitRow key={h.bookingId} date={shortDate(h.date)} time={h.startTime ? clock(String(h.startTime).slice(0, 5)) : ''} service={h.serviceName} staff={h.therapistName} status={h.status}
            amount={npr(h.finalAmount)} chip={dep > 0 ? `${npr(dep)} deposit` : mo.text} tone={dep > 0 ? 'neutral' : mo.tone} onOpen={() => onOpenBooking(h.bookingId)} />
        );
      })}
    </Card>
    <section className="rounded-[20px] border border-separator-border bg-background-primary-default px-3 py-2.5"><VisitActivity history={data.history} today={detail?.today || nepalToday()} /></section>
    </div>
  );
};

export default CustomerVisitsTab;
