import React, { useState, useEffect, useCallback } from 'react';
import Icon from '../../../components/AppIcon';
import { fetchCustomerLog } from '../../../services/api';
import { formatStampNow } from '../../../utils/clockTime';
import { Inner, Circle, DatePill, EmptyRow } from './CustomerVisitRow';

const FIELD_LABELS = {
  full_name: 'Name',
  phone: 'Phone',
  email: 'Email',
  is_active: 'Status',
  notes: 'Notes',
  tags: 'Tags',
  gender: 'Gender',
  pronouns: 'Pronouns',
  date_of_birth: 'Date of birth',
  client_source: 'Client source',
  referred_by: 'Referred by',
  preferred_language: 'Preferred language',
  country: 'Country',
  occupation: 'Occupation',
  additional_email: 'Additional email',
  additional_phone: 'Additional phone',
  branch_id: 'Branch',
};

const ACTION_CONFIG = {
  UPDATE: { icon: 'Pencil', color: 'bg-primary', label: 'Profile updated' },
  DELETE: { icon: 'Trash2', color: 'bg-error', label: 'Deleted' },
  MERGE:  { icon: 'GitMerge', color: 'bg-accent', label: 'Merged' },
};

function formatValue(field, value) {
  if (value === null || value === undefined) return '—';
  if (field === 'is_active') return value ? 'Active' : 'Blocked';
  if (Array.isArray(value)) return value.length > 0 ? value.join(', ') : '—';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function formatDateTime(iso) {
  return formatStampNow(iso);
}

function EntryBody({ entry }) {
  if (entry.actionType === 'DELETE') {
    return <p className="text-body-2-regular text-text-primary">Customer record deleted</p>;
  }
  if (entry.actionType === 'MERGE') {
    const name = entry.newData?.merged_customer_name;
    const phone = entry.newData?.merged_customer_phone;
    return (
      <p className="text-body-2-regular text-text-primary">
        Merged {name ? <span className="font-medium">{name}</span> : 'a duplicate customer'}
        {phone ? ` (${phone})` : ''} into this record
      </p>
    );
  }
  // UPDATE — a label | change grid: "— → value" when it was empty, else "old → new"
  const fields = Object.keys(entry.newData || {});
  return (
    <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1 text-body-2-regular">
      {fields.map((f) => {
        const before = formatValue(f, entry.oldData?.[f]);
        return (
          <React.Fragment key={f}>
            <dt className="text-text-secondary">{FIELD_LABELS[f] || f}</dt>
            <dd className="min-w-0 break-words text-text-primary">{before !== '—' && <span className="text-text-tertiary line-through">{before} </span>}{before !== '—' && '→ '}{formatValue(f, entry.newData?.[f])}</dd>
          </React.Fragment>
        );
      })}
    </dl>
  );
}

const CustomerLogTab = ({ customerId }) => {
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const result = await fetchCustomerLog(customerId);
    if (result.error) {
      setError(result.error.message || 'Failed to load the change log.');
    } else {
      setEntries(result.data || []);
    }
    setLoading(false);
  }, [customerId]);

  useEffect(() => { load(); }, [load]);

  if (loading) return <EmptyRow>Loading…</EmptyRow>;
  if (error) return <Inner className="bg-error/10"><Icon name="AlertCircle" size={16} className="text-error" /><span className="text-body-2-regular text-error">{error}</span></Inner>;
  if (entries.length === 0) return <EmptyRow>No log entries yet. Profile edits, blocks, and merges touching this customer will show up here.</EmptyRow>;

  return entries.map((entry) => {
    const cfg = ACTION_CONFIG[entry.actionType] || ACTION_CONFIG.UPDATE;
    return (
      <Inner key={entry.id} className="items-start">
        <Circle icon={cfg.icon} fill={cfg.color} />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="flex items-center justify-between gap-3">
            <p className="text-body-medium text-text-primary">{cfg.label} · <span className="text-text-secondary">{entry.actorName || 'System'}</span></p>
            <DatePill>{formatDateTime(entry.changedAt)}</DatePill>
          </div>
          <EntryBody entry={entry} />
        </div>
      </Inner>
    );
  });
};

export default CustomerLogTab;
