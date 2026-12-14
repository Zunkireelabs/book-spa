import { friendlyError } from '../../../../utils/friendlyError';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../../../../components/AppIcon';
import Button from 'components/ui/Button';
import CustomSelect from '../../../../components/ui/CustomSelect';
import { DateField } from '../../../../components/ui/PanelFormKit';
import { htmlToText } from '../../../../utils/htmlToText';
import { fetchOutreachMessages, fetchOutreachAnalytics } from '../../../../services/api';
import { formatStampNow } from '../../../../utils/clockTime';
import { SearchBox, ListTotal, usePaged, ListFooter } from '../Area/listKit';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';
import { useRowSelection, selectColumn, selectCell, actionColumn, actionCell, RowMenu, BulkBar } from 'components/ui/TableKit';

function formatDateTime(d) {
  if (!d) return '—';
  return formatStampNow(d);
}

const STATUS_OPTIONS = [
  { value: '', label: 'All statuses' },
  { value: 'queued', label: 'Queued' },
  { value: 'review', label: 'Review' },
  { value: 'approved', label: 'Approved' },
  { value: 'sending', label: 'Sending' },
  { value: 'sent', label: 'Sent' },
  { value: 'delivered', label: 'Delivered' },
  { value: 'failed', label: 'Failed' },
  { value: 'cancelled', label: 'Cancelled' },
];

const CHANNEL_OPTIONS = [
  { value: '', label: 'All channels' },
  { value: 'email', label: 'Email' },
  { value: 'sms', label: 'SMS' },
  { value: 'whatsapp', label: 'WhatsApp' },
];

const STATUS_PILL = {
  queued: 'bg-black/5 text-text-secondary',
  review: 'bg-warning/10 text-warning',
  approved: 'bg-primary/10 text-primary',
  sending: 'bg-primary/10 text-primary',
  sent: 'bg-success/10 text-success',
  delivered: 'bg-success/10 text-success',
  failed: 'bg-error/10 text-error',
  cancelled: 'bg-black/5 text-text-secondary',
};

const SUMMARY_CARDS = [
  { key: 'total', label: 'Total (30d)', icon: 'Send' },
  { key: 'sent', label: 'Sent', icon: 'CheckCircle2', color: 'text-success' },
  { key: 'review', label: 'In review', icon: 'Clock', color: 'text-warning' },
  { key: 'failed', label: 'Failed', icon: 'AlertCircle', color: 'text-error' },
];

