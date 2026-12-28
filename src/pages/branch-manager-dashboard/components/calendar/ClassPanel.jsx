import React, { useCallback, useEffect, useRef, useState } from 'react';
import ConfirmDialog from 'components/ui/ConfirmDialog';
import { Checkbox } from 'components/ui/Checkbox';
import { PANEL_WIDTH_BOOKING } from 'components/ui/SidePanel';
import { PanelShell, FormBody, InfoRows, OverflowMenu, InlineError, SwitchRow, formatShortDate } from 'components/ui/PanelFormKit';
import {
  addToClassWaitlist, bookClassSpot, bookFromClassWaitlist, cancelClass, cancelClassSpot, closeClass, fetchClass, fetchPackage, giveBackClass, joinCourse, leaveCourse,
  removeFromClassWaitlist, saveCourse, stopClassWeekly,
} from '../../../../services/api';
import { useIndustry } from '../../../../hooks/useIndustry';
import { useOrg } from '../../../../contexts/OrgContext';
import { useUse24h } from '../../../../hooks/useUse24h';
import { formatClockRange } from '../../../../utils/clockTime';
import { Avatar, MiniButton, StatusPill, npr } from '../Area/listKit';
import { WEEKDAYS, attendance, classState, hasStarted, isBooked, isHere, personState, reasonInClock, stillToPay, whyNoAdd } from './classes';
import NewPackagePanel from '../Packages/NewPackagePanel';
import { TakePackPayment } from '../Packages/packPayments';
import { AddButton, ClassCheckout, ClassPersonField, PaymentHistory, buyerOf, contactOf, soldTo, useClassAccess, useClassPerson } from './classPeople';
import { PayPicker, useClassPay } from './classPay';
import { CourseJoin, CoursePayments, MakeUpDate, MakeupPicker } from './coursePanels';

const PERSON_STATUS = {
  came: { label: 'Came', dot: '#10B981', pill: 'bg-success/10 text-success' },
  noshow: { label: 'No-show', dot: '#DC2626', pill: 'bg-error/10 text-error' },
  late: { label: 'Late cancellation', dot: '#D97706', pill: 'bg-warning/10 text-warning' },
  cancelled: { label: 'Cancelled', dot: '#9A9AA0', pill: 'bg-background text-text-secondary' },
};
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const people = (n) => count(n, 'person', 'people');
const heading = 'text-[12px] font-body-medium text-text-tertiary';

const moneyText = (p) => {
  if (p.made_up_on) return `Make-up class on ${formatShortDate(p.made_up_on)}`;
  if (p.pack) return [p.pack, p.is_makeup && 'make-up class', !isBooked(p) && 'class used', p.course_due > 0 ? `${npr(p.course_due)} to pay` : p.course_cleared > 0 && `${npr(p.course_cleared)} cleared`].filter(Boolean).join(' · ');
  if (p.price == null) return '';
  const held = p.paid - p.refunded;
  if (p.status === 'Cancelled') return `${npr(p.refunded)} refunded`;
  if (p.status === 'No Show') return held > 0 ? `${npr(held)} kept` : '';
  if (p.due <= 0) return p.price > 0 ? `${npr(p.price)} paid` : '';
  return held > 0 ? `${npr(held)} of ${npr(p.price)} paid` : `Pays at studio · ${npr(p.price)}`;
};

