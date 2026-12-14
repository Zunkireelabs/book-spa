import React from 'react';
import Icon from '../AppIcon';
import { StaffIcon } from '../GenderAvatars';
import { formatClockTime, formatClockRange } from '../../utils/clockTime';
import { useUse24h } from '../../hooks/useUse24h';
import Tooltip from 'components/ui/Tooltip';
import NumberField from './NumberField';
import { getBookingStatusColors } from '../../utils/bookingStatusColors';
import SideMenu, { MENU_DIVIDER } from './SideMenu';
import { Checkbox as BoardCheckbox } from 'components/base/checkbox/checkbox';
import Button from './Button';

// ZNLY-402 piece 4 / ZNLY-435: the constant "This booking" card of the booking panel: every booking, every org (1 service = a card with 1 row).
// Pure display: the numbers come from utils/bookingBlock.js, the actions from the panel. Words (U1): "booking" and "services" only.
//   mode 'full'  : Details = the home. Every service with its own Start / Done / Remove, total, paid state.
//   mode 'strip' : Staff / Discount / Payment. A compact list (header only on a phone until opened).
// Clicking a service row switches the panel to that service (onSelect); the opened one is marked.

const npr = (n) => `NPR ${Number(n || 0).toLocaleString('en-IN')}`;
const CHIP = {
  pending: ['Waiting', 'bg-warning/10 text-warning'],
  confirmed: ['Booked', 'bg-success/10 text-success'],
  'in-progress': ['Started', 'bg-primary/10 text-primary'],
  completed: ['Completed', 'bg-background-secondary-default text-text-tertiary'],
  cancelled: ['Cancelled', 'bg-error/10 text-error'],
  'no show': ['No show', 'bg-background-secondary-default text-text-tertiary'],
};
// The status chip uses the calendar's own status colours (utils/bookingStatusColors): Waiting amber, Booked blue, Started pink, Completed green.
const STATUS_KEY = { pending: 'Pending', confirmed: 'Confirmed', 'in-progress': 'In-Progress', completed: 'Completed', cancelled: 'Cancelled', 'no show': 'No Show' };
const chipStyle = (status) => { const c = getBookingStatusColors(STATUS_KEY[status]); return { backgroundColor: c.fill, color: c.text }; };

export const waitingNote = (n) => `${n} service${n === 1 ? ' is' : 's are'} waiting for confirmation: confirm ${n === 1 ? 'it' : 'them'} to include ${n === 1 ? 'it' : 'them'} in the payment.`;

const Chip = ({ status }) => {
  const [label] = CHIP[status] || [status];
  return <span style={chipStyle(status)} className="inline-flex items-center px-2 py-0.5 rounded-full text-caption-2-medium shrink-0">{label}</span>;
};

// One status chip per service, in its own fixed column so every row lines up.
const wordChipOf = (r, lock) => {
  const word = r.paymentStatus === 'paid' ? 'Paid' : (CHIP[r.status] || [r.status])[0];
  return (
    <span style={r.paymentStatus === 'paid' ? undefined : chipStyle(r.status)} className={`inline-flex items-center gap-1 shrink-0 px-2 py-0.5 rounded-full text-caption-2-medium ${r.paymentStatus === 'paid' ? 'bg-success/10 text-success' : ''}`} data-row-locked={lock === word ? true : undefined}>{lock === word && <Icon name="Lock" size={11} />}{word}</span>
  );
};

// Row text, top to bottom: the service time, the service name, then the staff name (+ room, + status word on a 2+ service booking).
const RowMain = ({ r, compact, use24h, chip, lock, own, tail }) => {
  const word = r.paymentStatus === 'paid' ? 'Paid' : (CHIP[r.status] || [r.status])[0];
  const time = r.start ? (compact ? formatClockTime(r.start, use24h) : formatClockRange(r.start, r.end, use24h)) : '';
  // `own`: 2+ services, each carries its own start–end and length (the card header then shows the date only).
  const ownTime = own && time ? `${time}${r.minutes ? ` · ${r.minutes} min` : ''}` : '';
  const staffName = r.staff.length ? r.staff.join(', ') : '';
  return (
  <div className="flex-1 min-w-0">
    {time && compact && <p className="text-caption-1-medium text-text-secondary truncate tabular-nums">{time}{r.minutes ? ` · ${r.minutes} min` : ''}</p>}
    <div className="flex items-center gap-2 min-w-0">
      <p className={`text-body-medium font-medium truncate ${r.dead ? 'line-through text-text-tertiary' : 'text-text-primary'}`}>{r.name}</p>
      {chip}
    </div>
    {ownTime ? (
      <p className="flex items-center gap-2 min-w-0 text-caption-1-medium text-text-secondary tabular-nums">
        <span className="shrink-0">{ownTime}</span>
        {staffName && <span className="inline-flex items-center gap-1 min-w-0 font-semibold"><StaffIcon size={16} /><span className="truncate">{staffName}</span></span>}
        {r.room && <span className="truncate font-medium text-text-tertiary">· {r.room}</span>}
        {tail}
      </p>
    ) : (staffName || r.room) && (
      <p className="mt-0.5 flex items-center gap-1.5 text-body-medium font-semibold text-text-secondary min-w-0">
        {staffName && <span className="inline-flex items-center gap-1.5 min-w-0"><StaffIcon size={18} /><span className="truncate">{staffName}</span></span>}
        {r.room && <span className="truncate font-medium text-text-tertiary">· {r.room}</span>}
      </p>
    )}
  </div>
  );
};

