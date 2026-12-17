import React from 'react';
import Button from 'components/ui/Button';
import Icon from '../../../components/AppIcon';
import { shortDate, relativeDayLabel } from '../../../utils/customerDirectory';

const npr = (n) => `NPR ${Number(n || 0).toLocaleString('en-IN')}`;

// BoardUI stat-card (footer variant): a gradient icon tile, the label and value, and a white band with the caption (and an action).
const Tile = ({ icon, tone, label, value, sub, warn, action }) => (
  <section className="flex min-w-0 flex-col gap-3 rounded-[20px] border border-separator-border bg-background-primary-default px-3 py-2.5">
    <div><span className={`flex size-10 items-center justify-center rounded-2lg bg-linear-to-b ${tone}`}><Icon name={icon} size={20} className="text-white" /></span></div>
    <div className="flex flex-col gap-0.5">
      <p className="truncate text-body-medium text-text-secondary">{label}</p>
      <p className={`whitespace-nowrap text-title-1-medium tabular-nums ${warn ? 'text-warning' : 'text-text-primary'}`}>{value}</p>
    </div>
    <div className="mt-auto flex items-center justify-between gap-2 rounded-2lg border border-separator-border p-3">
      <p className="truncate text-body-regular text-text-secondary">{sub}</p>{action}
    </div>
  </section>
);

// The four numbers (B9-1). Every figure is read from data.stats, which fetchCustomerProfile takes from the one
// directory row the Customers list and panel use. Nothing is computed here.
const CustomerTiles = ({ stats, today, onCollect, canCollect, collectable }) => {
  const owed = stats.amountOwing || 0;
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
      <Tile
        icon="Banknote" tone="from-warning to-warning/80"
        label="Owed now"
        warn={owed > 0}
        action={canCollect && collectable > 0 ? <Button variant="secondary" size="sm" onClick={onCollect}>Collect</Button> : null}
        value={npr(owed)}
        sub={owed > 0 ? `${stats.unpaidVisits} visit${stats.unpaidVisits === 1 ? '' : 's'} not fully paid` : 'Nothing owed'}
      />
      <Tile
        icon="CalendarCheck" tone="from-primary to-primary/80"
        label="Upcoming"
        value={stats.upcoming > 0 ? npr(stats.upcoming) : '—'}
        sub={stats.nextBooking ? `${shortDate(stats.nextBooking.date)}${stats.deposit > 0 ? ` · ${npr(stats.deposit)} deposit paid` : ''}` : 'Nothing booked'}
      />
      <Tile icon="Wallet" tone="from-success to-success/80" label="Spent" value={npr(stats.totalRevenue)} sub="Paid to date, after refunds" />
      <Tile
        icon="Users" tone="from-accent to-accent/80"
        label="Visits"
        value={stats.completedVisits}
        sub={stats.lastVisitDate ? `Last visit ${relativeDayLabel(stats.lastVisitDate, today)}${stats.avgSpend != null ? ` · avg ${npr(Math.round(stats.avgSpend))}` : ''}` : 'No visits yet'}
      />
    </div>
  );
};

export default CustomerTiles;
