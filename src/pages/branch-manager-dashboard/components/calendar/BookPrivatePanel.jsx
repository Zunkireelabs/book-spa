import React, { useEffect, useMemo, useRef, useState } from 'react';
import AvailabilityNotice from 'components/ui/AvailabilityNotice';
import BlockOverlapWarning from 'components/ui/BlockOverlapWarning';
import CollectCheckout from 'components/ui/CollectCheckout';
import { useServiceEligibility } from 'components/ui/StaffPicker';
import { parsePhone } from 'components/ui/CountryCodeSelect';
import { PanelShell, FormBody, Field, SelectField, DateField, TimeField, Segmented, TextInput, InlineError } from 'components/ui/PanelFormKit';
import { fetchPayMoney, fetchPriceTiers, fetchPrivatePayOptions, fetchServicePricesForStaff, fetchTherapistsForTierAssignment, getCustomerOutstandingBalance } from '../../../../services/api';
import { viewerAccess } from '../../../../services/dataMasking';
import { useAuth } from '../../../../contexts/AuthContext';
import { useAvailabilityGuard } from '../../../../contexts/AvailabilityOverrideContext';
import { useOrg } from '../../../../contexts/OrgContext';
import { useAvailabilityPrecheck } from '../../../../hooks/useAvailabilityPrecheck';
import { useDayBlocks } from '../../../../hooks/useBlockOverlap';
import { useDayAvailability } from '../../../../hooks/useDayAvailability';
import { useIndustry } from '../../../../hooks/useIndustry';
import { findBlockOverlap, describeBlockOverlap } from '../../../../utils/blockOverlap';
import { customerSavePayload } from '../../../../utils/customerPick';
import { nepalNow } from '../../../../utils/nepalTime';
import { roomStates } from '../../../../utils/roomPick';
import { eligibleFor, staffDayRanges } from '../../../../utils/staffFit';
import { npr } from '../Area/listKit';
import SellPackPanel from '../Packages/SellPackPanel';
import { fromMinutes, hasStarted, toMinutes } from './classes';
import { ClassPersonField, buyerOf, soldTo, useClassAccess, useClassPerson } from './classPeople';
import { PayPicker, useClassPay } from './classPay';

// The customer a slot was opened for (waitlist, Customers page, the dashboard's Walk-in button).
const personOf = (slot) => {
  if (slot.walkIn) return { walkIn: true };
  const name = slot.defaultCustomerName || '';
  const dial = slot.defaultCustomerCountryCode || '+977';
  const phone = slot.defaultCustomerPhone || '';
  if (slot.defaultCustomerId || (slot.defaultCustomerExisting && phone)) {
    return { kind: 'existing', name, customer: { id: slot.defaultCustomerId || null, full_name: name, phone: phone ? `${dial}${phone}` : null, email: slot.defaultCustomerEmail || null, gender: slot.defaultCustomerGender || '' } };
  }
  return name || phone ? { kind: 'new', name, dial, phone, email: slot.defaultCustomerEmail || '' } : null;
};
const timeOf = (s) => (Number.isFinite(s.hour) && Number.isFinite(s.minute) ? fromMinutes(s.hour * 60 + s.minute) : '');

// What each instructor charges for one session, and their tier's name. Empty for a login that may not see prices.
function useInstructorPrices(serviceId, therapists, show) {
  const [prices, setPrices] = useState({});
  const [tiers, setTiers] = useState({});
  const ids = therapists.map((t) => t.id).join(',');
  useEffect(() => {
    if (!show) return undefined;
    let live = true;
    Promise.all([fetchPriceTiers(), fetchTherapistsForTierAssignment()]).then(([t, people]) => {
      const names = Object.fromEntries((t.data || []).map((x) => [x.id, x.name]));
      if (live) setTiers(Object.fromEntries((people.data || []).map((p) => [p.id, names[p.price_tier_id]])));
    });
    return () => { live = false; };
  }, [show]);
  useEffect(() => {
    setPrices({});
    if (!show || !serviceId) return undefined;
    let live = true;
    fetchServicePricesForStaff(['', ...ids.split(',').filter(Boolean)].map((therapistId) => ({ serviceId, therapistId }))).then((r) => { if (live && r.data) setPrices(r.data); });
    return () => { live = false; };
  }, [show, serviceId, ids]);
  return { priceOf: (id) => prices[`${serviceId}|${id || ''}`]?.price ?? null, tierOf: (id) => tiers[id] };
}

