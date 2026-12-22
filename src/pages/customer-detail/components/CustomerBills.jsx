import React, { useEffect, useState } from 'react';
import { LinkButton } from 'components/base/buttons/link-button';
import BillActions from '../../../components/ui/Bill/BillActions';
import { fetchCustomerBillUnits } from '../../../services/api';
import { buildBill, billDate } from '../../../utils/buildBill';
import { useOrg } from '../../../contexts/OrgContext';
import { Chip } from 'components/base/badges/chip';
import { Card, Inner, Circle, DatePill, npr } from './CustomerVisitRow';

const SHOWN = 5;
const CHIP = { paid: 'lime', due: 'yellow', refunded: 'neutral' };
const FILL = { paid: 'bg-success', due: 'bg-warning', refunded: 'bg-text-tertiary' };

// ZNLY-410: one row per visit (or per booking when "Several services in one booking" is off) once money was taken or a service was completed.
const CustomerBills = ({ customerId, canViewCustomerDetails }) => {
  const { multiServiceBookings } = useOrg();
  const [units, setUnits] = useState(null);
  const [all, setAll] = useState(false);

  useEffect(() => {
    if (!customerId || !canViewCustomerDetails) return undefined;
    let alive = true;
    fetchCustomerBillUnits({ customerId, multi: multiServiceBookings }).then(({ data }) => { if (alive) setUnits(data); });
    return () => { alive = false; };
  }, [customerId, canViewCustomerDetails, multiServiceBookings]);

  if (!canViewCustomerDetails || !units || units.length === 0) return null;
  // Newest first: date, then the unit's latest start time (rows inside a unit are time-ordered).
  const key = (u) => `${u.rows[0].date}T${u.rows[u.rows.length - 1].startTime || ''}`;
  const bills = [...units].sort((a, b) => key(b).localeCompare(key(a))).map((u) => ({ u, b: buildBill({ rows: u.rows, products: u.products }) }));
  const owed = bills.reduce((n, { b }) => n + b.stillToPay, 0);
  const list = all ? bills : bills.slice(0, SHOWN);
  return (
    <Card title="Bills" headline={owed > 0 ? npr(owed) : String(bills.length)} sub={owed > 0 ? `still to pay · ${bills.length} ${bills.length === 1 ? 'bill' : 'bills'}` : bills.length === 1 ? 'bill, all settled' : 'bills, all settled'} className="xl:flex-1">
      <div data-bills-list className="flex flex-col gap-2.5">
        {list.map(({ u, b }) => {
          const names = [...new Set(b.lines.filter((l) => !l.cancelled).map((l) => l.service))].join(', ') || 'Cancelled';
          const staff = [...new Set(u.rows.map((r) => r.staff).filter(Boolean))].join(', ');
          return (
            <Inner key={u.rows[0].id} data-bill-row className="flex-wrap">
              <Circle icon="Receipt" fill={FILL[b.status.kind]} />
              <span className="min-w-0 flex-1 basis-40">
                <span className="block line-clamp-2 break-words text-body-medium text-text-primary">{names}</span>
                <span className="block line-clamp-2 break-words text-body-2-regular text-text-secondary">Bill {b.bookingNumber}{b.serviceCount > 1 ? ` · ${b.serviceCount} services` : ''}{staff ? ` · ${staff}` : ''}{u.invoiceNumber ? ` · Tax invoice ${u.invoiceNumber}` : ''}</span>
              </span>
              <DatePill>{billDate(u.rows[0].date, false)}</DatePill>
              <div className="flex w-full flex-wrap items-center gap-2 ps-11">
                <Chip variant="bold" color={CHIP[b.status.kind]}>{b.status.kind === 'due' ? `${npr(b.status.amount)} still to pay` : b.status.kind === 'refunded' ? `Refunded ${npr(b.status.amount)}` : 'Paid'}</Chip>
                <span className="ms-auto text-body-medium tabular-nums text-text-primary">{npr(b.total)}</span>
                <BillActions bookingId={u.rows[0].id} className="" />
              </div>
            </Inner>
          );
        })}
      </div>
      {bills.length > SHOWN && <div className="px-1.5 pb-1"><LinkButton size="xs" onClick={() => setAll((v) => !v)}>{all ? 'Show fewer' : `Show all ${bills.length} bills`}</LinkButton></div>}
    </Card>
  );
};

export default CustomerBills;