// "Done" / "Paid" / the lock reason: one small chip on the staff-name line (not under the row). Hidden when the status word already says it.
const lockTail = (r, acts, showWord) => {
  if (!acts?.lock || (showWord && /^(Done|Paid|Started|Completed)$/.test(acts.lock))) return null; // the status chip already says it
  const paid = acts.lock === 'Paid';
  return <span className={`inline-flex items-center gap-1 shrink-0 text-caption-1-medium ${paid ? 'rounded-full bg-success/10 text-success px-2 py-0.5' : 'text-text-secondary'}`} data-row-locked><Icon name={paid ? 'CheckCircle' : 'Lock'} size={12} />{acts.lock}</span>;
};

// The ONE next step of a service, as a button beside its ⋮: Confirm (waiting) -> Start (booked) -> Done (started). A finished service shows none.
const STEP_COL = 'shrink-0 w-9 sm:w-[88px] flex justify-end'; // one fixed column so the buttons and prices line up on every row
// Two fixed slots so every row lines up: [Confirm | Start | Stop] then [Mark completed]. Mark completed is greyed until the service is started.
const STEP_W = 'w-[76px]';
const RowStep = ({ acts, busy, name }) => {
  const first = acts?.confirm ? ['Confirm', acts.confirm, 'Check']
    : acts?.start ? ['Start', acts.start, 'Play']
    : acts?.done && acts?.stop ? ['Stop', acts.stop, 'Square']
    : null;
  const finish = acts?.done || null;
  if (!first && !finish) return <span className={`${STEP_W} shrink-0`} aria-hidden />; // keeps the price column in line on rows with no step
  const btn = ([label, a, icon]) => (
    <Tooltip label={a.reason || (label === 'Stop' ? 'Stop (back to Booked)' : label === 'Done' ? 'Mark completed' : `${label} service`)} className="contents">
      <Button variant="ghost" size="sm" iconOnly iconName={icon} disabled={a.disabled || busy} onClick={a.run} aria-label={`${label === 'Done' ? 'Mark completed' : label} ${name}`} />
    </Tooltip>
  );
  return (
    <span className={`${STEP_W} shrink-0 flex items-center justify-between`}>
      <span className="w-9 flex justify-center">{first && btn(first)}</span>
      <span className="w-9 flex justify-center">{finish && btn(['Done', finish, 'CheckCircle'])}</span>
    </span>
  );
};

// The ⋮ on a service row: one white popover with every action for THAT service (start / confirm / done, Edit, length, remove). Edit opens the form for this service only. Discount is checkout-only.
// Price on a row's ⋮: type the new price, Save. Replaces the service's price for this booking (the discount stays on top).
const PriceEdit = ({ r, price }) => {
  const [v, setV] = React.useState(String(price.value ?? ''));
  return (
    <div className="px-2 py-1 space-y-1" data-price-controls>
      <div className="flex items-center gap-2">
        <Icon name="Banknote" size={18} className="text-text-tertiary shrink-0" />
        <span className="text-body-medium font-medium text-text-primary">Price</span>
        <div className="w-28 ml-auto"><NumberField min="0" step="50" value={v} onChange={(e) => setV(e.target.value)} aria-label={`Price of ${r.name} in NPR`} /></div>
        <Button size="sm" disabled={price.busy || v === ''} loading={price.busy} onClick={() => price.save(v)} aria-label={`Save price of ${r.name}`}>Save</Button>
      </div>
      {price.error && <p role="alert" className="text-caption-1-medium text-error">{price.error}</p>}
    </div>
  );
};