// A fitness studio's "New booking", Private session: one customer, one instructor, at any free time. It saves through the same path and
// the same checks as every other booking (`onSubmit`); a spa keeps QuickCreatePanel. Mounted once per opening (see NewBookingPanel).
const BookPrivatePanel = ({ slotInfo, services, servicesLoading, therapists, rooms, branchId, branchHours, onClose, onBack, onSubmit, retarget, onDraftChange, guardRef, onGroupClass }) => {
  const { staffLabel, locationLabel } = useIndustry();
  const { allowStaffOverlap } = useOrg();
  const { profile } = useAuth();
  const { canOverride } = useAvailabilityGuard();
  const { canViewPrices, canViewCustomerDetails, ownOnly } = viewerAccess(profile);
  const { takeMoney, sell } = useClassAccess();
  const person = useClassPerson(branchId, useState(() => personOf(slotInfo))[0]);
  const sessions = useMemo(() => (services || []).filter((s) => !s.is_class && !s.is_combo), [services]);
  const [f, setF] = useState(() => ({
    serviceId: slotInfo.defaultServiceId || '', date: slotInfo.day || nepalNow().today, start: timeOf(slotInfo),
    therapistId: (slotInfo.colType === 'therapist' && slotInfo.colId) || slotInfo.defaultTherapistIds?.[0] || (ownOnly && therapists?.length === 1 ? therapists[0].id : undefined), // undefined = not picked yet: the first one free, like the studio below
    roomId: (slotInfo.colType === 'room' && slotInfo.colId) || undefined,
  }));
  const [note, setNote] = useState(null); // null = not asked for
  const [payNow, setPayNow] = useState(false);
  const [edited, setEdited] = useState(false);
  const [selling, setSelling] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const set = (k) => (v) => { setF((o) => ({ ...o, [k]: v })); setError(''); setEdited(true); };

  const serviceId = f.serviceId || sessions[0]?.id || '';
  const session = sessions.find((s) => s.id === serviceId);
  const minutes = session?.duration_minutes || 60;
  const startMin = f.start ? toMinutes(f.start) : null;

  // Another empty slot was clicked while the form is open: the session moves there.
  const moved = useRef(retarget?.nonce);
  useEffect(() => {
    if (!retarget || retarget.nonce === moved.current) return;
    moved.current = retarget.nonce;
    const s = retarget.slot;
    setError('');
    setF((o) => ({ ...o, date: s.day, start: timeOf(s) || o.start, ...(s.colId && s.colType === 'therapist' ? { therapistId: s.colId } : {}), ...(s.colId && s.colType === 'room' ? { roomId: s.colId } : {}) }));
  }, [retarget]);

  const day = useDayAvailability({ branchId, date: f.date, enabled: !!f.date && !ownOnly });
  const ranges = useMemo(() => (day.ready ? staffDayRanges(day.bookings, { date: f.date }) : {}), [day, f.date]);
  const eligibility = useServiceEligibility(!!serviceId);
  const unable = (id) => (day.offById[id] ? 'Off' : startMin != null && (ranges[id] || []).some((r) => startMin < r.end && startMin + minutes > r.start) ? 'Busy'
    : !eligibility || eligibleFor(eligibility, { serviceId, therapistId: id, branchId }).ok ? '' : 'Does not teach this');
  const studioStates = roomStates({ rooms, bookings: day.bookings || [], date: f.date, startTime: f.start, durationMin: minutes });
  const loaded = day.ready && !!eligibility; // who is free on this day has loaded
  const therapistId = (f.therapistId ?? (loaded && (therapists || []).find((t) => !unable(t.id))?.id)) || '';
  const roomId = (f.roomId ?? (loaded && studioStates.find((x) => x.state !== 'full')?.room.id)) || '';
  const dayBlocks = useDayBlocks(branchId, f.date);
  const block = f.start && findBlockOverlap(dayBlocks, { date: f.date, startTime: f.start, durationMinutes: minutes, therapistIds: therapistId ? [therapistId] : [], roomId });
  const blockMessage = block ? describeBlockOverlap(block) : '';
  const precheck = useAvailabilityPrecheck({ branchId, date: f.date, startTime: f.start, durationMin: minutes, therapistId });
  useEffect(() => {
    onDraftChange?.({ date: f.date, startTime: f.start, durationMinutes: minutes, therapistId: therapistId || null, roomId: roomId || null, overlap: !!blockMessage, hidden: !slotInfo.colType && !therapistId && !roomId });
  }, [f.date, f.start, therapistId, roomId, minutes, blockMessage, onDraftChange, slotInfo.colType]);
  useEffect(() => () => onDraftChange?.(null), [onDraftChange]);

  const { priceOf, tierOf } = useInstructorPrices(serviceId, therapists || [], canViewPrices);
  const price = canViewPrices ? priceOf(therapistId) ?? session?.price_npr ?? null : null;
  const instructors = [{ value: '', label: 'Decide later' }, ...(therapists || []).map((t) => {
    const why = unable(t.id);
    const cost = canViewPrices ? priceOf(t.id) : null;
    return { value: t.id, label: [t.name, tierOf(t.id), cost != null && npr(cost), why].filter(Boolean).join(' · '), disabled: !!why && !canOverride && !(why === 'Busy' && allowStaffOverlap) };
  })];
  const studios = [{ value: '', label: 'Any free one' }, ...studioStates
    .map(({ room, state }) => ({ value: room.id, label: state === 'full' ? `${room.name} · In use` : room.name, disabled: state === 'full' }))];

  const picked = person.touched && !person.problem;
  const pay = useClassPay(picked && serviceId ? `${serviceId}|${f.date}` : null, person.who.customerId, null,
    { dropIns: true, read: (_, customerId) => fetchPrivatePayOptions({ branchId, serviceId, customerId, date: f.date }) });

  const problem = !person.touched ? 'Pick a customer'
    : person.problem ? person.problem
    : servicesLoading ? 'Loading sessions'
    : !session ? 'Add a private session in Settings, Classes & sessions'
    : !f.start ? 'Pick a start time'
    : hasStarted(f.date, f.start) ? 'Pick a time that has not passed'
    : startMin + minutes >= 24 * 60 ? 'This would run past midnight'
    : blockMessage ? 'Overlaps a block'
    : precheck.blocked ? `${staffLabel} is not free then`
    : pay.problem;

  const save = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true); setError('');
    const { value: v } = person;
    const known = v.kind === 'existing' ? v.customer : null;
    const contact = parsePhone(known?.phone || '');
    // A known client is linked by record. Only a gender just added goes by phone, the path that fills the profile.
    const byPhone = known && (!known.id || (person.askGender && v.gender && known.phone && canViewCustomerDetails));
    const err = await onSubmit({
      serviceId,
      ...customerSavePayload({
        kind: v.walkIn ? 'walkin' : v.kind, walkInLabel: v.label, name: v.name, gender: v.gender || known?.gender || '',
        phone: known ? contact.national : v.phone, countryCode: known ? contact.dial : v.dial, email: known ? known.email : v.email,
        knownCustomerId: byPhone ? null : known?.id,
      }),
      specialRequests: note?.trim() || null,
      therapistIds: therapistId ? [therapistId] : null,
      roomId: roomId || null,
      bookingDate: f.date,
      bookingTime: f.start,
      doneMessage: `Private session booked for ${person.name}`,
      packageId: pay.packageId,
      collect: payNow && takeMoney && pay.atStudio ? { serviceName: session.name, customerId: known?.id || null, name: person.name } : null,
    });
    inFlight.current = false;
    if (err) { setSaving(false); setError(err.message); }
  };

  if (selling) {
    // The pack is saved on its own: if the booking then fails, the customer keeps it.
    return (
      <SellPackPanel guardRef={guardRef} forService={serviceId} initialCustomer={buyerOf(person.value)} onClose={() => setSelling(false)}
        onIssued={(issued, _, buyer) => { setSelling(false); person.change(soldTo(issued, buyer)); pay.choose(issued.id, issued.customer_id); pay.reload(); }} />
    );
  }

  return (
    <PanelShell title={slotInfo.title || 'New booking'} onClose={onClose} onBack={slotInfo.returnToBooking ? onBack : undefined} guardRef={guardRef} busy={saving} dirty={edited || person.touched || !!note}
      reason={problem} primary={{ label: precheck.warn ? 'Book anyway…' : 'Book', onClick: save, disabled: !!problem, loading: saving }}>
      <FormBody>
        <InlineError message={error} />
        {onGroupClass && <Segmented options={[['class', 'Group class'], ['private', 'Private session']]} value="private" onChange={(v) => { if (v === 'class') onGroupClass(); }} />}
        <ClassPersonField person={person} branchId={branchId} id="private-book" />
        <Field label="Session" required>
          <SelectField value={serviceId} onChange={set('serviceId')} placeholder={servicesLoading ? 'Loading…' : 'Pick a session'} options={sessions.map((s) => ({ value: s.id, label: `${s.name} · ${s.duration_minutes} min` }))} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <DateField id="private-date" label="Date" value={f.date} onChange={set('date')} min={nepalNow().today} />
          <TimeField label="Start time" value={f.start} onChange={set('start')} step={15} fromTime={branchHours?.openTime?.slice(0, 5) || undefined} toTime={branchHours?.closeTime?.slice(0, 5) || undefined} />
        </div>
        <BlockOverlapWarning message={blockMessage} />
        <AvailabilityNotice precheck={precheck} staffLabel={staffLabel.toLowerCase()} onPickTime={set('start')} onPickTherapist={set('therapistId')} />
        <Field label={staffLabel}><SelectField value={therapistId} onChange={set('therapistId')} options={instructors} /></Field>
        <Field label={locationLabel}><SelectField value={roomId} onChange={set('roomId')} options={studios} /></Field>
        {picked && session && (
          <PayPicker pay={pay} price={price} thing="session" onSell={sell && !person.value.walkIn ? () => setSelling(true) : undefined} now={payNow} onNow={takeMoney ? setPayNow : undefined} />
        )}
        {note === null
          ? <button type="button" onClick={() => setNote('')} className="block text-[13px] font-medium text-primary hover:underline max-md:min-h-11">+ Add special requests</button>
          : <Field label="Special requests" id="private-note"><TextInput id="private-note" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></Field>}
      </FormBody>
    </PanelShell>
  );
};

