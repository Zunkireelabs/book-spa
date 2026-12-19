import React from 'react';
import { shortDate, relativeDayLabel } from '../../../utils/customerDirectory';

const npr = (n) => `NPR ${Number(n || 0).toLocaleString('en-IN')}`;

// Compact stat card: the figure, then one line of label (and an action). The caption is part of the label.
const Tile = ({ label, value, warn, action }) => (
  <section className="flex min-h-[76px] min-w-0 flex-col justify-between rounded-2xl border border-separator-border bg-background-primary-default px-3.5 py-3">
    <p className={`whitespace-nowrap text-title-2-medium tabular-nums ${warn ? 'text-warning' : 'text-text-primary'}`}>{value}</p>
    <div className="flex items-center justify-between gap-2">
      <p className="truncate text-body-regular text-text-secondary">{label}</p>{action}
    </div>
  </section>
);

// The four numbers (B9-1). Every figure is read from data.stats, which fetchCustomerProfile takes from the one
// directory row the Customers list and panel use. Nothing is computed here.
const CustomerTiles = ({ stats, today, onCollect, canCollect, collectable }) => {
  const owed = stats.amountOwing || 0;
  return (
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      <Tile
        label="Owed now" warn={owed > 0} value={npr(owed)}
        action={canCollect && collectable > 0 ? <button type="button" onClick={onCollect} className="shrink-0 text-body-medium text-primary">Collect</button> : null}
      />
      <Tile
        label={stats.nextBooking ? `Upcoming · ${shortDate(stats.nextBooking.date)}` : 'Upcoming'}
        value={stats.upcoming > 0 ? npr(stats.upcoming) : '—'}
      />
      <Tile label="Spent, after refunds" value={npr(stats.totalRevenue)} />
      <Tile label={stats.lastVisitDate ? `Visits · ${relativeDayLabel(stats.lastVisitDate, today)}` : 'Visits'} value={stats.completedVisits} />
    </div>
  );
};

export default CustomerTiles;