const RowMenu = ({ r, acts, len, busy, price }) => {
  return (
    <SideMenu label={`Actions for ${r.name}`}>{(close) => {
      const run = (fn) => () => { close(); fn(); };
      return (<>
          {acts.lock && <p className="flex items-center gap-2 px-2 py-1.5 text-caption-1-medium text-text-secondary" data-row-locked><Icon name="Lock" size={12} />{acts.lock}</p>}
          {acts.edit && <Button variant="ghost" size="sm" fullWidth role="menuitem" onClick={run(acts.edit.run)} className="justify-start gap-2"><Icon name="Pencil" size={18} />Edit</Button>}
          {len && (
            <div className="flex items-center gap-2 px-2 py-1" data-length-controls>
              <Icon name="Timer" size={18} className="text-text-tertiary" />
              <span className="flex-1 text-body-medium font-medium text-text-primary">Length <span className="text-text-secondary tabular-nums" data-length-line>{len.minutes} min{len.extra > 0 ? ` (+${len.extra})` : ''}</span></span>
              <Button variant="secondary" size="sm" disabled={len.busy || len.extra === 0} onClick={() => len.change(-5)} aria-label={`5 minutes shorter for ${r.name}`} className="min-w-10">−5</Button>
              <Button variant="secondary" size="sm" disabled={len.busy} onClick={() => len.change(5)} aria-label={`5 minutes longer for ${r.name}`} className="min-w-10">+5</Button>
            </div>
          )}
          {price && <PriceEdit r={r} price={price} />}
          {len?.error && <p role="alert" className="px-3 pb-1 text-caption-1-medium text-error">{len.error}</p>}
          {acts.remove && <>{MENU_DIVIDER}<Tooltip label={acts.remove.reason || undefined} className="contents"><Button variant="ghost" size="sm" fullWidth role="menuitem" disabled={acts.remove.disabled} onClick={run(acts.remove.run)} className="justify-start gap-2"><Icon name="Trash2" size={18} className="text-error" /><span className="text-error">Remove service</span></Button></Tooltip></>}
      </>);
    }}</SideMenu>
  );
};

const Bar = ({ cls }) => <div className={`bg-background-secondary-default rounded-sm ${cls}`} />;
const BlockSkeleton = ({ dateLabel }) => (
  <section className="rounded-xl border border-border bg-surface mb-5 animate-pulse" data-booking-block data-loading="true" aria-busy="true" aria-label="This booking">
    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-3 min-h-11 py-1.5 border-b border-border">
      <span className="text-caption-2-medium uppercase tracking-wider text-text-tertiary">This booking</span>
      {dateLabel && <span className="text-body-medium text-text-secondary">{dateLabel}</span>}
      <Bar cls="h-3.5 w-16" /><Bar cls="h-3.5 w-20" />
    </div>
    <div className="flex items-center gap-2 px-3 py-2.5">
      <div className="flex-1 min-w-0 space-y-1.5"><Bar cls="h-3.5 w-40" /><Bar cls="h-3 w-56" /></div>
      <Bar cls="h-3.5 w-16" /><div className="h-5 w-14 bg-background-secondary-default rounded-full" />
    </div>
    <div className="flex items-center gap-2 px-3 pb-2.5"><div className="h-8 w-14 bg-background-secondary-default rounded-xl" /></div>
  </section>
);