// One class date: its details, the people in it, the waitlist, attendance and closing; managers and admins also edit, cancel or stop it.
// `payFor`: a spot just booked elsewhere whose checkout opens with the panel.
const ClassPanel = ({ cls, payFor = null, canManage = false, onEdit, onClose, onDone, onChanged, notify, guardRef }) => {
  const { staffLabel, locationLabel } = useIndustry();
  const { classCancelHours } = useOrg();
  const [use24h] = useUse24h();
  const { act, seeMoney, takeMoney, sell } = useClassAccess();
  const [detail, setDetail] = useState(null);
  const [ask, setAsk] = useState(null); // { kind: 'cancel' | 'weekday' | 'all' | 'close' | 'spot' | 'refund' | 'leave', person?, affected?, clearDue? }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ticks, setTicks] = useState({});
  const [payNow, setPayNow] = useState(false);
  const [paying, setPaying] = useState(null); // the person in the checkout
  const [seeing, setSeeing] = useState('');   // whose payments are open
  const [makingUp, setMakingUp] = useState(''); // whose make-up class is being picked
  const [payPack, setPayPack] = useState(null); // someone's place in the course, being paid
  const c = { ...cls, ...detail };
  const { course } = c;
  const person = useClassPerson(c.branch_id);
  // A full class takes nobody, and a full course is paid as a whole, so there is nothing to pay with.
  const pay = useClassPay(c.booked >= c.spots || c.course_id ? null : cls.id, person.who.customerId);
  const [adding, setAdding] = useState(null);   // { id, packId } the waiting person being added
  const [selling, setSelling] = useState(null); // {} for the person being added, { wait } for someone on the waitlist

  const reads = useRef(0);
  const load = useCallback(async () => {
    const mine = ++reads.current;
    const r = await fetchClass(cls.id);
    if (mine !== reads.current) return null; // a newer read is on its way
    if (r.error) { setError(r.error.message); return null; }
    setDetail(r.data);
    return r.data;
  }, [cls.id]);
  useEffect(() => {
    // An outdated read answers null: it must not close the checkout a newer one has opened.
    load().then((fresh) => { if (payFor && fresh) setPaying(fresh.people.find((p) => p.booking_id === payFor && p.due > 0) || null); });
    return () => { reads.current += 1; };
  }, [load]); // eslint-disable-line react-hooks/exhaustive-deps -- payFor belongs to the opening of the panel

  // One write at a time; the class and the calendar are read again after it, also when it was refused (someone else may have changed the class).
  const write = async (call, after) => {
    setBusy(true); setError('');
    const r = await call();
    const fresh = await load();
    setBusy(false);
    onChanged?.();
    if (r.error) { setError(r.error.message); return r; }
    after?.(r.data, fresh);
    return r;
  };

  // The pack is saved on its own: if the booking then fails, the customer keeps it.
  const sold = (issued) => {
    setSelling(null);
    if (selling.wait) { setAdding({ id: selling.wait.id, packId: issued.id }); return; }
    person.change(soldTo(person.value, issued));
    pay.choose(issued.id, issued.customer_id);
    pay.reload();
  };
  if (selling) {
    return (
      <NewPackagePanel guardRef={guardRef} forService={c.service_id} onClose={() => setSelling(null)} onIssued={sold}
        initialCustomer={selling.wait ? { id: selling.wait.customer_id, full_name: selling.wait.name, phone: selling.wait.phone } : buyerOf(person.value)} />
    );
  }

  if (payPack) {
    return <TakePackPayment pkg={payPack} onClose={() => setPayPack(null)} onSaved={(message) => { setPayPack(null); notify(message); load(); onChanged?.(); }} />;
  }

  const title = c.name || 'Class';
  if (!detail && !cls.date) {
    return (
      <PanelShell title={title} onClose={onClose} guardRef={guardRef} cancelLabel="Close" width={PANEL_WIDTH_BOOKING}>
        <FormBody>{error ? <InlineError message={error} /> : <p className="text-[13px] text-text-secondary">Loading class…</p>}</FormBody>
      </PanelShell>
    );
  }

  const state = classState(c);
  const open = c.status === 'open';
  const started = hasStarted(c.date, c.start_time);
  const ended = hasStarted(c.date, c.end_time);
  const editable = canManage && open && !started;
  const day = c.schedule_id ? WEEKDAYS[c.weekday] : '';
  const list = detail?.people || [];
  const waitlist = detail?.waitlist || [];
  const canChange = act && open && !!detail && !c.day_closed;
  const noAdd = whyNoAdd(c);
  const full = c.booked >= c.spots;
  const toWaitlist = canChange && full && !started && !c.course_id;
  const taking = canChange && started;
  const { came, noShow } = attendance(list, ticks);
  const owing = stillToPay(list);
  const owingAfterClose = stillToPay(list.filter((p) => came.includes(p.booking_id))); // a no-show owes nothing

  const add = () => write(() => bookClassSpot({ sessionId: c.id, who: person.who, requestId: person.requestId(), packageId: pay.packageId }), (data, fresh) => {
    notify(`${person.name} added to ${c.name}`);
    person.clear(); setPayNow(false);
    // The spot is saved; closing the checkout or a failed payment leaves it unpaid.
    if (payNow && takeMoney && pay.atStudio) setPaying(fresh?.people.find((p) => p.booking_id === data.booking_id && p.due > 0) || null);
  }).then((r) => { if (r.error) pay.reload(); }); // the pack may have been used up meanwhile
  const addWaiting = () => write(() => addToClassWaitlist({ sessionId: c.id, who: person.who, requestId: person.requestId() }), () => { notify(`${person.name} is on the waitlist for ${c.name}`); person.clear(); });
  const bookWaiting = (w, packageId) => write(() => bookFromClassWaitlist(w.id, packageId), () => { setAdding(null); notify(`${w.name} added to ${c.name}`); });
  const giveBack = (p) => write(() => giveBackClass(p.booking_id), () => notify(`${p.name} has the class back on their pack`));

  const join = (sale) => write(() => joinCourse({ courseId: course.id, sessionId: c.id, who: person.who, requestId: person.requestId(), ...sale }), (data) => {
    notify(`${person.name} added to the full course (${count(data.classes, 'class', 'classes')})`);
    person.clear();
  });
  const leave = ({ person: p, clearDue = false }) => write(() => leaveCourse(p.package_id, clearDue), (d) => notify(`${p.name} is off the course. ${count(d.freed, 'spot is', 'spots are')} free.${d.cleared > 0 ? ` ${npr(d.cleared)} cleared.` : ''}`)).then(() => setAsk(null));
  const payCourse = async (p) => {
    setBusy(true); setError('');
    const r = await fetchPackage(p.package_id);
    setBusy(false);
    if (r.error) setError("Couldn't load what is left to pay. Please try again."); else setPayPack(r.data);
  };

  const cancelSpot = async (p, keepPayment = null) => {
    const held = p.paid - p.refunded;
    const r = await write(() => cancelClassSpot({ bookingId: p.booking_id, keepPayment }), (d) => notify(
      `${p.name} cancelled.${d.course ? ' The class still counts as used.' : d.pack_returned ? ' The class is back on their pack.' : d.pack_used ? ' Cancelled late, so the class is used.' : ''}${d.kept ? ' The payment is kept.' : d.refunded ? (p.price == null ? ' Give the payment back.' : ` Give back ${npr(held)}.`) : ''}${d.waiting > 0 ? ` A spot is free. ${people(d.waiting)} waiting.` : ''}`));
    if (r.error?.code === 'CHOOSE_REFUND') { setError(''); setAsk({ kind: 'refund', person: p }); } else setAsk(null);
  };

  const runClass = async () => {
    const { kind, affected } = ask;
    setBusy(true); setError('');
    const r = kind === 'cancel' ? await cancelClass({ sessionId: c.id }) : await stopClassWeekly({ sessionId: c.id, allDays: kind === 'all', confirm: !!affected });
    setBusy(false);
    if (r.error) { setError(r.error.message); setAsk(null); load(); return; }
    if (!r.data.success) { setAsk({ kind, affected: r.data }); return; } // people are booked later on: show them before anything is written
    setAsk(null);
    onDone(ASK[kind].done, r.data.people);
  };
  const close = () => write(() => closeClass({ sessionId: c.id, came }), (d) => {
    setTicks({});
    notify(`Class closed. ${d.no_show ? `${people(d.no_show)} marked no-show.` : 'Everyone came.'}${owingAfterClose.count ? ` ${owingAfterClose.count} still to pay.` : ''}`);
  }).then(() => setAsk(null));

  // a course is paid as a whole, so cancelling its dates refunds nothing
  const afterCancel = course ? 'Their spots are cancelled. No money is refunded.' : 'Their spots are cancelled, anything they paid is refunded, and classes go back to their packs.';
  const bookedLine = c.booked > 0 ? ` ${people(c.booked)} ${c.booked === 1 ? 'is' : 'are'} booked. ${afterCancel}` : '';
  const ASK = {
    cancel: { title: 'Cancel this date', message: `${c.name} on ${formatShortDate(c.date)} will not run.${bookedLine}${course ? ' You can make this class up: extend the course or add a replacement date.' : ''}`, confirm: 'Cancel this date', done: `${c.name} on ${formatShortDate(c.date)} is cancelled` },
    weekday: { title: `Stop every ${day}`, message: `${c.name} stops on ${day}s from ${formatShortDate(c.date)}.`, confirm: 'Stop', done: `${c.name} is stopped every ${day}` },
    all: { title: 'End on all days', message: `${c.name} stops on every class day from ${formatShortDate(c.date)}.`, confirm: 'End class', done: `${c.name} has ended` },
  };
  const items = !canManage || !open ? [] : [
    { key: 'cancel', label: 'Cancel this date', icon: 'XCircle', run: () => setAsk({ kind: 'cancel' }), danger: true },
    ...(c.schedule_id ? [
      { key: 'weekday', label: `Stop every ${day}`, icon: 'Ban', run: () => setAsk({ kind: 'weekday' }), danger: true },
      { key: 'all', label: 'End on all days', icon: 'Ban', run: () => setAsk({ kind: 'all' }), danger: true },
    ] : []),
  ];
  const primary = taking ? { label: 'Close class', onClick: () => setAsk({ kind: 'close' }) } : editable ? { label: 'Edit class', onClick: () => onEdit(c) } : undefined;

  const row = (p) => (
    <span className="flex items-center gap-3 min-w-0">
      <Avatar name={p.name} size={30} />
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-body-medium text-text-primary break-words">{p.name}</span>
        <span className="block text-[12.5px] text-text-tertiary break-words">{[contactOf(p), moneyText(p)].filter(Boolean).join(' · ')}</span>
      </span>
    </span>
  );

  return (
    <>
      <PanelShell title={title} onClose={onClose} guardRef={guardRef} busy={busy} cancelLabel="Close" width={PANEL_WIDTH_BOOKING}
        dirty={person.touched || Object.keys(ticks).length > 0}
        headerExtra={items.length ? <OverflowMenu items={items} label="Class actions" /> : null}
        hideFooter={!primary} primary={primary}>
        <FormBody>
          <InfoRows rows={[
            ['When', `${formatShortDate(c.date)} · ${formatClockRange(c.start_time, c.end_time, use24h)}`],
            c.schedule_id && ['Repeats', `Every ${day}`],
            [staffLabel, c.therapist_name || 'None'],
            [locationLabel, c.room_name || 'None'],
            ['Booked', `${c.booked} of ${c.spots}`],
            ['Length', `${c.minutes} min`],
            course ? ['Full course', `${course.price != null ? `${npr(course.price)} for ` : ''}${count(course.total, 'class', 'classes')}`] : c.price != null && ['Price', npr(c.price)],
            state.label && ['State', state.label],
            c.cancel_reason && ['Reason', reasonInClock(c.cancel_reason, use24h)],
          ]} />
          <InlineError message={error} />

          {course && c.status === 'cancelled' && (course.made_up_on
            ? <p className="px-3 py-2.5 border border-border rounded-spa bg-background text-[13px] text-text-secondary">Made up on {formatShortDate(course.made_up_on)}.</p>
            : sell && <MakeUpDate cls={c} onAdded={onDone} />)}
          {course && sell && c.status !== 'cancelled' && (
            <SwitchRow id="course-makeups" label="Allow make-up classes" description="Staff can book another class for someone who missed one." checked={course.allow_makeups} disabled={busy} onChange={(on) => write(() => saveCourse({ courseId: course.id, allowMakeups: on }))} />
          )}
          {act && detail && !(course && c.status === 'cancelled') && (noAdd ? (
            <p className="px-3 py-2.5 border border-border rounded-spa bg-background text-[13px] text-text-secondary">{noAdd}</p>
          ) : course ? (
            sell ? <CourseJoin cls={c} person={person} busy={busy} onJoin={join} />
              : <p className="px-3 py-2.5 border border-border rounded-spa bg-background text-[13px] text-text-secondary">This class is part of a full course. A manager can add someone to it.</p>
          ) : (
            <div className="border border-border rounded-spa p-3 space-y-3">
              <ClassPersonField person={person} branchId={c.branch_id} id="class-add" title="Add a customer" />
              {person.touched && !person.problem && <PayPicker pay={pay} price={c.price} onChange={person.renew} onSell={sell && !person.value.walkIn ? () => setSelling({}) : undefined} />}
              {person.touched && takeMoney && pay.atStudio && <Checkbox checked={payNow} onChange={(e) => setPayNow(e.target.checked)} label="Take payment now" />}
              <AddButton label="Add to class" person={person} problem={pay.problem} busy={busy} onClick={add} />
            </div>
          ))}

          <section aria-label="Booked">
            <div className="flex items-center justify-between gap-3">
              <h4 className={heading}>{taking ? 'Who came?' : 'Booked'}</h4>
              {taking && came.length + noShow > 0 && (
                <button type="button" onClick={() => setTicks(Object.fromEntries(list.filter(isBooked).map((p) => [p.booking_id, noShow > 0])))} className="text-xs font-body-medium text-primary hover:underline max-md:min-h-11">
                  {noShow > 0 ? 'Tick everyone' : 'Untick everyone'}
                </button>
              )}
            </div>
            {taking && came.length + noShow > 0 && <p className="text-xs text-text-secondary mt-1">Anyone not ticked becomes a no-show when you close the class.{ended ? '' : ' You can still add people.'}</p>}
            {seeMoney && owing.count > 0 && <p className="text-[13px] font-body-medium text-warning mt-1">{owing.count} still to pay · {npr(owing.total)}</p>}
            {!detail && !error && <p className="text-[13px] text-text-tertiary py-3">Loading people…</p>}
            {detail && list.length === 0 && <p className="text-[13px] text-text-tertiary py-3">No one booked yet.</p>}
            <ul className="divide-y divide-border">
              {list.map((p) => {
                const booked = isBooked(p);
                return (
                  <li key={p.booking_id} className="flex flex-wrap items-center gap-x-3 gap-y-2 min-h-[52px] py-1.5">
                    <div className="flex-1 min-w-[160px]">
                      {taking && booked
                        ? <Checkbox checked={isHere(p, ticks)} onChange={(e) => setTicks((t) => ({ ...t, [p.booking_id]: e.target.checked }))} label={row(p)} />
                        : row(p)}
                    </div>
                    {personState(p) && <StatusPill status={personState(p)} config={PERSON_STATUS} />}
                    {seeMoney && (p.course_pack || (p.paid > 0 && !p.pack)) && <MiniButton aria-label={`Payments from ${p.name}`} aria-expanded={seeing === p.booking_id} onClick={() => setSeeing(seeing === p.booking_id ? '' : p.booking_id)}>Payments</MiniButton>}
                    {takeMoney && booked && p.due > 0 && <MiniButton primary aria-label={`Take payment from ${p.name}`} disabled={busy} onClick={() => setPaying(p)}>Take payment</MiniButton>}
                    {takeMoney && p.course_pack && p.course_due > 0 && <MiniButton primary aria-label={`Take payment from ${p.name}`} disabled={busy} onClick={() => payCourse(p)}>Take payment</MiniButton>}
                    {act && p.can_make_up && <MiniButton aria-label={`Make-up class for ${p.name}`} aria-expanded={makingUp === p.booking_id} disabled={busy} onClick={() => setMakingUp(makingUp === p.booking_id ? '' : p.booking_id)}>Make-up class</MiniButton>}
                    {act && p.pack && !p.course_pack && !booked && <MiniButton aria-label={`Give the class back to ${p.name}`} disabled={busy} onClick={() => giveBack(p)}>Give back</MiniButton>}
                    {canChange && booked && <MiniButton aria-label={`Cancel ${p.name}`} disabled={busy} onClick={() => setAsk({ kind: 'spot', person: p })}>Cancel</MiniButton>}
                    {sell && course?.left > 0 && (p.course_pack || p.made_up_on) && !p.is_makeup && !p.course_left && <MiniButton aria-label={`Take ${p.name} off the course`} disabled={busy} onClick={() => setAsk({ kind: 'leave', person: p })}>Leave course</MiniButton>}
                    {seeing === p.booking_id && (p.course_pack ? <CoursePayments packageId={p.package_id} due={p.course_due} /> : <PaymentHistory person={p} />)}
                    {makingUp === p.booking_id && p.can_make_up && <MakeupPicker cls={c} person={p} onBooked={(message) => { setMakingUp(''); notify(message); load(); onChanged?.(); }} />}
                  </li>
                );
              })}
            </ul>
          </section>

          {open && (waitlist.length > 0 || toWaitlist) && (
            <section aria-label="Waitlist">
              <h4 className={heading}>Waitlist</h4>
              {waitlist.length > 0 && !full && <p className="text-[13px] font-body-medium text-primary mt-1">A spot is free. {people(waitlist.length)} {waitlist.length === 1 ? 'is' : 'are'} waiting.</p>}
              <ul className="divide-y divide-border">
                {waitlist.map((w, i) => (
                  <li key={w.id} className="flex flex-wrap items-center gap-3 min-h-[52px] py-1.5">
                    <span className="flex-1 min-w-0">{row(w)}</span>
                    {canChange && !noAdd ? <MiniButton primary aria-label={`Add ${w.name} to class`} aria-expanded={adding?.id === w.id} disabled={busy} onClick={() => setAdding(adding?.id === w.id ? null : { id: w.id })}>Add to class</MiniButton> : <span className="text-[12.5px] text-text-tertiary">Number {i + 1}</span>}
                    {canChange && <MiniButton aria-label={`Remove ${w.name} from the waitlist`} disabled={busy} onClick={() => write(() => removeFromClassWaitlist(w.id), () => notify(`${w.name} taken off the waitlist`))}>Remove</MiniButton>}
                    {canChange && !noAdd && adding?.id === w.id && <WaitBook cls={c} w={w} packId={adding.packId} busy={busy} onBook={bookWaiting} onSell={sell ? () => setSelling({ wait: w }) : undefined} />}
                  </li>
                ))}
              </ul>
              {toWaitlist && (
                <div className="mt-2 border border-border rounded-spa p-3 space-y-3">
                  <ClassPersonField person={person} branchId={c.branch_id} id="class-wait" title="Add to the waitlist" allowWalkIn={false} />
                  <AddButton label="Add to waitlist" person={person} busy={busy} onClick={addWaiting} />
                </div>
              )}
            </section>
          )}
        </FormBody>
      </PanelShell>

      {ASK[ask?.kind] && (
        <ConfirmDialog title={ASK[ask.kind].title} requireReason={false} isSubmitting={busy} onConfirm={runClass} onClose={() => setAsk(null)} confirmLabel={ASK[ask.kind].confirm}
          message={ask.affected
            ? `${people(ask.affected.people)} booked or waiting on ${ask.affected.dates.map((d) => formatShortDate(d)).join(', ')}. ${afterCancel} You get the list to call next.`
            : ASK[ask.kind].message} />
      )}
      {ask?.kind === 'close' && (
        <ConfirmDialog title="Close class" tone="warning" confirmVariant="primary" requireReason={false} isSubmitting={busy} onConfirm={close} onClose={() => setAsk(null)} confirmLabel="Close class"
          message={`${came.length} came. ${noShow ? `${people(noShow)} not ticked ${noShow === 1 ? 'becomes a no-show' : 'become no-shows'}.` : 'No no-shows.'}${owingAfterClose.count ? ` ${owingAfterClose.count} still ${owingAfterClose.count === 1 ? 'has' : 'have'} to pay${seeMoney ? ` (${npr(owingAfterClose.total)})` : ''}.` : ''} Attendance cannot be changed after this.`} />
      )}
      {ask?.kind === 'spot' && (
        <ConfirmDialog title={`Cancel ${ask.person.name}'s spot?`} requireReason={false} isSubmitting={busy} onConfirm={() => cancelSpot(ask.person)} onClose={() => setAsk(null)} confirmLabel="Cancel spot" cancelLabel="Keep"
          message={`${ask.person.name} is taken out of ${c.name} on ${formatShortDate(c.date)}.${ask.person.course_pack ? ' The spot is free for someone else, and the class still counts as used.' : ask.person.paid > ask.person.refunded ? ' If it is on time, what they paid is refunded.' : ask.person.pack ? ` If it is on time, the class goes back to their pack. Less than ${count(classCancelHours, 'hour')} before the class it is used.` : ''}`} />
      )}
      {ask?.kind === 'leave' && (
        <ConfirmDialog title={`Take ${ask.person.name} off the course?`} requireReason={false} isSubmitting={busy} onConfirm={() => leave(ask)} onClose={() => setAsk(null)} confirmLabel="Take off course" cancelLabel="Keep"
          message="Their spots in the classes still to come become free. Any refund follows your studio's own policy and is not recorded in Zennly.">
          {seeMoney && ask.person.course_due > 0 && (
            <div>
              <Checkbox checked={!!ask.clearDue} disabled={busy} onChange={(e) => setAsk({ ...ask, clearDue: e.target.checked })} label={`Clear the ${npr(ask.person.course_due)} they still owe`} />
              <p className="text-xs text-text-secondary mt-1">No payment is recorded. This cannot be undone.</p>
            </div>
          )}
        </ConfirmDialog>
      )}
      {ask?.kind === 'refund' && (
        <ConfirmDialog title="Late cancellation" tone="warning" confirmVariant="primary" requireReason={false} isSubmitting={busy} onClose={() => setAsk(null)}
          message={`This is less than ${count(classCancelHours, 'hour')} before the class, and ${ask.person.price == null ? 'a payment' : npr(ask.person.paid - ask.person.refunded)} was already taken. What happens to the money?`}
          confirmLabel="Refund" onConfirm={() => cancelSpot(ask.person, false)} secondaryLabel="Keep payment" onSecondary={() => cancelSpot(ask.person, true)} cancelLabel="Don't cancel" />
      )}
      {paying && <ClassCheckout cls={c} person={paying} onNotice={notify} onChanged={() => { load(); onChanged?.(); }} onClose={() => setPaying(null)} />}
    </>
  );
};

// "Add to class" for someone waiting: the same choice of how they pay.
const WaitBook = ({ cls, w, packId, busy, onBook, onSell }) => {
  const pay = useClassPay(cls.id, w.customer_id, packId);
  const add = () => onBook(w, pay.packageId).then((r) => { if (r.error) pay.reload(); });
  return (
    <div className="w-full border border-border rounded-spa p-3 space-y-3">
      <PayPicker pay={pay} price={cls.price} onSell={onSell} />
      <MiniButton primary aria-label={`Book ${w.name}`} disabled={busy || !!pay.problem} onClick={add}>Add to class</MiniButton>
    </div>
  );
};

export default ClassPanel;
