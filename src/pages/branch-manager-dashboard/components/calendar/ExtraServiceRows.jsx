import Button from 'components/ui/Button';
import { StaffIcon } from 'components/GenderAvatars';
import { LinkButton } from 'components/base/buttons/link-button';
import React, { useEffect } from 'react';
import useServicePickerData from '../../../../hooks/useServicePickerData';
import { useAvailabilityPrecheck } from '../../../../hooks/useAvailabilityPrecheck';
import { TimeField } from '../../../../components/ui/DateTimeRow';
import Icon from '../../../../components/AppIcon';
import ServicePickRow from '../../../../components/ui/ServicePickRow';
import StaffPickRow from '../../../../components/ui/StaffPickRow';
import StaffPicker from '../../../../components/ui/StaffPicker';
import RoomPickRow from '../../../../components/ui/RoomPickRow';
import ModalShell from '../../../../components/ui/ModalShell';
import EditLineSheet from '../../../../components/ui/EditLineSheet';
import { useAuth } from '../../../../contexts/AuthContext';
import { DropdownItem } from 'components/base/dropdown/dropdown';
import NumberField from '../../../../components/ui/NumberField';
import SideMenu, { MENU_DIVIDER } from '../../../../components/ui/SideMenu';
import { staffDayRanges, pickedRowStatusMulti, rangeLabel, ownRowBookings } from '../../../../utils/staffFit';
import { nepalNow } from '../../../../utils/customerDirectory';
import { formatNPR } from '../../../../services/bookingTransformers';
import { displayPrice } from '../../../../utils/serviceCatalog';
import { bookingTotal, newRow, minToClock, staffRowProblem } from './multiServiceRows';
import { formatClockNow } from '../../../../utils/clockTime';

