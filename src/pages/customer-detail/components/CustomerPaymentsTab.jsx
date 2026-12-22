import { NEPAL_TZ } from '../../../utils/nepalTime';
import React from 'react';
import CustomerBills from './CustomerBills';
import { modeLabel } from '../../../utils/buildBill';
import { Card, Inner, Circle, DatePill, EmptyRow, npr } from './CustomerVisitRow';
import { shortDate } from '../../../utils/customerDirectory';

// Money received on this customer's bookings (was Sales). One line per booking that took payment, and a separate
// "Refunded" line for each refund, so the header's Paid figure reads straight off the list.
const CustomerPaymentsTab = ({ data, detail, canViewCustomerDetails = true, onOpenBooking }) => {
  const today = detail?.today || '';
  // One line per payment and per refund, dated by when the money moved (Nepal time), newest first. The visit stays as context.
  const events = data.history.flatMap((h) => [
    ...(h.paymentEvents || []).map((e) => ({ type: 'pay', h, ...e })),
    ...(h.refundEvents || []).map((e) => ({ type: 'refund', h, ...e })),
  ]).sort((x, y) => String(y.at).localeCompare(String(x.at)));
  const moneyDay = (at) => (at ? new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: NEPAL_TZ }) : '');
  const row = (e, i) => {
    const h = e.h;
    const upcoming = h.date >= today && ['Pending', 'Confirmed'].includes(h.status);
    const refund = e.type === 'refund';
    return (
      <Inner key={i} className="flex-wrap sm:flex-nowrap">
        <Circle icon={refund ? 'RotateCcw' : 'Wallet'} fill={refund ? 'bg-error' : 'bg-success'} />
        <button type="button" onClick={() => onOpenBooking(h.bookingId)} className="min-w-0 flex-1 text-start hover:underline">
          <span className="block line-clamp-2 break-words text-body-medium text-text-primary">{refund ? 'Refund' : upcoming ? 'Deposit' : h.serviceName}</span>
          <span className="block line-clamp-2 break-words text-body-2-regular text-text-secondary">{`${upcoming || refund ? `${h.serviceName} · ` : ''}${shortDate(h.date)} visit · ${h.bookingNumber}`}{!refund && h.discountAmount > 0 ? ` · −${npr(h.discountAmount)} discount` : ''}</span>
        </button>
        <DatePill>{moneyDay(e.at)}</DatePill>
        <span className="flex w-[104px] shrink-0 flex-col items-end gap-0.5">
          <span className={`text-body-medium tabular-nums ${refund ? 'text-error' : 'text-text-primary'}`}>{refund ? '− ' : ''}{npr(e.amount)}</span>
          {!refund && <span className="text-caption-1-regular text-text-tertiary">{modeLabel(e.mode)}</span>}
        </span>
      </Inner>
    );
  };

  return (
    <div className="flex flex-col gap-4 xl:flex-row xl:items-start">
      <CustomerBills customerId={data.customer?.id} canViewCustomerDetails={canViewCustomerDetails} />
      <Card title="Payments" headline={npr(data.stats.totalRevenue)} sub={`paid, after refunds · ${events.length} ${events.length === 1 ? 'entry' : 'entries'}`} className="xl:flex-1">
        {events.length === 0 ? <EmptyRow>No payments yet</EmptyRow> : events.map(row)}
      </Card>
    </div>
  );
};

export default CustomerPaymentsTab;
