import { NEPAL_TZ } from '../../../utils/nepalTime';
import React, { useState, useEffect, useCallback } from 'react';
import Icon from '../../../components/AppIcon';
import { fetchMembershipTransactions } from '../../../services/api';
import { Chip } from 'components/base/badges/chip';
import { Inner, Circle, EmptyRow } from './CustomerVisitRow';

function formatNPR(amount) {
  return `NPR ${Number(amount || 0).toLocaleString('en-IN')}`;
}

const formatShort = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: NEPAL_TZ }) : '—');

function formatDate(d) {
  return d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
}

// Human words for the stored status, never the raw value. A lapsed membership shows no balance.
const STATUS = {
  active: { label: 'Active', color: 'lime' },
  pending: { label: 'Not started', color: 'yellow' },
  depleted: { label: 'Used up', color: 'neutral' },
  lapsed: { label: 'Lapsed', color: 'rose' },
};
const KIND = { deposit: 'Money added', deduction: 'Used', refund: 'Refunded', adjustment: 'Adjusted' };
const kindLabel = (k) => KIND[k] || String(k || '').replace(/[_-]/g, ' ').replace(/^./, (c) => c.toUpperCase());

// Our closest real equivalent to Timely's "Credit" tab — our actual feature
// is Membership (tier/balance/transactions), labeled honestly rather than
// renamed to match Timely's term for a concept we don't have.
const CustomerMembershipTab = ({ membership }) => {
  const [transactions, setTransactions] = useState([]);
  const [loading, setLoading] = useState(!!membership);

  const load = useCallback(async () => {
    if (!membership) return;
    setLoading(true);
    const result = await fetchMembershipTransactions(membership.id);
    if (!result.error) setTransactions(result.data || []);
    setLoading(false);
  }, [membership]);

  useEffect(() => { load(); }, [load]);

  if (!membership) return <EmptyRow>No active membership</EmptyRow>;

  const st = STATUS[membership.status] || { label: String(membership.status || '').replace(/^./, (c) => c.toUpperCase()), color: 'neutral' };
  const showBalance = membership.status !== 'lapsed';
  const Cell = ({ k, v }) => <div className="min-w-0"><span className="block text-caption-1-regular text-text-secondary">{k}</span><span className="block truncate text-body-medium tabular-nums text-text-primary">{v}</span></div>;

  return (
    <>
      <Inner className="flex-col items-stretch gap-3">
        <div className="flex items-center gap-3">
          <Circle icon="CreditCard" fill="bg-primary" />
          <span className="min-w-0 flex-1 truncate text-body-medium text-text-primary">{membership.tierName} membership</span>
          <Chip variant="bold" color={st.color}>{st.label}</Chip>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Cell k="Number" v={membership.membershipNumber || '—'} />
          <Cell k="Until" v={formatDate(membership.expiryDate)} />
          {showBalance && <Cell k="Balance" v={formatNPR(membership.balance)} />}
        </div>
      </Inner>
      {loading ? <EmptyRow>Loading…</EmptyRow> : transactions.length === 0 ? <EmptyRow>No transactions yet</EmptyRow> : transactions.map((t) => (
        <Inner key={t.id}>
          <span className="min-w-0 flex-1"><span className="block line-clamp-2 break-words text-body-medium text-text-primary">{kindLabel(t.kind)}</span><span className="block line-clamp-2 break-words text-body-2-regular text-text-secondary">by {t.performer?.full_name || 'System'}</span></span>
          <span className="shrink-0 whitespace-nowrap rounded-md bg-background-secondary-default px-1.5 py-px text-body-medium text-text-secondary">{formatShort(t.created_at)}</span>
          <span className={`w-[96px] shrink-0 text-end text-body-medium tabular-nums ${Number(t.amount) < 0 ? 'text-error' : 'text-success'}`}>{Number(t.amount) < 0 ? '−' : '+'}{formatNPR(Math.abs(t.amount))}</span>
        </Inner>
      ))}
    </>
  );
};

export default CustomerMembershipTab;
