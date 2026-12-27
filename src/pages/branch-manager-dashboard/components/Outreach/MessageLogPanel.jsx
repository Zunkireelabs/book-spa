import { friendlyError } from '../../../../utils/friendlyError';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../../../../components/AppIcon';
import { FilterChip } from '../../../../components/ui/ListToolbarKit';
import ScrollRow from '../../../../components/ui/ScrollRow';
import { htmlToText } from '../../../../utils/htmlToText';
import { fetchOutreachMessages, fetchOutreachAnalytics } from '../../../../services/api';
import { formatStampNow } from '../../../../utils/clockTime';
import { nepalToday } from '../../../../utils/nepalTime';
import { rangeFor } from '../../../../services/membershipsView';
import { SearchBox, ListTotal, usePaged, ListFooter, RangeMenu, StatusPill, EmptyBlock, ErrorBlock, useMinWidth, useSlashFocus, useStickyBlock, stickyThClass, CARD_TOP, CARD_BODY, CardBottom } from '../Area/listKit';
import { Skeleton } from 'components/base/skeleton/skeleton';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';
import { useRowSelection, selectColumn, selectCell, BulkBar } from 'components/ui/TableKit';

function formatDateTime(d) {
  if (!d) return '—';
  return formatStampNow(d);
}

const STICKY_TOP = -12; // the page scroller has 12px top padding; pin flush under the tabs

const NEUTRAL = { dot: 'var(--color-foreground-icon-tertiary)', pill: 'bg-background-tertiary-default text-text-secondary' };
const ACCENT = { dot: 'var(--color-primary)', pill: 'bg-primary/10 text-primary' };
const SUCCESS = { dot: 'var(--color-success)', pill: 'bg-success/10 text-success' };
const STATUS = {
  queued: { label: 'Queued', ...NEUTRAL },
  review: { label: 'Review', dot: 'var(--color-warning)', pill: 'bg-warning/10 text-warning' },
  approved: { label: 'Approved', ...ACCENT },
  sending: { label: 'Sending', ...ACCENT },
  sent: { label: 'Sent', ...SUCCESS },
  delivered: { label: 'Delivered', ...SUCCESS },
  failed: { label: 'Failed', dot: 'var(--color-error)', pill: 'bg-error/10 text-error' },
  cancelled: { label: 'Cancelled', ...NEUTRAL },
};
const STATUS_OPTIONS = Object.entries(STATUS).map(([id, s]) => ({ id, label: s.label }));

const CHANNEL_OPTIONS = [
  { id: 'email', label: 'Email' },
  { id: 'sms', label: 'SMS' },
  { id: 'whatsapp', label: 'WhatsApp' },
];

const SUMMARY_CARDS = [
  { key: 'total', label: 'Total (30d)', icon: 'Send' },
  { key: 'sent', label: 'Sent', icon: 'CheckCircle2', color: 'text-success' },
  { key: 'review', label: 'In review', icon: 'Clock', color: 'text-warning' },
  { key: 'failed', label: 'Failed', icon: 'AlertCircle', color: 'text-error' },
];

