import React, { useState, useEffect, useCallback } from 'react';
import Icon from '../../../components/AppIcon';
import { fetchPackagesForCustomer } from '../../../services/api';
import { Chip } from 'components/base/badges/chip';
import { Inner, Circle, EmptyRow } from './CustomerVisitRow';

const formatShort = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '');

function formatDate(d) {
  return d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
}

const STATUS_CONFIG = {
  unused:         { label: 'Not started',  color: 'neutral' },
  partially_used: { label: 'In progress',  color: 'yellow' },
  fully_redeemed: { label: 'Completed',    color: 'lime' },
  expired:        { label: 'Expired',      color: 'rose' },
};

const CustomerPackagesTab = ({ customerId }) => {
  const [packages, setPackages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const result = await fetchPackagesForCustomer(customerId);
    if (result.error) {
      setError(result.error.message || 'Failed to load packages.');
    } else {
      setPackages(result.data || []);
    }
    setLoading(false);
  }, [customerId]);

  useEffect(() => { load(); }, [load]);

  if (loading) return <EmptyRow>Loading…</EmptyRow>;
  if (error) return <Inner className="bg-error/10"><Icon name="AlertCircle" size={16} className="text-error" /><span className="text-body-2-regular text-error">{error}</span></Inner>;
  if (packages.length === 0) return <EmptyRow>No packages for this customer.</EmptyRow>;

  return packages.map((p) => {
    const cfg = STATUS_CONFIG[p.status] || STATUS_CONFIG.unused;
    const used = p.sessionsTotal ? Math.max(0, Math.min(100, ((p.sessionsTotal - p.sessionsRemaining) / p.sessionsTotal) * 100)) : 0;
    return (
      <Inner key={p.id} className="flex-col items-stretch gap-2">
        <div className="flex items-center gap-3">
          <Circle icon="Ticket" fill="bg-primary" />
          <span className="min-w-0 flex-1"><span className="block line-clamp-2 break-words text-body-medium text-text-primary">{p.packageTypeName}</span>
            <span className="block line-clamp-2 break-words text-body-2-regular text-text-secondary">{p.packageCode}{p.issuedDate ? ` · bought ${formatShort(p.issuedDate)}` : ''}{p.expiryDate ? ` · until ${formatDate(p.expiryDate)}` : ''}</span></span>
          <Chip variant="bold" color={cfg.color}>{cfg.label}</Chip>
        </div>
        <div className="flex items-center gap-2"><div className="h-1.5 flex-1 overflow-hidden rounded-full bg-background-tertiary-default"><div className="h-full rounded-full bg-primary" style={{ width: `${used}%` }} /></div><span className="text-caption-1-medium tabular-nums text-text-secondary">{p.sessionsRemaining} of {p.sessionsTotal} left</span></div>
      </Inner>
    );
  });
};

export default CustomerPackagesTab;
