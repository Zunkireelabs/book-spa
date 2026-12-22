import React, { useState, useEffect, useCallback } from 'react';
import Icon from '../../../components/AppIcon';
import { fetchVouchersForCustomer } from '../../../services/api';
import { Chip } from 'components/base/badges/chip';
import { Inner, Circle, EmptyRow } from './CustomerVisitRow';

function formatNPR(amount) {
  return `NPR ${Number(amount || 0).toLocaleString('en-IN')}`;
}

function formatDate(d) {
  return d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
}

// Human words for the stored status, never the raw value.
const STATUS_CONFIG = {
  unused:   { label: 'Not used', color: 'neutral' },
  partially_used: { label: 'Partly used', color: 'yellow' },
  fully_redeemed: { label: 'Fully used', color: 'lime' },
  expired:  { label: 'Expired', color: 'rose' },
};
const statusOf = (s) => STATUS_CONFIG[s] || { label: String(s || '').replace(/[_-]/g, ' ').replace(/^./, (c) => c.toUpperCase()), color: 'neutral' };

const CustomerVouchersTab = ({ customerId }) => {
  const [vouchers, setVouchers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const result = await fetchVouchersForCustomer(customerId);
    if (result.error) {
      setError(result.error.message || 'Failed to load gift vouchers.');
    } else {
      setVouchers(result.data || []);
    }
    setLoading(false);
  }, [customerId]);

  useEffect(() => { load(); }, [load]);

  if (loading) return <EmptyRow>Loading…</EmptyRow>;
  if (error) return <Inner className="bg-error/10"><Icon name="AlertCircle" size={16} className="text-error" /><span className="text-body-2-regular text-error">{error}</span></Inner>;
  if (vouchers.length === 0) return <EmptyRow>No gift vouchers for this customer.</EmptyRow>;

  return vouchers.map((v) => {
    const st = statusOf(v.status);
    return (
      <Inner key={v.id}>
        <Circle icon="Gift" fill="bg-accent" />
        <span className="min-w-0 flex-1"><span className="block line-clamp-2 break-words text-body-medium text-text-primary">{v.voucherTypeName}</span>
          <span className="block line-clamp-2 break-words text-body-2-regular text-text-secondary">{v.voucherCode} · <span className="tabular-nums">{formatNPR(v.remainingBalance)} of {formatNPR(v.totalAmountIssued)}</span>{v.expiryDate ? ` · until ${formatDate(v.expiryDate)}` : ''}</span></span>
        <Chip variant="bold" color={st.color}>{st.label}</Chip>
      </Inner>
    );
  });
};

export default CustomerVouchersTab;