// Filterable send log + a lightweight 30-day analytics summary from
// fetchOutreachAnalytics(). Toolbar and table = the shared list look (Vouchers → Activity).
const MessageLogPanel = () => {
  const [messages, setMessages] = useState([]);
  const [analytics, setAnalytics] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [status, setStatus] = useState('');
  const [channel, setChannel] = useState('');
  const [range, setRange] = useState({ id: 'all', from: '', to: '' }); // 'all' = no date filter
  const { from: dateFrom, to: dateTo } = range;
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

  const isSm = useMinWidth(640);
  const today = nepalToday();
  const searchRef = useRef(null);
  useSlashFocus(searchRef);
  const { blockRef, blockH, sentinelRef, stuck } = useStickyBlock(STICKY_TOP);
  const th = `${stickyThClass(stuck)} top-(--th-top)`;
  const anyFilter = !!(q || status || channel || range.id !== 'all');
  const clearFilters = () => { setQ(''); setStatus(''); setChannel(''); setRange({ id: 'all', from: '', to: '' }); };

  const rangeMenu = <RangeMenu id={range.id} from={dateFrom || today} to={dateTo || today} today={today}
    onPick={(id, from, to) => setRange(id === 'all' ? { id, from: '', to: '' } : id === 'custom' ? { id, from, to } : { id, ...rangeFor(id, today) })} />;
  const chips = (
    <>
      <FilterChip label="Status" value={status} options={STATUS_OPTIONS} onChange={setStatus} selectedLabel={STATUS[status]?.label} />
      <FilterChip label="Channel" value={channel} options={CHANNEL_OPTIONS} onChange={setChannel} selectedLabel={CHANNEL_OPTIONS.find((o) => o.id === channel)?.label} />
    </>
  );
  const searchBox = <SearchBox ref={searchRef} value={q} onChange={setQ} placeholder="Search customer, trigger, subject" ariaLabel="Search messages" className="w-full sm:min-w-[200px] sm:max-w-[300px] sm:flex-1" />;

  return (
    <div>
      {/* Last 30 days, whatever the filters below say */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
        {SUMMARY_CARDS.map((c) => (
          <div key={c.key} className="rounded-2xl bg-background-secondary-default p-4">
            <span className="flex size-8 items-center justify-center rounded-lg bg-background-primary-default">
              <Icon name={c.icon} size={18} className={c.color || 'text-foreground-icon-secondary'} />
            </span>
            <p className="mt-3 text-body-2-medium text-text-secondary">{c.label}</p>
            <p className="mt-0.5 text-title-1-semibold tabular-nums text-text-primary">{summaryValues[c.key]}</p>
          </div>
        ))}
      </div>

      <div ref={sentinelRef} aria-hidden="true" className="h-px" />
      <div ref={blockRef} className={`sticky z-sticky-filter bg-surface ${CARD_TOP}`} style={{ top: STICKY_TOP }}>
        <div className="flex flex-wrap items-center gap-2.5 pt-[18px] pb-2">
          <ListTotal count={loading || error ? null : shown.length} noun={shown.length === 1 ? 'message' : 'messages'} />
          {isSm && rangeMenu}
          {isSm && <div className="flex flex-wrap items-center gap-2.5 sm:flex-1 sm:min-w-0 sm:justify-end">{chips}{searchBox}</div>}
        </div>
      </div>
      {!isSm && <ScrollRow className="pb-2 px-3" wrapperClassName="py-0 border-x border-border" search={searchBox}>{rangeMenu}{chips}</ScrollRow>}

      <div className={CARD_BODY} style={{ '--th-top': `${STICKY_TOP + blockH - 6}px` }}>{/* 6px under the toolbar: no see-through seam */}
        {error ? <div className="px-3"><ErrorBlock error={error} onRetry={loadData} /></div> : loading ? (
          <div className="p-3 space-y-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
        ) : shown.length === 0 ? (
          <EmptyBlock icon="History" title={anyFilter ? 'No messages match these filters' : 'No messages yet'}
            hint={anyFilter ? 'Try a different search or clear a filter.' : 'Messages sent to your customers show up here.'}
            action={anyFilter ? { label: 'Clear filters', run: clearFilters } : null} />
        ) : (
          <>
            <BulkBar sel={sel} tableRef={tableRef} name="messages" />
            <Table ref={tableRef} {...sel.props} aria-label="Message log" size="sm" containerClassName="overflow-visible max-sm:overflow-x-auto" className="max-sm:min-w-[720px]">
              <TableHeader>
                {selectColumn(th)}
                <TableColumn id="c1" isRowHeader className={th}>Customer</TableColumn>
                <TableColumn id="c2" className={th}>Trigger</TableColumn>
                <TableColumn id="c3" className={th}>Channel</TableColumn>
                <TableColumn id="c4" className={th}>Subject / Body</TableColumn>
                <TableColumn id="c5" className={th}>Sent</TableColumn>
                <TableColumn id="c6" className={`${th} text-end`}>Status</TableColumn>
              </TableHeader>
              <TableBody>
                {paged.pageRows.map((m) => (
                  <TableRow key={m.id} id={String(m.id)}>
                    {selectCell(m.customer?.full_name || 'message')}
                    <TableCell className="text-text-primary">{m.customer?.full_name || '—'}</TableCell>
                    <TableCell className="text-text-secondary">{m.rule?.trigger_type || 'manual'}</TableCell>
                    <TableCell className="whitespace-nowrap text-text-secondary">{CHANNEL_OPTIONS.find((o) => o.id === m.channel)?.label || m.channel}</TableCell>
                    <TableCell className="max-w-xs text-text-secondary">
                      <span className="block truncate">{m.subject || htmlToText(m.body)}</span>
                      {m.error && <span className="mt-0.5 block text-caption-1-regular text-error">{m.error}</span>}
                    </TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums text-text-secondary">{formatDateTime(m.sent_at)}</TableCell>
                    <TableCell className="text-end whitespace-nowrap"><StatusPill status={m.status} config={STATUS} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </>
        )}
      </div>
      {!loading && !error && shown.length > 0
        ? <ListFooter page={paged.page} pageCount={paged.pageCount} onPage={paged.setPage} />
        : <CardBottom />}
    </div>
  );
};

export default MessageLogPanel;