// Filterable send log + a lightweight 30-day analytics summary from
// fetchOutreachAnalytics(). The date range uses the app's DateField (mini-month popover).
const MessageLogPanel = () => {
  const [messages, setMessages] = useState([]);
  const [analytics, setAnalytics] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [status, setStatus] = useState('');
  const [channel, setChannel] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [q, setQ] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    const filters = { limit: 200 };
    if (status) filters.status = status;
    if (channel) filters.channel = channel;
    if (dateFrom) filters.dateFrom = new Date(dateFrom).toISOString();
    if (dateTo) filters.dateTo = new Date(`${dateTo}T23:59:59`).toISOString();

    const [messagesRes, analyticsRes] = await Promise.all([
      fetchOutreachMessages(filters),
      fetchOutreachAnalytics(),
    ]);
    if (messagesRes.error) {
      setError(friendlyError(messagesRes.error, 'Failed to load the message log.'));
      setLoading(false);
      return;
    }
    setMessages(messagesRes.data || []);
    setAnalytics(analyticsRes.error ? null : analyticsRes.data);
    setLoading(false);
  }, [status, channel, dateFrom, dateTo]);

  useEffect(() => { loadData(); }, [loadData]);

  // Client-side search over the loaded page: customer, trigger, subject / body.
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? messages.filter((m) => [m.customer?.full_name, m.rule?.trigger_type, m.subject, htmlToText(m.body)].some((v) => String(v || '').toLowerCase().includes(t))) : messages;
  }, [messages, q]);

  const paged = usePaged(shown, `${q}|${status}|${channel}|${dateFrom}|${dateTo}`);
  const sel = useRowSelection(useMemo(() => paged.pageRows.map((m) => String(m.id)), [paged.pageRows]));
  const tableRef = useRef(null);

  const summaryValues = useMemo(() => {
    if (!analytics) return { total: '—', sent: '—', review: '—', failed: '—' };
    const sent = (analytics.byStatus?.sent || 0) + (analytics.byStatus?.delivered || 0);
    return {
      total: analytics.total,
      sent,
      review: analytics.byStatus?.review || 0,
      failed: analytics.byStatus?.failed || 0,
    };
  }, [analytics]);

  return (
    <div className="space-y-4">
      {/* Analytics summary cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {SUMMARY_CARDS.map((c) => (
          <div key={c.key} className="bg-surface rounded-spa-lg border border-border p-4">
            <div className="flex items-center space-x-2 mb-2">
              <Icon name={c.icon} size={14} className={c.color || 'text-text-secondary'} />
              <span className="font-caption font-caption-normal text-caption-2-regular text-text-tertiary uppercase tracking-wide">{c.label}</span>
            </div>
            <p className={`font-heading font-heading-semibold text-xl ${c.color || 'text-text-primary'}`}>{summaryValues[c.key]}</p>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-end gap-3">
        <ListTotal count={loading || error ? null : shown.length} noun="messages" />
        <div className="w-40">
          <label className="block font-body font-body-medium text-xs text-text-secondary mb-1.5">Status</label>
          <CustomSelect value={status} onChange={setStatus} options={STATUS_OPTIONS} placeholder="All statuses" />
        </div>
        <div className="w-40">
          <label className="block font-body font-body-medium text-xs text-text-secondary mb-1.5">Channel</label>
          <CustomSelect value={channel} onChange={setChannel} options={CHANNEL_OPTIONS} placeholder="All channels" />
        </div>
        <div className="w-44">
          <DateField label="From" value={dateFrom} onChange={setDateFrom} />
        </div>
        <div className="w-44">
          <DateField label="To" value={dateTo} onChange={setDateTo} min={dateFrom || undefined} />
        </div>
        {(status || channel || dateFrom || dateTo) && (
          <Button variant="ghost" size="sm" iconName="X" iconPosition="right" onClick={() => { setStatus(''); setChannel(''); setDateFrom(''); setDateTo(''); }}>Clear filters</Button>
        )}
        <div className="flex flex-wrap items-center gap-2.5 sm:ml-auto">
          <SearchBox value={q} onChange={setQ} placeholder="Search customer, trigger, subject" className="w-full sm:w-[300px]" />
        </div>
      </div>

      {loading ? (
        <div className="bg-surface rounded-spa-lg border border-border p-8 animate-pulse">
          <div className="h-4 bg-background rounded-sm w-48 mb-4" />
          <div className="space-y-3">
            {[0, 1, 2].map((i) => <div key={i} className="h-10 bg-background rounded-sm" />)}
          </div>
        </div>
      ) : error ? (
        <div className="bg-error/5 border border-error/20 rounded-spa p-4 flex items-center space-x-3">
          <Icon name="AlertCircle" size={18} className="text-error shrink-0" />
          <p className="font-body text-sm text-error">{error}</p>
          <Button variant="ghost" size="sm" className="ml-auto" onClick={loadData}>Retry</Button>
        </div>
      ) : (
        <div className="bg-surface rounded-spa-lg border border-border overflow-hidden">
          {shown.length === 0 ? (
            <div className="text-center py-12">
              <Icon name="History" size={32} className="text-text-tertiary mx-auto mb-3" />
              <p className="font-body font-body-medium text-sm text-text-secondary">No messages match these filters</p>
            </div>
          ) : (
            <>
              <BulkBar sel={sel} tableRef={tableRef} name="messages" />
              <Table ref={tableRef} {...sel.props} aria-label="Message log" size="sm" containerClassName={shown.length > 10 ? 'max-h-[640px] overflow-y-auto' : ''}>
                <TableHeader>
                    {selectColumn("sticky top-0 z-sticky-filter")}
                    <TableColumn id="c1" isRowHeader className="sticky top-0 z-sticky-filter">Customer</TableColumn>
                    <TableColumn id="c2" className="sticky top-0 z-sticky-filter">Trigger</TableColumn>
                    <TableColumn id="c3" className="sticky top-0 z-sticky-filter">Channel</TableColumn>
                    <TableColumn id="c4" className="sticky top-0 z-sticky-filter">Subject / Body</TableColumn>
                    <TableColumn id="c5" className="sticky top-0 z-sticky-filter">Sent</TableColumn>
                    <TableColumn id="c6" className="sticky top-0 z-sticky-filter text-end">Status</TableColumn>
                </TableHeader>
                <TableBody>
                  {paged.pageRows.map((m) => (
                    <TableRow key={m.id} id={String(m.id)}>
                      {selectCell(m.customer?.full_name || 'message')}
                      <TableCell>
                        <span className="font-body font-body-medium text-xs text-text-primary">{m.customer?.full_name || '—'}</span>
                      </TableCell>
                      <TableCell>
                        <span className="font-body font-body-normal text-xs text-text-secondary">{m.rule?.trigger_type || 'manual'}</span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <span className="font-body font-body-normal text-xs text-text-secondary capitalize">{m.channel}</span>
                      </TableCell>
                      <TableCell className="max-w-xs">
                        <span className="font-body font-body-normal text-xs text-text-secondary truncate block">
                          {m.subject || htmlToText(m.body)}
                        </span>
                        {m.error && <span className="font-caption text-[10px] text-error block mt-0.5">{m.error}</span>}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <span className="font-caption text-caption-2-regular text-text-tertiary">{formatDateTime(m.sent_at)}</span>
                      </TableCell>
                      <TableCell className="text-end whitespace-nowrap">
                        <span className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[9px] font-caption font-caption-medium capitalize ${STATUS_PILL[m.status] || 'bg-black/5 text-text-secondary'}`}>
                          {m.status}
                        </span>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <ListFooter page={paged.page} pageCount={paged.pageCount} onPage={paged.setPage}>{shown.length.toLocaleString('en-US')} {shown.length === 1 ? 'message' : 'messages'}</ListFooter>
            </>
          )}
        </div>
      )}
    </div>
  );
};

export default MessageLogPanel;
