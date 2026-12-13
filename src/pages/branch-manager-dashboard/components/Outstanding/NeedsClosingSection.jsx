import { LinkButton } from 'components/base/buttons/link-button';
import { friendlyError } from '../../../../utils/friendlyError';
import React, { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { useNavigate, useParams, useSearchParams, useLocation } from 'react-router-dom';
import Icon from '../../../../components/AppIcon';
import Button from 'components/ui/Button';
import { getNeedsClosing } from '../../../../services/api';
import { daysSinceNepal } from '../Reports/moneyOwedView';
import { staffWord } from '../../../../utils/industryTerms';
import { teamMemberWord } from '../../../../utils/industryTerms';
import Tooltip from 'components/ui/Tooltip';
import { useRowSelection, selectColumn, selectCell, actionColumn, actionCell, RowMenu, BulkBar } from 'components/ui/TableKit';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';

const npr = (n) => `NPR ${Number(n || 0).toLocaleString('en-IN')}`;
const fmtDate = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

// Past bookings still Pending/Confirmed: the visit happened (or didn't) but was never closed, so nothing is owed yet. Listed separately
// from Outstanding so the due figures stay honest. Also shows the (grey, collapsed) total of upcoming unpaid bookings, which is not owed.
// Same cell styles as the Money owed table, used in collapsible (Reports) mode.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const shortDay = (iso) => { const [, m, d] = iso.split('-').map(Number); return `${d} ${MONTHS[m - 1]}`; };
const daysAgo = (iso) => { const n = daysSinceNepal(iso); return n === 0 ? 'today' : `${n} d ago`; };
const Sm = ({ children }) => <span className="block text-caption-2-regular text-text-tertiary">{children}</span>;

// `collapsible` (Money owed report): a collapsed summary card that expands to a paged list. Deep links (?section=needs-closing or
// #needs-closing) open it expanded. Without the prop the section renders the full list inline, as before.
// `therapistId` (+ `therapistName`, `onShowAll`) narrows the list to one therapist's bookings, with a chip to drop the filter.
const NeedsClosingSection = ({ branchId, from, to, collapsible = false, therapistId = null, therapistName = '', onShowAll = null }) => {
  const navigate = useNavigate();
  const { orgSlug } = useParams();
  const [searchParams] = useSearchParams();
  const { hash } = useLocation();
  const sectionRef = useRef(null);
  const deepLinked = searchParams.get('section') === 'needs-closing' || hash === '#needs-closing';
  const [expanded, setExpanded] = useState(deepLinked);
  const [raw, setRaw] = useState(null);
  const [error, setError] = useState(null);
  const [showUpcoming, setShowUpcoming] = useState(false);

  const load = useCallback(async () => {
    const { data: d, error: err } = await getNeedsClosing({ branchId, from, to });
    if (err) setError(friendlyError(err, 'Could not load bookings that need closing.')); else { setError(null); setRaw(d); }
  }, [branchId, from, to]);
  useEffect(() => { load(); }, [load]);

  const data = useMemo(() => {
    if (!raw || !therapistId) return raw;
    const unclosed = raw.unclosed.filter((b) => (b.therapistIds || []).includes(therapistId));
    return { ...raw, unclosed, unclosedAtStake: unclosed.reduce((n, b) => n + (b.atStake || 0), 0) };
  }, [raw, therapistId]);
  const filterChip = therapistId && onShowAll
    ? <p className="text-xs text-text-secondary"><span className="rounded-full bg-primary/10 text-primary px-2 py-0.5 font-medium">Showing {therapistName || `this ${staffWord()}`} only</span> <LinkButton type="button" onClick={onShowAll} className="ml-1" variant="primary" size="small">show all</LinkButton></p>
    : null;

  // Arriving with ?section=needs-closing (e.g. from the notice): scroll here once the section has rendered.
  useEffect(() => {
    if (deepLinked) setExpanded(true);
    if (data && deepLinked) sectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [data, deepLinked]); // eslint-disable-line react-hooks/exhaustive-deps

  const sel = useRowSelection(useMemo(() => (data?.unclosed || []).map((b) => String(b.bookingId)), [data]));
  const tableRef = useRef(null);
  const lockedCount = data ? data.unclosed.filter((b) => b.isLocked).length : 0;

  if (error) return <p className="font-body text-sm text-error">{error}</p>;
  if (!data) return null;

  if (collapsible && !expanded) {
    return (
      <section id="needs-closing" ref={sectionRef} aria-label="Needs closing" className="scroll-mt-4">
        <div className="bg-surface border border-border rounded-spa-lg px-4 py-3 flex items-center justify-between gap-4">
          <div>
            <h3 className="font-heading font-heading-semibold text-base text-text-primary">
              Needs closing <span className="text-text-tertiary font-normal">· {data.unclosed.length}{data.unclosed.length > 0 ? ` · ${npr(data.unclosedAtStake)} at stake` : ''} · not owed yet</span>
            </h3>
            <p className="font-caption text-xs text-text-tertiary mt-0.5">
              {data.unclosed.length === 0 ? 'Every past booking is closed.' : 'Past bookings still Pending, Confirmed or In-Progress. Nothing is owed until they’re closed, so they’re not in the total.'}
            </p>
          </div>
          {data.unclosed.length > 0 && (
            <Button variant="ghost" size="sm" className="shrink-0" onClick={() => setExpanded(true)} aria-expanded={false}>Show list</Button>
          )}
        </div>
      </section>
    );
  }

  const rows = data.unclosed;

  return (
    <section id="needs-closing" ref={sectionRef} aria-label="Needs closing" className="space-y-3 pt-2 scroll-mt-4">
      <div>
        <h3 className="font-heading font-heading-semibold text-base text-text-primary">
          Needs closing {collapsible
            ? <span className="text-text-tertiary font-normal">· {data.unclosed.length} · {npr(data.unclosedAtStake)} at stake · not owed yet</span>
            : data.unclosed.length > 0 && <span className="text-text-tertiary font-normal">· {data.unclosed.length - lockedCount}{lockedCount > 0 ? ` + ${lockedCount} on closed days` : ''}</span>}
        </h3>
        <p className="font-caption text-xs text-text-tertiary mt-0.5">
          {collapsible
            ? 'Past bookings still Pending, Confirmed or In-Progress. Nothing is owed until they’re closed, so they’re not in the total.'
            : `Past bookings still Pending or Confirmed, and visits left In-Progress from an earlier day. Nothing extra is owed until they are closed (in-progress visits are already in Outstanding).${data.unclosed.length > 0 ? ` ${npr(data.unclosedAtStake)} at stake.` : ''}`}
        </p>
        {filterChip}
      </div>
      {data.unclosed.length === 0 ? (
        <p className="font-body text-sm text-text-tertiary">Every past booking is closed.</p>
      ) : (
        <div className="bg-surface rounded-spa-lg border border-border overflow-hidden">
          {collapsible ? (
            <><BulkBar sel={sel} tableRef={tableRef} name="needs-closing" />
            <Table ref={tableRef} {...sel.props} aria-label="Unclosed bookings" size="sm" containerClassName="max-h-[520px] overflow-auto">
              <TableHeader>
                {selectColumn('sticky top-0')}
                <TableColumn id="customer" isRowHeader className="sticky top-0">Customer</TableColumn>
                <TableColumn id="date" className="sticky top-0">Date</TableColumn>
                <TableColumn id="service" className="sticky top-0">Service · team member</TableColumn>
                <TableColumn id="stake" className="sticky top-0 text-end">At stake</TableColumn>
                {actionColumn('sticky top-0')}
              </TableHeader>
              <TableBody>
                {rows.map((b) => (
                  <TableRow key={b.bookingId} id={String(b.bookingId)}>
                    {selectCell(b.customerName)}
                    <TableCell className="whitespace-nowrap">{b.customerName}<Sm>{b.bookingNumber} · {b.stillInProgress ? 'Still in progress' : b.status}{b.isLocked ? ' · Closed day' : ''}</Sm></TableCell>
                    <TableCell className="whitespace-nowrap">{shortDay(b.date)}<Sm>{[b.startTime, daysAgo(b.date)].filter(Boolean).join(' · ')}</Sm></TableCell>
                    <TableCell className="max-w-[160px]"><Tooltip label={b.serviceName} className="contents"><span className="block truncate">{b.serviceName}</span></Tooltip><Sm>{b.therapistName || ''}</Sm></TableCell>
                    <TableCell className="text-end tabular-nums whitespace-nowrap">{b.stillInProgress ? <span className="text-text-tertiary">—</span> : Number(b.atStake || 0).toLocaleString('en-IN')}</TableCell>
                    {actionCell(<RowMenu label={b.customerName} items={[{ label: 'Open', icon: 'ArrowUpRight', onClick: () => navigate(`/${orgSlug}/bookings/${b.bookingId}`) }]} />)}
                  </TableRow>
                ))}
              </TableBody>
            </Table></>
          ) : (
            <><BulkBar sel={sel} tableRef={tableRef} name="needs-closing" />
            <Table ref={tableRef} {...sel.props} aria-label="Unclosed bookings" size="sm">
              <TableHeader>
                {selectColumn()}
                <TableColumn id="date" isRowHeader>Date</TableColumn>
                <TableColumn id="customer">Customer</TableColumn>
                <TableColumn id="service">Service</TableColumn>
                <TableColumn id="team">{teamMemberWord()}</TableColumn>
                <TableColumn id="stake" className="text-end">At stake</TableColumn>
                {actionColumn()}
              </TableHeader>
              <TableBody>
                {rows.map((b) => (
                  <TableRow key={b.bookingId} id={String(b.bookingId)}>
                    {selectCell(b.customerName)}
                    <TableCell className="whitespace-nowrap">{fmtDate(b.date)}{b.startTime ? <span className="text-text-tertiary"> · {b.startTime}</span> : null}</TableCell>
                    <TableCell>{b.customerName}<span className="block text-xs text-text-tertiary">{b.bookingNumber} · {b.stillInProgress ? 'Still in progress' : b.status}{b.isLocked ? ' · Closed day: can’t be changed' : ''}</span></TableCell>
                    <TableCell>{b.serviceName}</TableCell>
                    <TableCell>{b.therapistName}</TableCell>
                    <TableCell className="text-end tabular-nums whitespace-nowrap">{b.stillInProgress ? <span className="text-text-tertiary">—</span> : npr(b.atStake)}</TableCell>
                    {actionCell(<RowMenu label={b.customerName} items={[{ label: 'Open', icon: 'ArrowUpRight', onClick: () => navigate(`/${orgSlug}/bookings/${b.bookingId}`) }]} />)}
                  </TableRow>
                ))}
              </TableBody>
            </Table></>
          )}
        </div>
      )}
      {collapsible && data.unclosed.length > 0 && (
        <div className="flex items-center gap-4 text-sm">
          <LinkButton type="button" onClick={() => { setExpanded(false); }} variant="secondary" size="small">Hide list</LinkButton>
        </div>
      )}
      <div>
        <Button variant="ghost" size="xs" onClick={() => setShowUpcoming((o) => !o)} aria-expanded={showUpcoming} icon={<Icon name={showUpcoming ? 'ChevronDown' : 'ChevronRight'} />}>
          Upcoming (not owed)
        </Button>
        {showUpcoming && (
          <p className="text-xs text-text-tertiary mt-1.5 pl-5">{data.upcomingCount === 0 ? 'No upcoming bookings have an unpaid balance.' : `${npr(data.upcoming)} across ${data.upcomingCount} upcoming booking${data.upcomingCount === 1 ? '' : 's'}. This is not owed until the visit happens.`}</p>
        )}
      </div>
    </section>
  );
};

export default NeedsClosingSection;
