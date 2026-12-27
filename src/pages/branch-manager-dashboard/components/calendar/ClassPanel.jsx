import React, { useCallback, useEffect, useRef, useState } from 'react';
import ConfirmDialog from 'components/ui/ConfirmDialog';
import { Checkbox } from 'components/ui/Checkbox';
import { PANEL_WIDTH_BOOKING } from 'components/ui/SidePanel';
import { PanelShell, FormBody, InfoRows, OverflowMenu, InlineError, formatShortDate } from 'components/ui/PanelFormKit';
import {
  addToClassWaitlist, bookClassSpot, bookFromClassWaitlist, cancelClass, cancelClassSpot, closeClass, fetchClass, removeFromClassWaitlist, stopClassWeekly,
} from '../../../../services/api';
import { useIndustry } from '../../../../hooks/useIndustry';
import { useOrg } from '../../../../contexts/OrgContext';
import { useUse24h } from '../../../../hooks/useUse24h';
import { formatClockRange } from '../../../../utils/clockTime';
import { Avatar, MiniButton, StatusPill, npr } from '../Area/listKit';
import { WEEKDAYS, attendance, classState, hasStarted, isBooked, isHere, personState, reasonInClock, stillToPay, whyNoAdd } from './classes';
import { ClassCheckout, ClassPersonField, PaymentHistory, contactOf, useClassAccess, useClassPerson } from './classPeople';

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
  const { classCancelHours, classDropIns } = useOrg();
  const [use24h] = useUse24h();
  const { act, seeMoney, takeMoney } = useClassAccess();
  const [detail, setDetail] = useState(null);
  const [ask, setAsk] = useState(null); // { kind: 'cancel' | 'weekday' | 'all' | 'close' | 'spot' | 'refund', person?, affected? }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ticks, setTicks] = useState({});
  const [payNow, setPayNow] = useState(false);
  const [paying, setPaying] = useState(null); // the person in the checkout
  const [seeing, setSeeing] = useState('');   // whose payments are open
  const c = { ...cls, ...detail };
  const person = useClassPerson(c.branch_id);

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
    load().then((fresh) => { if (payFor) setPaying(fresh?.people.find((p) => p.booking_id === payFor && p.due > 0) || null); });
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
  const noAdd = whyNoAdd(c, { dropIns: classDropIns });
  const full = c.booked >= c.spots;
  const toWaitlist = canChange && full && !started && classDropIns;
  const taking = canChange && started;
  const { came, noShow } = attendance(list, ticks);
  const owing = stillToPay(list);
  const owingAfterClose = stillToPay(list.filter((p) => came.includes(p.booking_id))); // a no-show owes nothing

  const add = () => write(() => bookClassSpot({ sessionId: c.id, who: person.who, requestId: person.requestId() }), (data, fresh) => {
    notify(`${person.name} added to ${c.name}`);
    person.clear(); setPayNow(false);
    // The spot is saved; closing the checkout or a failed payment leaves it unpaid.
    if (payNow && takeMoney) setPaying(fresh?.people.find((p) => p.booking_id === data.booking_id && p.due > 0) || null);
  });
  const addWaiting = () => write(() => addToClassWaitlist({ sessionId: c.id, who: person.who, requestId: person.requestId() }), () => { notify(`${person.name} is on the waitlist for ${c.name}`); person.clear(); });
  const bookWaiting = (w) => write(() => bookFromClassWaitlist(w.id), () => notify(`${w.name} added to ${c.name}`));

  const cancelSpot = async (p, keepPayment = null) => {
    const held = p.paid - p.refunded;
    const r = await write(() => cancelClassSpot({ bookingId: p.booking_id, keepPayment }), (d) => notify(
      `${p.name} cancelled.${d.kept ? ' The payment is kept.' : d.refunded ? (p.price == null ? ' Give the payment back.' : ` Give back ${npr(held)}.`) : ''}${d.waiting > 0 ? ` A spot is free. ${people(d.waiting)} waiting.` : ''}`));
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

  const bookedLine = c.booked > 0 ? ` ${people(c.booked)} ${c.booked === 1 ? 'is' : 'are'} booked. Their spots are cancelled and anything they paid is refunded.` : '';
  const ASK = {
    cancel: { title: 'Cancel this date', message: `${c.name} on ${formatShortDate(c.date)} will not run.${bookedLine}`, confirm: 'Cancel this date', done: `${c.name} on ${formatShortDate(c.date)} is cancelled` },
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
            c.price != null && ['Price', npr(c.price)],
            state.label && ['State', state.label],
            c.cancel_reason && ['Reason', reasonInClock(c.cancel_reason, use24h)],
          ]} />
          <InlineError message={error} />

          {act && detail && (noAdd ? (
            <p className="px-3 py-2.5 border border-border rounded-spa bg-background text-[13px] text-text-secondary">{noAdd}</p>
          ) : (
            <div className="border border-border rounded-spa p-3 space-y-3">
              <ClassPersonField person={person} branchId={c.branch_id} id="class-add" title="Add a customer" />
              {person.touched && takeMoney && <Checkbox checked={payNow} onChange={(e) => setPayNow(e.target.checked)} label="Take payment now" />}
              <AddButton label="Add to class" person={person} busy={busy} onClick={add} />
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
                    {seeMoney && p.paid > 0 && <MiniButton aria-label={`Payments from ${p.name}`} aria-expanded={seeing === p.booking_id} onClick={() => setSeeing(seeing === p.booking_id ? '' : p.booking_id)}>Payments</MiniButton>}
                    {takeMoney && booked && p.due > 0 && <MiniButton primary aria-label={`Take payment from ${p.name}`} disabled={busy} onClick={() => setPaying(p)}>Take payment</MiniButton>}
                    {canChange && booked && <MiniButton aria-label={`Cancel ${p.name}`} disabled={busy} onClick={() => setAsk({ kind: 'spot', person: p })}>Cancel</MiniButton>}
                    {seeing === p.booking_id && <PaymentHistory person={p} />}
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
                  <li key={w.id} className="flex items-center gap-3 min-h-[52px] py-1.5">
                    <span className="flex-1 min-w-0">{row(w)}</span>
                    {canChange && !noAdd ? <MiniButton primary aria-label={`Add ${w.name} to class`} disabled={busy} onClick={() => bookWaiting(w)}>Add to class</MiniButton> : <span className="text-[12.5px] text-text-tertiary">Number {i + 1}</span>}
                    {canChange && <MiniButton aria-label={`Remove ${w.name} from the waitlist`} disabled={busy} onClick={() => write(() => removeFromClassWaitlist(w.id), () => notify(`${w.name} taken off the waitlist`))}>Remove</MiniButton>}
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
            ? `${people(ask.affected.people)} booked or waiting on ${ask.affected.dates.map((d) => formatShortDate(d)).join(', ')}. Their spots are cancelled and anything they paid is refunded. You get the list to call next.`
            : ASK[ask.kind].message} />
      )}
      {ask?.kind === 'close' && (
        <ConfirmDialog title="Close class" tone="warning" confirmVariant="primary" requireReason={false} isSubmitting={busy} onConfirm={close} onClose={() => setAsk(null)} confirmLabel="Close class"
          message={`${came.length} came. ${noShow ? `${people(noShow)} not ticked ${noShow === 1 ? 'becomes a no-show' : 'become no-shows'}.` : 'No no-shows.'}${owingAfterClose.count ? ` ${owingAfterClose.count} still ${owingAfterClose.count === 1 ? 'has' : 'have'} to pay${seeMoney ? ` (${npr(owingAfterClose.total)})` : ''}.` : ''} Attendance cannot be changed after this.`} />
      )}
      {ask?.kind === 'spot' && (
        <ConfirmDialog title={`Cancel ${ask.person.name}'s spot?`} requireReason={false} isSubmitting={busy} onConfirm={() => cancelSpot(ask.person)} onClose={() => setAsk(null)} confirmLabel="Cancel spot" cancelLabel="Keep"
          message={`${ask.person.name} is taken out of ${c.name} on ${formatShortDate(c.date)}.${ask.person.paid > ask.person.refunded ? ' If it is on time, what they paid is refunded.' : ''}`} />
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

const AddButton = ({ label, person, busy, onClick }) => (
  <>
    {person.touched && person.problem && <p className="text-xs text-text-secondary">{person.problem}</p>}
    <button type="button" disabled={!person.touched || !!person.problem || busy} onClick={onClick}
      className="w-full h-10 max-md:h-11 px-4 rounded-spa bg-primary text-white text-[13px] font-body font-body-medium hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed">
      {label}
    </button>
  </>
);

export default ClassPanel;