// Total, paid so far, to pay now, then the ONE Checkout button on its own line. Drawn under the list, or by the panel below More details (moneyBelow).
export const WaitingNote = ({ n }) => <p className="flex items-start gap-2 rounded-lg bg-warning/10 px-2.5 py-2 text-caption-1-medium text-warning" data-block-waiting><Icon name="Clock" size={14} className="mt-px shrink-0" /><span>{waitingNote(n)}</span></p>;
export const BookingMoney = ({ block, paidState, canViewPrices = true, earlier = 0, earlierRows = [], onViewEarlier, collect, compact = false, plain = false, hideWaiting = false, allDue = 0 }) => {
  const [showEarlier, setShowEarlier] = React.useState(false);
  if (!canViewPrices) return null;
  return (
    <div className={plain ? 'px-0.5 space-y-1.5' : compact ? 'rounded-2lg bg-background px-3 py-2.5 space-y-1.5' : 'px-0.5 space-y-2'} data-block-money>
      {block.discount > 0 && <div className="flex justify-between text-caption-1-medium text-text-secondary"><span>Includes a discount of</span><span className="tabular-nums">{npr(block.discount)}</span></div>}
      <div className="flex justify-between text-[17px] font-semibold text-text-primary"><span>Total</span><span className="tabular-nums">{npr(block.total)}</span></div>
      {block.paid > 0 && <div className="flex justify-between items-center text-caption-1-medium text-text-secondary"><span>Paid so far</span><span className="flex items-center gap-2"><span className="tabular-nums">{npr(block.paid)}</span>{compact && paidState && <span className={`px-2 py-0.5 rounded-full text-caption-2-medium ${paidState.cls}`}>{paidState.label}</span>}</span></div>}
      {!compact && <div className="flex justify-between items-center text-caption-1-medium">
        <span className="text-text-secondary text-body-medium">To pay now</span>
        <span className="flex items-center gap-2">
          <span className="tabular-nums font-medium text-text-primary text-body-medium">{npr(block.toPay)}</span>
          {paidState && <span className={`px-2 py-0.5 rounded-full text-caption-2-medium ${paidState.cls}`}>{paidState.label}</span>}
        </span>
      </div>}
      {earlier > 0 && (
        <>
          <Button variant="ghost" size="xs" fullWidth onClick={() => setShowEarlier((v) => !v)} aria-expanded={showEarlier} className="justify-between" data-block-earlier>
            <span className="text-warning">Earlier balance · {earlierRows.length} booking{earlierRows.length === 1 ? '' : 's'} {showEarlier ? '⌃' : '›'}</span><span className="tabular-nums text-warning">{npr(earlier)}</span>
          </Button>
          {showEarlier && (
            <div className="border border-border rounded-2lg divide-y divide-border overflow-hidden" data-earlier-list>
              {earlierRows.map((pb) => (
                <Button key={pb.bookingId} variant="ghost" size="sm" fullWidth disabled={!onViewEarlier} onClick={() => onViewEarlier?.(pb.bookingId)} className="justify-start gap-2 rounded-none">
                  <span className="flex-1 min-w-0 text-start text-text-primary truncate">{pb.serviceName} · #{pb.bookingNumber}</span>
                  <span className="tabular-nums text-warning">{npr(pb.amountDue)}</span>
                </Button>
              ))}
            </div>
          )}
        </>
      )}
      {allDue > block.toPay && <div className="flex justify-between text-body-medium font-semibold text-text-primary" data-block-all-due><span>All to pay now</span><span className="tabular-nums">{npr(allDue)}</span></div>}
      {block.waiting > 0 && !hideWaiting && <WaitingNote n={block.waiting} />}
      {collect && (
        <div className="pt-2">
          <Tooltip label={collect.reason || undefined} className="contents"><Button variant="primary" disabled={collect.disabled} onClick={collect.run} className="w-full h-11">{collect.label || 'Collect payment'}</Button></Tooltip>
          {collect.disabled && collect.reason && <p className="mt-1.5 text-caption-1-medium text-text-secondary">{collect.reason}</p>}
        </div>
      )}
    </div>
  );
};

