import React, { useCallback, useEffect, useState } from 'react';
import { Checkbox } from 'components/ui/Checkbox';
import { PanelShell, FormBody, Field, Segmented, InlineError, formatShortDate } from 'components/ui/PanelFormKit';
import { addToClassWaitlist, bookClassSpot, fetchClassSessions } from '../../../../services/api';
import { useUse24h } from '../../../../hooks/useUse24h';
import { formatClockTime } from '../../../../utils/clockTime';
import { nepalNow, addDays } from '../../../../utils/nepalTime';
import { npr } from '../Area/listKit';
import { WEEKDAYS, hasStarted, hm, weekdayOf } from './classes';
import NewPackagePanel from '../Packages/NewPackagePanel';
import { ClassPersonField, buyerOf, soldTo, useClassAccess, useClassPerson } from './classPeople';
import { PayPicker, useClassPay } from './classPay';

const DAYS = 14;

// Add menu, Booking: put someone in a class of the next two weeks, or go on to the ordinary booking form for a private session.
const BookClassPanel = ({ branchId, onClose, onSaved, onChanged, onPrivateSession, guardRef }) => {
  const { takeMoney, sell } = useClassAccess();
  const [use24h] = useUse24h();
  const [today] = useState(() => nepalNow().today);
  const [classes, setClasses] = useState(null);
  const [day, setDay] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [payNow, setPayNow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const person = useClassPerson(branchId);

  const load = useCallback(async () => {
    const r = await fetchClassSessions(branchId, today, addDays(today, DAYS - 1));
    if (r.error) { setError(r.error.message); setClasses([]); return; }
    const open = r.data.filter((c) => c.status === 'open');
    setClasses(open);
    setDay((d) => d || open[0]?.date || today);
  }, [branchId, today]);
  useEffect(() => { load(); }, [load]);

  const cls = classes?.find((c) => c.id === sessionId);
  const full = !!cls && cls.booked >= cls.spots;
  const canWait = full && !hasStarted(cls.date, cls.start_time);
  const pay = useClassPay(cls && !full ? cls.id : null, person.who.customerId);
  const [selling, setSelling] = useState(false);
  const showPay = !!cls && !full && person.touched && !person.problem;
  const problem = !cls ? 'Choose a class.'
    : full && !canWait ? 'This class is full.'
    : full && person.value.walkIn ? 'A walk-in cannot join the waitlist. Pick a customer.'
    : !person.touched ? 'Pick a customer.'
    : person.problem || (full ? '' : pay.problem);

  const save = async () => {
    setSaving(true); setError('');
    const r = await (full ? addToClassWaitlist : bookClassSpot)({ sessionId: cls.id, who: person.who, requestId: person.requestId(), ...(full ? {} : { packageId: pay.packageId }) });
    setSaving(false);
    if (r.error) { setError(r.error.message); load(); pay.reload(); onChanged?.(); return; } // someone may have taken the last spot, or the pack's last class: show it
    onSaved(full ? `${person.name} is on the waitlist for ${cls.name}` : `${person.name} added to ${cls.name}`,
      !full && payNow && takeMoney && pay.atStudio ? { sessionId: cls.id, bookingId: r.data.booking_id } : null);
  };

  if (selling) {
    // The pack is saved on its own: if the booking then fails, the customer keeps it.
    return (
      <NewPackagePanel guardRef={guardRef} forService={cls.service_id} initialCustomer={buyerOf(person.value)} onClose={() => setSelling(false)}
        onIssued={(issued) => { setSelling(false); person.change(soldTo(person.value, issued)); pay.choose(issued.id, issued.customer_id); pay.reload(); }} />
    );
  }

  return (
    <PanelShell title="Add booking" onClose={onClose} guardRef={guardRef} busy={saving} dirty={person.touched || !!sessionId} reason={problem}
      primary={{ label: full ? 'Add to waitlist' : 'Add booking', onClick: save, disabled: !!problem, loading: saving }}>
      <FormBody>
        <Field label="Type">
          <Segmented options={[['class', 'Group class'], ['private', 'Private session']]} value="class" onChange={(v) => { if (v === 'private') onPrivateSession(); }} />
        </Field>
        <ClassPersonField person={person} branchId={branchId} id="class-book" allowWalkIn={!full || person.value.walkIn} />
        <Field label="Day">
          <div className="grid grid-cols-7 gap-1" role="group" aria-label="Day">
            {Array.from({ length: DAYS }, (_, i) => addDays(today, i)).map((d) => {
              const on = d === day;
              return (
                <button key={d} type="button" aria-pressed={on} aria-label={formatShortDate(d)} disabled={!classes?.some((c) => c.date === d)} onClick={() => { setDay(d); setSessionId(''); }}
                  className={`h-12 rounded-spa border text-[13px] font-body font-body-medium leading-tight disabled:opacity-40 disabled:cursor-not-allowed ${on ? 'bg-primary text-white border-primary' : 'bg-surface text-text-secondary border-border'}`}>
                  <span className="block text-[11px]">{WEEKDAYS[weekdayOf(d)].slice(0, 3)}</span>{Number(d.slice(8))}
                </button>
              );
            })}
          </div>
        </Field>
        <Field label="Class" required>
          {!classes ? <p className="text-[13px] text-text-secondary">Loading classes…</p> : !classes.length ? <p className="text-[13px] text-text-secondary">No classes in the next two weeks.</p> : (
            <div className="space-y-1.5" role="group" aria-label="Class">
              {classes.filter((c) => c.date === day).map((c) => (
                <button key={c.id} type="button" aria-pressed={c.id === sessionId} onClick={() => setSessionId(c.id)}
                  className={`w-full min-h-[52px] px-3 py-1.5 flex items-center gap-3 text-left rounded-spa border text-[13px] ${c.id === sessionId ? 'border-primary bg-primary/5' : 'border-border hover:bg-background'}`}>
                  <span className="w-16 shrink-0 tabular-nums text-text-secondary">{formatClockTime(hm(c.start_time), use24h)}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-body-medium text-text-primary truncate">{c.name}</span>
                    <span className="block text-[12.5px] text-text-tertiary truncate">{[c.therapist_name, c.room_name, c.price != null && npr(c.price)].filter(Boolean).join(' · ')}</span>
                  </span>
                  <span className={`whitespace-nowrap ${c.booked >= c.spots ? 'text-warning' : 'text-text-secondary'}`}>{c.booked >= c.spots ? 'Full' : `${c.spots - c.booked} free`}</span>
                </button>
              ))}
            </div>
          )}
        </Field>
        {showPay && <PayPicker pay={pay} price={cls.price} onChange={person.renew} onSell={sell && !person.value.walkIn ? () => setSelling(true) : undefined} />}
        {showPay && pay.atStudio && takeMoney && <Checkbox checked={payNow} onChange={(e) => setPayNow(e.target.checked)} label="Take payment now" />}
        {canWait && <p className="text-[13px] text-text-secondary">This class is full. You can add them to the waitlist.</p>}
        <InlineError message={error} />
      </FormBody>
    </PanelShell>
  );
};

export default BookClassPanel;
