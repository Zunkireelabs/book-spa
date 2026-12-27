import React, { useCallback, useEffect, useState } from 'react';
import { Checkbox } from 'components/ui/Checkbox';
import { PanelShell, FormBody, Field, Segmented, InlineError } from 'components/ui/PanelFormKit';
import { addToClassWaitlist, bookClassSpot, fetchClassSessions } from '../../../../services/api';
import { nepalNow, addDays } from '../../../../utils/nepalTime';
import { CLASS_DAYS, hasStarted } from './classes';
import { ClassChoices, ClassDays } from './classFormBits';
import NewPackagePanel from '../Packages/NewPackagePanel';
import { ClassPersonField, buyerOf, soldTo, useClassAccess, useClassPerson } from './classPeople';
import { PayPicker, useClassPay } from './classPay';

// Add menu, Booking: put someone in a class of the next two weeks, or go on to the ordinary booking form for a private session.
const BookClassPanel = ({ branchId, onClose, onSaved, onChanged, onPrivateSession, guardRef }) => {
  const { takeMoney, sell } = useClassAccess();
  const [today] = useState(() => nepalNow().today);
  const [classes, setClasses] = useState(null);
  const [day, setDay] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [payNow, setPayNow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const person = useClassPerson(branchId);

  const load = useCallback(async () => {
    const r = await fetchClassSessions(branchId, today, addDays(today, CLASS_DAYS - 1));
    if (r.error) { setError(r.error.message); setClasses([]); return; }
    const open = r.data.filter((c) => c.status === 'open');
    setClasses(open);
    setDay((d) => d || open[0]?.date || today);
  }, [branchId, today]);
  useEffect(() => { load(); }, [load]);

  const cls = classes?.find((c) => c.id === sessionId);
  const course = !!cls?.course_id;
  const full = !!cls && !course && cls.booked >= cls.spots;
  const canWait = full && !hasStarted(cls.date, cls.start_time);
  const pay = useClassPay(cls && !full && !course ? cls.id : null, person.who.customerId);
  const [selling, setSelling] = useState(false);
  const showPay = !!cls && !full && !course && person.touched && !person.problem;
  const problem = !cls ? 'Choose a class.'
    : course ? 'Full course only.'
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
          <ClassDays from={today} classes={classes} value={day} onPick={(d) => { setDay(d); setSessionId(''); }} />
        </Field>
        <Field label="Class" required>
          {!classes ? <p className="text-[13px] text-text-secondary">Loading classes…</p> : !classes.length ? <p className="text-[13px] text-text-secondary">No classes in the next two weeks.</p> : (
            <ClassChoices classes={classes.filter((c) => c.date === day)} value={sessionId} onPick={setSessionId} />
          )}
        </Field>
        {showPay && <PayPicker pay={pay} price={cls.price} onChange={person.renew} onSell={sell && !person.value.walkIn ? () => setSelling(true) : undefined} />}
        {showPay && pay.atStudio && takeMoney && <Checkbox checked={payNow} onChange={(e) => setPayNow(e.target.checked)} label="Take payment now" />}
        {course && <p className="text-[13px] text-text-secondary">This class is part of a full course. Open it in the calendar to add someone to the course.</p>}
        {canWait && <p className="text-[13px] text-text-secondary">This class is full. You can add them to the waitlist.</p>}
        <InlineError message={error} />
      </FormBody>
    </PanelShell>
  );
};

export default BookClassPanel;