// ZNLY-402 piece 3b: "+ Add another service" under the first Service / Staff rows of the New booking panel (Individual mode, org setting ON).
// Same pickers as the first row (ServicePickRow, StaffPickRow + StaffPicker). Each row: service, staff, start (defaults to when the previous service
// ends), duration + price, remove. Total and "N services" show only from 2 services. A refused row shows the plain reason on that row.
// One extra service. It runs the SAME live checks as a single booking (shift / break / leave / blocked / clash, from the availability rule and the day's
// bookings) for ITS OWN staff and time, and reports the reason upward, so Create stays off with the reason on THIS row (nothing is made before every row passes).
const ExtraRow = ({
  r, i, t, svc, patch, remove, problem, ownProblem, onProblem, errorRow, errorText, flashRow, editMode = false, errorStaff = false, isFirst = false, solo = false, first1 = null, confirm = null, tick = null, staffRing = '', flat = false,
  services, branchId, tiers = {}, canViewPrices, pickerPeople, dayBookings, dayOff, bookingDate, allowStaffOverlap, staffLabel, staffLabelPlural, branchHours, siblings = [], offset = 0, isLast = true, rooms = null, roomBookings = [],
}) => {
  const [open, setOpen] = React.useState(false);   // a finished service above the one being added folds to a summary (like the booked services); tap to edit
  const [snap, setSnap] = React.useState(null);   // the values when Edit opened: Cancel puts them back, Save changes keeps them
  const [editing, setEditing] = React.useState(false);   // wizard + rooms: tapping the folded card brings back Service / Staff / Room; it folds again once a room is picked (no Cancel / Save step)
  const edit = () => { if (!!confirm && !flat && rooms?.length > 0) { setEditing(true); return; } setSnap({ serviceId: r.serviceId, therapistId: r.therapistId, start: r.start, price: r.price ?? '' }); setOpen(true); };
  const [staffOpen, setStaffOpen] = React.useState(false);
  const { profile: viewer } = useAuth();
  const [priceSheet, setPriceSheet] = React.useState(false);   // a saved service's price is changed in the shared price popup (EditLineSheet), the same one the booking panel and checkout use
  const [priceSaved, setPriceSaved] = React.useState(false);
  const [priceDraft, setPriceDraft] = React.useState(null);   // a service not saved yet has no line to edit: Change price opens a small popup that sets this card's price
  const [roomPicked, setRoomPicked] = React.useState(false);   // the card stays open on its Room row until a room (or "Any available") is picked, then folds
  const [changeSig, setChangeSig] = React.useState(0);   // the ⋮ menu's Change service: opens this card's service picker
  const needsStaff = !svc || svc.requires_therapist !== false;
  const picked = r.therapistId ? [pickerPeople.find((p) => p.id === r.therapistId) || { id: r.therapistId, name: 'Selected' }] : [];
  const info = pickedRowStatusMulti(picked, {
    slot: dayBookings && svc ? { start: t.startMin, end: t.endMin > t.startMin ? t.endMin : t.startMin + 60 } : null,
    rangesById: dayBookings && bookingDate ? staffDayRanges(allowStaffOverlap ? [...dayBookings, ...ownRowBookings(siblings, bookingDate)] : dayBookings, { date: bookingDate }) : {}, // ON orgs: the booking's other rows count too (same person twice in one booking)
    offById: dayOff, date: bookingDate, today: nepalNow().today, busyOk: allowStaffOverlap,
  });
  const n = i + 1 + offset;   // the number shown: Service 1 is the panel's own service, extras follow
  const locked = r.locked || '';   // Edit booking: a started / done / paid service is shown read-only with the plain reason
  const pre = useAvailabilityPrecheck({ branchId, date: bookingDate, startTime: t.start, durationMin: svc?.duration_minutes || 0, therapistId: needsStaff ? r.therapistId : null, enabled: !!svc && !isFirst && !locked });   // Service 1's verdict is the panel's own card, never doubled here
  const text = locked ? '' : ownProblem || (pre.verdict ? `${pre.verdict.message}` : '') || info.problem || '';
  // A manager / admin may book anyway with a reason when the ONLY problem is an overridable availability verdict (same rule as a single booking).
  const overridable = !ownProblem && !info.problem && !!pre.verdict && pre.warn;
  useEffect(() => { if (!isFirst) onProblem(r.key, text, overridable); }, [text, overridable]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (!isFirst) onProblem(r.key, '', false); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const refused = (!isFirst || editMode) && errorRow === i;
  const shown = text || (refused ? errorText : '');
  // A refusal about THIS card's staff (busy / off shift / not in this branch) is shown by the staff row itself (never "Free" next to it), until the staff or time changes.
  // A refusal of a NEW booking that names no extra row is about Service 1 (the first card): it feeds the same rule, so its chip never says "Free" either.
  const refusedHere = refused || (isFirst && !editMode && errorRow == null && !!errorText);
  const staffText = staffRowProblem({ liveText: text, refused: refusedHere, errorStaff, hasStaff: !!(svc && needsStaff && r.therapistId), errorText });
  const hideChip = !!(staffText || locked || refusedHere);   // a refusal that is not about staff (day closed...) must not sit next to a green "Free"
  const staffShows = !!(svc && needsStaff && r.therapistId && staffText);   // the staff card itself carries the reason, so it never says "Free" next to it
  const dp = svc ? displayPrice(svc, tiers?.[svc.id]) : null;   // the same price the service list shows (a tiered service: its lowest tier, "from")
  const listPrice = dp ? dp.amount : null;
  const typedPrice = r.price !== '' && r.price != null && Number.isFinite(Number(r.price));
  const priceText = typedPrice ? formatNPR(Number(r.price)) : listPrice != null ? `${dp?.from ? 'from ' : ''}${formatNPR(listPrice)}` : '';
  const staffPicker = (close) => (
              <StaffPicker
 boxed
                people={pickerPeople} selectedIds={r.therapistId ? [r.therapistId] : []} max={1}
                onChange={(ids) => { patch(r.key, { therapistId: ids[0] || '', autoStaff: false }); close(); }}
                onNone={() => { patch(r.key, { therapistId: '' }); close(); }}
                noneLabel={`No ${staffLabel.toLowerCase()} · assign later`}
                header={{ title: `${staffLabel} for service ${n}`, sub: [svc?.name, rangeLabel(t.startMin, t.endMin)].filter(Boolean).join(' · ') }}
                staffLabel={staffLabel} staffLabelPlural={staffLabelPlural}
                slot={bookingDate ? { date: bookingDate, start: t.start, end: t.end } : null}
                serviceId={svc?.id} bookings={dayBookings} offById={dayOff}
              />
  );
  const staffPick = (
          <StaffPickRow
 inline={!flat}
            people={picked} max={1} statusLine={hideChip ? '' : info.statusLine} pill={hideChip ? null : info.pill} problem={staffText} note={hideChip ? '' : info.note}
            emptyLabel={svc ? `Pick ${staffLabel.toLowerCase()}` : 'Pick a service first'} disabled={!svc || !!locked} title={`${staffLabel} for service ${n}`}
            renderPicker={staffPicker}
          />
  );
  const pricePopup = priceDraft !== null && (
    <ModalShell sheet onClose={() => setPriceDraft(null)} className="sm:max-w-[380px] rounded-t-2xl sm:rounded-spa-lg" data-price-popup>
      <div className="space-y-3 p-5">
        <h2 className="text-[16px] font-semibold">Change price · {svc?.name}</h2>
        <NumberField min="0" step="50" value={priceDraft} aria-label={`Price of service ${n} in NPR`} onChange={(e) => setPriceDraft(e.target.value)} />
        {listPrice != null && <p className="text-caption-1-medium text-text-secondary">List price {formatNPR(listPrice)}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" size="sm" onClick={() => setPriceDraft(null)}>Cancel</Button>
          <Button size="sm" disabled={priceDraft === '' || !Number.isFinite(Number(priceDraft))} onClick={() => { patch(r.key, { price: Number(priceDraft) === listPrice ? '' : priceDraft }); setPriceDraft(null); }}>Apply</Button>
        </div>
      </div>
    </ModalShell>
  );
  const needRoom = rooms?.length > 0 && !!svc && !roomPicked && !r.roomId && !r.bookingId;
  if ((!isLast || ((!!confirm || flat) && !needRoom)) && !open && !editing && svc && !shown && !locked) {
    const who = picked[0]?.name;
    const roomName = (rooms || []).find((x) => x.id === r.roomId)?.name;
    const price = canViewPrices ? priceText : '';
    // The room chip opens the SAME room dropdown as the form's Room row (PickShell: popover on desktop, bottom sheet on phone), like the service picker.
    const roomChip = rooms?.length > 0 && (
      <RoomPickRow rooms={rooms} bookings={roomBookings} date={bookingDate} startTime={t.start} durationMin={svc.duration_minutes || 60} value={r.roomId || ''}
        onChange={(v) => patch(r.key, { roomId: v })} serviceName={svc.name} title={`Room for service ${n}`}
        renderTrigger={({ open, toggle, btnRef }) => (
          <button ref={btnRef} type="button" onClick={toggle} aria-haspopup="dialog" aria-expanded={open} aria-label={`Room for service ${n}: ${roomName || 'Any available'}`} className="flex min-w-0 items-center gap-1 font-semibold hover:text-text-primary"><Icon name="DoorOpen" size={14} className="shrink-0" /><span className="truncate">{roomName || 'Any room'}</span></button>
        )} />
    );
    return (
      <div className="rounded-2lg border border-border bg-surface px-3 py-2.5 space-y-2" data-qc-field={isFirst ? 'service' : `service-x${i - 1}`} data-service-folded>
      {/* Desktop: one row. Phone: name + status + price + menu on line 1, time + staff on line 2 (same as the booking panel rows). */}
      <div className="grid w-full grid-cols-[minmax(0,1fr)_auto_auto_auto] items-center gap-x-2 gap-y-0.5">
        <div className="contents">
        <button type="button" onClick={edit} aria-label={`Edit service ${n}`} className="contents text-left">
          {(!solo || offset > 0) && <p className="text-caption-1-medium text-text-secondary col-span-4">Service {n}</p>}
          <p className="min-w-0 truncate text-body-medium font-medium text-text-primary order-1">{svc.name}</p>
          {!needsStaff && <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-caption-1-medium text-text-secondary order-5 col-span-4">
            <span className="shrink-0 whitespace-nowrap tabular-nums">{rangeLabel(t.startMin, t.endMin)}</span>
            <span className="flex min-w-0 items-center gap-1 font-semibold"><StaffIcon size={14} className="shrink-0" /><span className="truncate">{who || 'Unassigned'}</span></span>
            {roomChip}
          </p>}
        </button>
        {needsStaff && (
          <div className="flex min-w-0 flex-nowrap items-center gap-x-2.5 gap-y-0.5 text-caption-1-medium text-text-secondary order-5 col-span-4">
            <span className="shrink-0 whitespace-nowrap tabular-nums">{rangeLabel(t.startMin, t.endMin)}</span>
            <button type="button" onClick={() => setStaffOpen((o) => !o)} aria-expanded={staffOpen} aria-label={`${staffLabel} for service ${n}: ${who || 'Unassigned'}`} className="flex min-w-0 items-center gap-1 font-semibold hover:text-text-primary"><StaffIcon size={14} className="shrink-0" /><span className="truncate">{who || 'Unassigned'}</span></button>
            {roomChip}
          </div>
        )}
        </div>
        <span className="flex items-center gap-1 order-2">{typeof confirm === 'function' ? confirm(r.key) : confirm}</span>
        {price && <span className="order-3 shrink-0 whitespace-nowrap text-right text-body-medium text-text-primary tabular-nums">{price}</span>}
        <span className="block order-4"><SideMenu label={`Actions for service ${n}`}>{(close) => (<>
          <DropdownItem onSelect={() => { close(); edit(); }}><Icon name="Pencil" size={18} className="text-text-tertiary" />Edit</DropdownItem>
          <DropdownItem onSelect={() => { close(); edit(); setChangeSig((v) => v + 1); }}><Icon name="ArrowLeftRight" size={18} className="text-text-tertiary" />Change service</DropdownItem>
          {canViewPrices && !locked && <DropdownItem onSelect={() => { close(); if (r.bookingId) setPriceSheet(true); else setPriceDraft(typedPrice ? String(r.price) : listPrice != null ? String(listPrice) : ''); }}><Icon name="Tag" size={18} className="text-text-tertiary" />Change price</DropdownItem>}
          {(!solo || flat || !editMode) && <>{MENU_DIVIDER}
          <DropdownItem onSelect={() => { close(); remove(r.key); }} className="text-error"><Icon name="Trash2" size={18} />Remove service</DropdownItem></>}
        </>)}</SideMenu></span>
      </div>
      {needsStaff && staffOpen && <div className="border-t border-border pt-2">{staffPicker(() => setStaffOpen(false))}</div>}
      {priceSheet && <EditLineSheet priceOnly bookingId={r.bookingId} role={viewer?.role} onClose={() => setPriceSheet(false)} onSaved={() => { setPriceSheet(false); setPriceSaved(true); }} />}
      {pricePopup}
      </div>
    );
  }
  return (
    <div data-qc-field={isFirst ? 'service' : `service-x${i - 1}`} data-row-problem={shown ? 'true' : undefined} className={flat && solo ? 'space-y-3' : `rounded-2xl border ${locked ? 'bg-gray-100 opacity-90' : 'bg-surface shadow-spa-resting'} p-4 space-y-3 ${!shown || staffShows ? 'border-border' /* the staff row below carries a staff clash: one signal, not a red card too */ : overridable ? 'border-amber-300 ring-2 ring-amber-200' : 'border-error ring-2 ring-error/20'}`}>
      {locked && solo && <p className="flex items-center gap-1 text-caption-1-medium text-text-secondary" data-row-locked><Icon name="Lock" size={12} /> {locked}</p>}
      {(!solo || offset > 0) && (
        <div className="flex items-center justify-between">
          <p className="font-body font-body-medium text-body-medium text-text-primary">Service {n}</p>
          {locked ? <span className="inline-flex items-center gap-1 text-caption-1-medium text-text-secondary" data-row-locked><Icon name="Lock" size={12} /> {locked}</span> : solo ? null : (
          <SideMenu label={`Actions for service ${n}`}>{(close) => (<>
            <DropdownItem onSelect={() => { close(); setChangeSig((v) => v + 1); }}><Icon name="ArrowLeftRight" size={18} className="text-text-tertiary" />Change service</DropdownItem>
            {canViewPrices && !locked && svc && <DropdownItem onSelect={() => { close(); if (r.bookingId) setPriceSheet(true); else setPriceDraft(typedPrice ? String(r.price) : listPrice != null ? String(listPrice) : ''); }}><Icon name="Tag" size={18} className="text-text-tertiary" />Change price</DropdownItem>}
            {MENU_DIVIDER}
            <DropdownItem onSelect={() => { close(); remove(r.key); }} className="text-error"><Icon name="Trash2" size={18} />Remove service</DropdownItem>
          </>)}</SideMenu>)}
        </div>
      )}
      {svc && (t.start || (canViewPrices && (svc.effective_price_npr ?? svc.price_npr) != null)) && (
        // The price sits on the time row, inside the same card (no separate footer band).
        <div className="flex items-center justify-between gap-3">
          {t.start ? <p className="inline-flex items-center gap-1.5 text-body-medium font-body-medium text-text-primary" data-service-time><Icon name="Clock" size={14} className="shrink-0 text-text-secondary" />{rangeLabel(t.startMin, t.endMin)}</p> : <span />}
          <span className="flex items-center gap-3">
            {typeof confirm === 'function' ? confirm(r.key) : confirm}
            {canViewPrices && priceText && <span className="text-body-medium font-body-medium text-text-primary tabular-nums" data-service-summary>{priceText}</span>}
          </span>
        </div>
      )}
      <p className="font-body font-body-medium text-body-medium text-text-primary -mb-1.5">Service <span className="text-error">*</span></p>
      <ServicePickRow inline required disabled={!!locked} invalid={flashRow === (isFirst ? -1 : i - 1) && !r.serviceId} services={(services || []).filter((x) => x.id === r.serviceId || !siblings.some((o) => o.serviceId === x.id))} value={r.serviceId}
        // Service 1 keeps the staff already picked (e.g. from the calendar column), as the single-service form always did; an extra keeps only the staff carried over from the row above (autoStaff), else starts clean.
        onChange={(val) => patch(r.key, isFirst ? { serviceId: val } : { serviceId: val, price: '', therapistId: r.autoStaff ? r.therapistId : '' })} branchId={branchId} canViewPrices={canViewPrices}
        title={solo && !offset ? 'Service for the booking' : `Service ${n}`} ariaLabel={solo && !offset ? 'Service' : undefined}
        loading={isFirst && first1?.loading} openSignal={(isFirst ? first1?.openSignal || 0 : 0) + changeSig} onSignalConsumed={isFirst ? first1?.onSignalConsumed : null} />
      {/* person cards: Staff, Price and Starts are three equal columns; the staff list floats below its column */}
      {svc && (
      <div className={flat ? 'grid grid-cols-3 items-end gap-2' : 'space-y-3 empty:hidden'}>
      {needsStaff && (
        <div {...(isFirst ? { 'data-qc-field': 'staff' } : {})} className={`${isFirst && !staffShows ? staffRing : ''} ${flat ? 'min-w-0 [&_button[aria-haspopup=dialog]]:!h-[38px] [&_button[aria-haspopup=dialog]]:!min-h-[38px] [&_button[aria-haspopup=dialog]]:!py-0' : ''} ${flat && !staffText ? '[&_button[aria-haspopup=dialog]]:!border-solid [&_button[aria-haspopup=dialog]]:!border-transparent [&_button[aria-haspopup=dialog]]:!shadow-none [&_button[aria-haspopup=dialog]]:!bg-background-primary-default [&_button[aria-haspopup=dialog]]:ring-1 [&_button[aria-haspopup=dialog]]:ring-inset [&_button[aria-haspopup=dialog]]:ring-border-button-default' : ''}`}>
          <p className="flex items-baseline justify-between mb-1.5 font-body font-body-medium text-body-medium text-text-primary">{staffLabel} <span className="text-caption-1-medium font-normal text-text-secondary">optional</span></p>
          {staffPick}
          {!flat && !locked && !r.therapistId && <p className="mt-1 text-caption-1-medium text-text-secondary" data-no-staff-yet>No {staffLabel.toLowerCase()} yet · goes to Unassigned</p>}
        </div>
      )}
      <div className={flat ? 'contents' : 'flex flex-wrap items-center gap-x-6 gap-y-2.5 empty:hidden'}>
      {canViewPrices && !locked && r.bookingId && (
        <div className="flex items-center gap-2 text-body-medium text-text-primary" data-service-price-edit>
          <span className="font-body-medium">Price</span>
          <span className="tabular-nums">{priceSaved ? 'Updated' : priceText}</span>
          <LinkButton size="xs" onClick={() => setPriceSheet(true)}>Change price</LinkButton>
        </div>
      )}
      {priceSheet && <EditLineSheet priceOnly bookingId={r.bookingId} role={viewer?.role} onClose={() => setPriceSheet(false)} onSaved={() => { setPriceSheet(false); setPriceSaved(true); }} />}
      {canViewPrices && !locked && !confirm && !r.bookingId && (
        <div className={`flex text-body-medium text-text-primary ${flat ? 'min-w-0 flex-col gap-1.5' : 'items-center gap-2'}`} data-service-price-edit>
          <span className="font-body-medium">Price</span>
          <div className={flat ? 'w-full' : 'w-40'}><NumberField min="0" step="50" value={r.price ?? ''} placeholder={listPrice != null ? String(listPrice) : ''} aria-label={`Price of service ${n} in NPR`} onChange={(e) => patch(r.key, { price: e.target.value })} /></div>
          {typedPrice && listPrice != null && Number(r.price) !== listPrice && <LinkButton size="xs" onClick={() => patch(r.key, { price: '' })}>Use list price</LinkButton>}
        </div>
      )}
      {(!solo || flat || (!isFirst && !locked && !r.bookingId && r.start)) && (
        <div className={flat ? 'flex min-w-0 flex-col gap-1.5' : 'ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-1.5'}>
          {(!solo || flat) && (
          <div className={`flex text-body-medium text-text-primary ${flat ? 'flex-col gap-1.5' : 'items-center gap-2'}`}>
            <span className="font-body-medium">Starts</span>
            <div className={flat ? 'w-full' : 'w-32'}><TimeField disabled={!!locked} time={t.start} onTimeChange={(v) => patch(r.key, { start: v })} branchHours={branchHours} ariaLabel={`Start time of service ${n}`} /></div>
          </div>
          )}
          {!isFirst && !locked && !r.bookingId && r.start && <LinkButton size="xs" onClick={() => patch(r.key, { start: '' })}>Start after the previous service</LinkButton>}
        </div>
      )}
      </div>
      </div>
      )}
      {svc && rooms && rooms.length > 0 && (
        <div {...(isFirst ? { 'data-qc-field': 'room' } : {})}>
          <p className="flex items-baseline justify-between mb-1.5 font-body font-body-medium text-body-medium text-text-primary">Room <span className="text-caption-1-medium font-normal text-text-secondary">optional</span></p>
          <RoomPickRow inline={!flat} rooms={rooms} bookings={roomBookings} date={bookingDate} startTime={t.start} durationMin={svc.duration_minutes || 60} value={r.roomId || ''}
            onChange={(v) => { patch(r.key, { roomId: v }); setRoomPicked(true); setEditing(false); }} serviceName={svc.name} disabled={!!locked} title={`Room for service ${n}`} />
        </div>
      )}
      {t.waitFrom != null && !locked && !shown && r.therapistId && (
        // The staff is booked right after the previous service: say so, and let the user start now with someone free instead (the staff list then shows who is free at that time).
        <p className="flex flex-wrap items-center gap-x-2 text-caption-1-medium text-text-secondary" data-wait-note>
          <span>{picked[0]?.name || staffLabel} is booked until {formatClockNow(t.start)}, so this starts then.</span>
          <LinkButton size="xs" onClick={() => patch(r.key, { start: minToClock(t.waitFrom), therapistId: '', autoStaff: false })}>Start at {formatClockNow(minToClock(t.waitFrom))} with another {staffLabel.toLowerCase()}</LinkButton>
        </p>
      )}
      {shown && !staffShows && <p className={`text-caption-1-medium font-medium ${overridable ? 'text-amber-800' : 'text-error'}`} role="alert" data-row-problem-text>{shown}</p>}
      {overridable && <p className="text-caption-1-medium text-text-secondary">You can still book it; you'll be asked why.</p>}
      {pricePopup}
      {snap && (
        <div className="flex justify-end gap-2" data-row-edit-actions>
          <Button variant="secondary" size="sm" onClick={() => { patch(r.key, snap); setSnap(null); setOpen(false); }}>Cancel</Button>
          <Button size="sm" onClick={() => { setSnap(null); setOpen(false); }}>Save changes</Button>
        </div>
      )}
    </div>
  );
};

const ExtraServiceRows = ({
  rows, setRows, times, services, first, firstCard, canAdd = true, hideTotal = false, flat = false, tick = null, staffRing = '', rooms = null, roomBookings = [], branchId, canViewPrices, pickerPeople, dayBookings, dayOff, bookingDate,
  allowStaffOverlap, staffLabel, staffLabelPlural, branchHours, offset = 0, addTo = null, errorRow = null, errorText = '', flashRow = null, problems = {}, ownProblems = {}, onProblem = () => {}, onRemoved = null, editMode = false, errorStaff = false,
}) => {
  const patch = (key, p) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r)));
  const remove = (key) => { const gone = rows.find((r) => r.key === key); if (gone?.bookingId) onRemoved?.(gone.bookingId); setRows((rs) => rs.filter((r) => r.key !== key)); };
  const byId = new Map((services || []).map((s) => [s.id, s]));
  const { tiers } = useServicePickerData(branchId);
  const sum = bookingTotal(first, rows, services, tiers);

  const shared = { flat, confirm: firstCard?.confirm, tick, services, branchId, tiers, canViewPrices, pickerPeople, dayBookings, dayOff, bookingDate, allowStaffOverlap, staffLabel, staffLabelPlural, branchHours, offset, rooms, roomBookings };
  // Service 1 (the panel's own service): the same card as every extra, mapped onto the panel's state. Its start IS the top date/time field.
  const f = firstCard;
  const firstStartMin = (() => { const m = /^(\d{1,2}):(\d{2})/.exec(f?.start || ''); return m ? Number(m[1]) * 60 + Number(m[2]) : 0; })();
  const firstDur = first?.duration_minutes || 0;
  const firstT = { start: f?.start || '', end: minToClock(firstStartMin + firstDur), startMin: firstStartMin, endMin: firstStartMin + firstDur };
  const firstRow = { key: 'first', serviceId: f?.serviceId || '', therapistId: f?.therapistId || '', start: f?.start || '', price: f?.price ?? '', locked: f?.locked || '', roomId: f?.roomId || '' };
  // Every row of this booking (Service 1 + extras) as { key, staffId, start, end, service }: each row warns about the OTHER rows' staff too.
  const allRows = [{ key: 'first', serviceId: firstRow.serviceId, staffId: firstRow.therapistId, start: firstT.startMin, end: firstT.endMin, service: first?.name || '' },
    ...rows.map((r, i) => ({ key: r.key, serviceId: r.serviceId, staffId: r.therapistId, start: times[i]?.startMin, end: times[i]?.endMin, service: byId.get(r.serviceId)?.name || '' }))];
  const sibs = (key) => allRows.filter((x) => x.key !== key);
  const firstPatch = (_k, p) => {
    if ('serviceId' in p) f.onService(p.serviceId);
    if ('therapistId' in p) f.onStaff(p.therapistId);
    if ('start' in p) f.onStart(p.start);
    if ('price' in p) f.onPrice(p.price);
    if ('roomId' in p) f.onRoom?.(p.roomId);
  };
  return (
    <div className="space-y-3" data-extra-services>
      {f && (
        <ExtraRow key="first" isFirst editMode={editMode} errorStaff={errorStaff} errorRow={errorRow} errorText={errorText} solo={rows.length === 0} first1={f} staffRing={staffRing} r={firstRow} i={0} t={firstT} svc={first || null} patch={firstPatch} remove={() => f.onRemove(rows[0])}
          problem="" ownProblem="" onProblem={onProblem} flashRow={f.flash ? -1 : null} {...shared} services={f.firstServices && rows.length === 0 ? f.firstServices : services} siblings={sibs('first')} isLast={rows.length === 0} />
      )}
      {rows.map((r, i) => (
        <ExtraRow key={r.key} r={r} i={i + 1} t={times[i]} svc={byId.get(r.serviceId) || null} patch={patch} remove={remove}
          problem={problems[r.key] || ''} ownProblem={ownProblems[i + 1] || ''} onProblem={onProblem}
          errorRow={errorRow} errorText={errorText} errorStaff={errorStaff} flashRow={flashRow}
          {...shared} siblings={sibs(r.key)} isLast={i === rows.length - 1} />
      ))}
      {canAdd && <Button variant="secondary" iconName="Plus" iconSize={15} data-add-service onClick={() => setRows((rs) => { const prev = rs.length ? rs[rs.length - 1].therapistId : firstRow.therapistId; return [...rs, { ...newRow(), therapistId: prev || '', autoStaff: !!prev }]; })}>Add another service</Button>}
      {sum.count > 1 && !hideTotal && (
        <div className="flex items-baseline justify-between rounded-xl bg-accent-50 px-3 py-2 text-body-medium font-medium text-text-primary" data-booking-total>
          {addTo ? <span>Adding {sum.count} services{canViewPrices && sum.known ? ` · ${sum.approx ? 'from ' : ''}${formatNPR(sum.total)}` : ''}</span> : <span>{sum.count} services</span>}
          {canViewPrices && sum.known && (addTo ? addTo.total != null && <span>New booking total {formatNPR(addTo.total + sum.total)}</span> : <span>Total {sum.approx ? 'from ' : ''}{formatNPR(sum.total)}</span>)}
        </div>
      )}
    </div>
  );
};

export default ExtraServiceRows;
