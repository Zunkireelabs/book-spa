import React from 'react';
import Button from 'components/ui/Button';
import { VisitsAndSpend } from './CustomerCharts';
import { nepalToday } from '../../../utils/nepalTime';
import { Card, EmptyRow, VisitRow, visitMoney, npr, dayDate, clock } from './CustomerVisitRow';
import { shortDate } from '../../../utils/customerDirectory';

const CustomerOverviewTab = ({ data, detail, onOpenBooking, onNavigateTab, onNewBooking, readOnly }) => {
  const c = data.customer;
  const owedById = Object.fromEntries((detail?.owed || []).map((o) => [o.bookingId, o]));
  const rendered = data.history.filter((h) => ['Completed', 'In-Progress'].includes(h.status) && h.date <= (detail?.today || '9999'));
  const recent = rendered.slice(0, 3);
  const next = detail?.upcoming ? { ...detail.upcoming, h: data.history.find((h) => h.bookingId === detail.upcoming.id) } : null;

  return (
    <div className="flex flex-col gap-4 min-w-0">
        {data.history.length === 0 ? (
          <div className="rounded-[20px] border border-separator-border bg-background-primary-default p-3 text-center">
            <p className="text-body-medium text-text-primary">No visits yet</p>
            <p className="text-body-2-regular text-text-secondary mt-1">Book {c.fullName.split(' ')[0]}'s first appointment to start their history.</p>
            {!readOnly && <Button className="mt-4" onClick={onNewBooking}>New booking</Button>}
          </div>
        ) : (<>
        <div className="grid grid-cols-1 items-stretch gap-4 xl:grid-cols-2"><VisitsAndSpend history={data.history} today={detail?.today || nepalToday()} /></div>
        <Card title="Next visit" headline={next ? dayDate(next.date) : undefined} sub={next ? clock(next.start) : undefined} link="All visits" onLink={() => onNavigateTab('visits')}>
          {next ? (() => { const dep = next.h ? Math.min(next.h.paidTotal || 0, next.h.finalAmount) : 0;
            return <VisitRow date={dayDate(next.date)} time={clock(next.start)} service={next.service} staff={next.therapist} status={next.status} amount={npr(next.h?.finalAmount ?? 0)} chip={dep > 0 ? `${npr(dep)} deposit` : ''} onOpen={() => onOpenBooking(next.id)} />; })()
            : <EmptyRow>No upcoming booking</EmptyRow>}
        </Card>

        <Card title="Recent visits" headline={recent.length ? String(recent.length) : undefined} sub={recent.length ? 'completed' : undefined} link="All visits" onLink={() => onNavigateTab('visits')}>
          {recent.length === 0 ? <EmptyRow>No visits yet</EmptyRow> : recent.map((h) => {
            const mo = visitMoney(h, owedById);
            return <VisitRow key={h.bookingId} date={shortDate(h.date)} time={h.startTime ? clock(String(h.startTime).slice(0, 5)) : ''} service={h.serviceName} staff={h.therapistName} status={h.status} amount={npr(h.finalAmount)} chip={mo.text} tone={mo.tone} onOpen={() => onOpenBooking(h.bookingId)} />;
          })}
        </Card>
        </>)}

    </div>
  );
};

export default CustomerOverviewTab;