const BookingServicesBlock = ({
  block,            // buildBookingBlock() result
  picked = null,    // Set of ticked service ids (the bulk button then acts on those only); with onPick = the tick boxes show on rows that have a next step
  onPick,
  alsoRows = null,  // display rows of the client's OTHER visits that day (any staff): listed under the table, clickable, never in the total
  mode = 'full',
  paidState,        // e.g. { label: 'Not paid yet', tone: 'warning' }: the same word the panel uses for money state
  canViewPrices = true,
  onSelect,         // (bookingId) => switch the panel to that service; undefined = rows are not clickable
  priceAction,      // (row) => null | { value, busy, error, save(newPrice) }: the Price field on a row's ⋮
  lengthAction,     // (row) => null | { minutes, extra, busy, error, change(delta) }: the −5 / +5 on a row (ZNLY-407; length only, the price stays)
  rowAction,        // (row) => { start?: {disabled, reason, run}, done?: {...}, remove?: {...} } for the full mode
  editNode,         // (row) => node | null: the inline edit form shown under that row
  busyId = null,
  use24h: use24hProp,
  dateLabel = '',
  bulk,             // { tone, text, label?, run?, disabled, reason } | null: the banner + the ONE black button that does the next step for every service
  timeLine = '',   // "3:45–4:05pm · 20 min": right side of the card header
  dateLine = '',    // "Wed 9 Dec · 12:00pm–2:35pm" (full mode); onChangeDate = its "Change"
  onChangeDate,
  onAddService,     // "Add service" link under the list
  addingNode,       // node shown in place of the link while the inline Add service list is open
  collect,          // { label?, disabled, reason, run } | null: the ONE main button of the money lines
  moneyBelow = false, // the panel draws <BookingMoney/> itself, below More details
  note,             // small hint under the list (Staff tab)
  earlierRows = [], // the unpaid earlier bookings behind `earlier`: tap the line to list them (ZNLY-403)
  onViewEarlier,
  allDue = 0,       // this booking's to-pay + the ticked earlier bookings (the Checkout button's number)
  earlier = 0,      // the client's balance from earlier bookings: shown under To pay, never added to it
  loading = false,  // rows not loaded yet: the pulse placeholder (never another layout)
}) => {
  const [use24hPref] = useUse24h();
  const use24h = use24hProp ?? use24hPref;
  if (loading) return <BlockSkeleton dateLabel={dateLabel} />;
  if (!block?.show) return null;
  // Staff / Discount / Payment: just ONE plain summary line (the tab body lists the services itself, with that tab's control on each row).
  if (mode === 'strip') {
    return (
      <section className="mb-4 rounded-xl border border-border bg-surface overflow-hidden" data-booking-block data-mode="strip" aria-label="This booking">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-3 min-h-10 py-1.5 bg-background-secondary-default border-b border-separator-border">
          <span className="text-caption-2-medium uppercase tracking-wider text-text-tertiary">This booking</span>
          {dateLabel && <span className="text-caption-1-medium text-text-secondary">{dateLabel}</span>}
          <span className="text-caption-1-medium text-text-secondary tabular-nums" data-block-count>{block.count} service{block.count === 1 ? '' : 's'}</span>
          {canViewPrices && <span className="ms-auto text-body-medium font-semibold text-text-primary tabular-nums" data-block-total>{npr(block.total)}</span>}
        </div>
        <ul className="divide-y divide-border">
          {block.rows.map((r) => (
            <li key={r.id} className={`flex items-center gap-2 px-3 py-2.5 ${r.id === block.openId && block.rows.length > 1 ? 'bg-accent-50 shadow-[inset_3px_0_0_var(--color-accent-500)]' : ''}`} data-block-row={r.id} data-open={r.id === block.openId ? 'true' : undefined}>
              <RowMain r={r} use24h={use24h} own />
              {canViewPrices && <span className={`text-body-medium tabular-nums shrink-0 ${r.dead ? 'line-through text-text-tertiary' : 'text-text-primary'}`}>{npr(r.final)}</span>}
            </li>
          ))}
        </ul>
      </section>
    );
  }
  const collapsed = false;
  // Tick boxes only where there is a choice: 2+ services that each have a next step.
  const tickable = mode === 'full' && !!onPick && block.rows.filter((x) => { const a = rowAction?.(x); return a && (a.confirm || a.start || a.done); }).length >= 2;
  // One list in time order: this booking's services and the client's other visits that day sit where they belong (the opened one is highlighted in place, it never jumps to the top).
  const listed = [...block.rows.map((r) => ({ r, own: true })), ...(mode === 'full' ? (alsoRows || []).map((r) => ({ r, own: false })) : [])]
    .sort((x, y) => (x.r.start || '').localeCompare(y.r.start || '') || (y.own - x.own));
  const renderOwn = (r) => {
            const here = r.id === block.openId;
            const acts = mode === 'full' && rowAction ? rowAction(r) : null;
            const len = mode === 'full' && lengthAction ? lengthAction(r) : null;
            const price = mode === 'full' && priceAction ? priceAction(r) : null;
            const clickable = !!onSelect && !here;
            const showWord = mode === 'full' && !r.dead; // each service says its own status beside it (the panel header no longer does)
            return (
              <li key={r.id} data-block-row={r.id} data-open={here ? 'true' : undefined} className={here && (block.rows.length > 1 || alsoRows?.length) ? 'bg-accent-50 shadow-[inset_3px_0_0_var(--color-accent-500)]' : ''}>
                <div className="flex items-center gap-2 px-3 py-2.5">
                  {tickable && (acts?.confirm || acts?.start || acts?.done
                    ? <BoardCheckbox size="md" aria-label={`Select ${r.name}`} isSelected={picked?.has(r.id) || false} onChange={() => onPick(r.id)} />
                    : <span className="w-4 shrink-0" aria-hidden />)}
                  <button type="button" disabled={!clickable} onClick={() => clickable && onSelect(r.id)}
                    aria-current={here ? 'true' : undefined}
                    className={`flex items-center gap-2 flex-1 min-w-0 text-left ${clickable ? 'cursor-pointer hover:opacity-80' : 'cursor-default'}`}>
                    <RowMain r={r} compact={mode === 'strip'} use24h={use24h} chip={showWord ? wordChipOf(r, acts?.lock) : null} lock={acts?.lock} own={mode === 'full'} tail={lockTail(r, acts, showWord)} />
                  </button>
                  <RowStep acts={acts} busy={busyId === r.id} name={r.name} />
                  {canViewPrices && <span className={`w-24 text-right text-body-medium tabular-nums shrink-0 ${r.dead ? 'line-through text-text-tertiary' : 'text-text-primary'}`}>{npr(r.final)}</span>}
                  {(mode !== 'full' || r.dead) && <Chip status={r.status} />}
                  {((acts && (acts.start || acts.done || acts.confirm || acts.remove)) || len || price) ? <RowMenu r={r} acts={acts || {}} len={len} price={price} busy={busyId === r.id} /> : <span className="w-9 shrink-0" aria-hidden />}
                </div>
                {editNode?.(r)}
              </li>
            );
            };
  const renderAlso = (r) => (
            <li key={r.id} data-block-row={r.id} data-also-today>
              <button type="button" disabled={!onSelect} onClick={() => onSelect?.(r.id)} className="flex items-center gap-2 w-full px-3 py-2.5 text-left cursor-pointer hover:opacity-80">
                {tickable && <span className="w-4 shrink-0" aria-hidden />}
                <RowMain r={r} use24h={use24h} own chip={r.dead ? null : wordChipOf(r)} />
                <span className={`${STEP_W} shrink-0`} aria-hidden />
                {canViewPrices && <span className="w-24 text-right text-body-medium tabular-nums shrink-0 text-text-primary">{npr(r.final)}</span>}
                <span className="w-9 shrink-0" aria-hidden />
              </button>
            </li>
  );
  return (
    <section className="space-y-3 mb-5" data-booking-block data-mode={mode} aria-label="This booking">
      {/* The next step for every service: a quiet line + a secondary button (Checkout is the view's one primary). No button = nothing to do here. */}
      {bulk?.run && (
        <div className="flex items-center gap-3" data-block-bulk data-tone={bulk.tone}>
          <span className="flex-1 min-w-0 text-body-regular text-text-secondary">{bulk.text}</span>
          <Tooltip label={bulk.reason || undefined} className="contents"><Button variant="secondary" size="small" iconName={bulk.label.startsWith('Confirm') ? 'Check' : bulk.label.startsWith('Start') ? 'Play' : 'CheckCircle'} disabled={bulk.disabled} onClick={bulk.run} className="shrink-0">{bulk.label}</Button></Tooltip>
        </div>
      )}
      {!collapsed && (
        <div className="rounded-xl border border-border-button-default bg-background-primary-default overflow-hidden" data-services-table>
        {dateLine && (
          <div className="flex items-center gap-2.5 px-3 h-11 border-b border-border text-body-medium" data-block-date>
            <Icon name="Calendar" size={16} className="text-text-secondary shrink-0" />
            <span className="font-medium text-text-primary truncate">{dateLine}</span>
            {timeLine && block.rows.length < 2 && <span className="ml-auto text-body-regular text-text-secondary tabular-nums whitespace-nowrap">{timeLine}</span>}
          </div>
        )}
        <div className="flex items-center h-9 px-3 bg-background-secondary-default border-b border-separator-border text-caption-1-medium text-text-tertiary" aria-hidden data-services-head>
          <span className="flex-1">Service</span>{canViewPrices && <span className="pr-[44px]">Price</span>}
        </div>
        <ul className="divide-y divide-border">
          {listed.map(({ r, own }) => (own ? renderOwn(r) : renderAlso(r)))}
        </ul>
        </div>
      )}
      {mode === 'full' && addingNode}
      {mode === 'full' && onAddService && !addingNode && (
        <Button variant="ghost" size="sm" iconName="Plus" onClick={onAddService} className="self-start">Add service</Button>
      )}
      {mode === 'full' && !moneyBelow && <BookingMoney block={block} paidState={paidState} canViewPrices={canViewPrices} earlier={earlier} earlierRows={earlierRows} onViewEarlier={onViewEarlier} collect={collect} allDue={allDue} />}
    </section>
  );
};

export default BookingServicesBlock;