// "Take payment now": the business checkout for the session just booked. The customer's older unpaid visits are offered, not ticked.
export const NewBookingCheckout = ({ booking, branchId, onNotice, onChanged, onClose }) => {
  const [got, setGot] = useState(null);
  const { seeDetails } = useClassAccess();
  useEffect(() => {
    let live = true;
    Promise.all([
      fetchPayMoney([booking.bookingId]),
      booking.customerId ? getCustomerOutstandingBalance({ customerId: booking.customerId, branchId, excludeBookingId: booking.bookingId }) : null,
    ]).then(([money, older]) => {
      if (!live) return;
      const mine = money[booking.bookingId];
      if (!mine) { onNotice?.('Booked, but the checkout could not open. Take the payment from the booking.', 'error'); onClose(); return; }
      setGot({ ...mine, others: older?.data?.bookings || [] });
    });
    return () => { live = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- read once, as the checkout opens
  if (!got) return null;
  return (
    <CollectCheckout
      primary={{ bookingId: booking.bookingId, bookingNumber: booking.bookingNumber, branchId, finalAmount: got.finalAmount, amountPaid: got.amountPaid, serviceName: booking.serviceName }}
      others={got.others} offered customerName={booking.name} branchId={branchId} dueHolderSuggestions={[booking.name]} showBill={seeDetails}
      onNotice={onNotice} onChanged={onChanged} onClose={onClose}
    />
  );
};

export default BookPrivatePanel;
