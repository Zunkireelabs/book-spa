import React, { useCallback, useEffect, useState } from 'react';
import { PanelShell, FormBody, Field, Segmented, InfoRows, InlineError, InlineWarning } from 'components/ui/PanelFormKit';
import { addToClassWaitlist, bookClassSpot, fetchClass, fetchClassSessions, joinCourse } from '../../../../services/api';
import { nepalNow, addDays } from '../../../../utils/nepalTime';
import { CLASS_DAYS, hasStarted } from './classes';
import { ClassChoices, ClassDays } from './classFormBits';
import { npr } from '../Area/listKit';
import SellPackPanel from '../Packages/SellPackPanel';
import { ClassPersonField, buyerOf, soldTo, useClassAccess, useClassPerson } from './classPeople';
import { PayPicker, useClassPay } from './classPay';
import { courseBooks, useCoursePay } from './coursePanels';
import { PackCheckout } from '../Packages/packPayments';
import { Checkbox } from 'components/ui/Checkbox';

// Add menu, Booking: put someone in a class of the next two weeks, or go on to the ordinary booking form for a private session.
const BookClassPanel = ({ branchId, date = null, onClose, onSaved, onChanged, onPrivateSession, guardRef }) => {
  const { takeMoney, sell } = useClassAccess();
  const [today] = useState(() => nepalNow().today);
  const [classes, setClasses] = useState(null);
  const [day, setDay] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [payNow, setPayNow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [joined, setJoined] = useState(null); // their place in the course, being paid
  const [error, setError] = useState('');
  const person = useClassPerson(branchId);

  const load = useCallback(async () => {
    const r = await fetchClassSessions(branchId, today, addDays(today, CLASS_DAYS - 1));
    if (r.error) { setError(r.error.message); setClasses([]); return; }
    const open = r.data.filter((c) => c.status === 'open');
    setClasses(open);
    setDay((d) => d || (open.some((c) => c.date === date) ? date : open[0]?.date) || today);
  }, [branchId, today, date]);
  useEffect(() => { load(); }, [load]);

  const cls = classes?.find((c) => c.id === sessionId);
  const isCourse = !!cls?.course_id;
  const full = !!cls && cls.booked >= cls.spots;
  const canWait = full && !isCourse && !hasStarted(cls.date, cls.start_time);
  const pay = useClassPay(cls && !full && !isCourse ? cls.id : null, person.who.customerId);
  const [selling, setSelling] = useState(false);
  const joins = isCourse && !full && sell; // one payment books every class left, so it is a sale: managers and admins
  const [course, setCourse] = useState(null);
  useEffect(() => {
    setCourse(null);
    if (!joins) return undefined;
    let live = true;
    fetchClass(sessionId).then((r) => { if (!live) return; if (r.error) setError(r.error.message); else setCourse(r.data.course); });
    return () => { live = false; };
  }, [joins, sessionId]);
  const coursePay = useCoursePay(course, person.name, person);
  const picked = person.touched && !person.problem;
  const showPay = !!cls && !full && !isCourse && picked;
  const problem = !person.touched ? 'Pick a customer'
    : person.problem ? person.problem
    : !cls ? 'Pick a class'
    : isCourse && full ? 'This course is full'
    : isCourse && !sell ? 'A manager can add someone to a full course'
    : isCourse && person.value.walkIn ? 'A walk-in cannot join a full course. Pick a customer.'
    : isCourse ? (course && !course.left ? 'This course has no classes left' : coursePay.problem)
    : full && !canWait ? 'This class is full'
    : full ? (person.value.walkIn ? 'A walk-in cannot join the waitlist. Pick a customer.' : '')
    : pay.problem;

  const save = async () => {
    setSaving(true); setError('');
    const base = { sessionId: cls.id, who: person.who, requestId: person.requestId() };
    const r = await (isCourse ? joinCourse({ ...base, courseId: course.id, ...coursePay.sale() }) : full ? addToClassWaitlist(base) : bookClassSpot({ ...base, packageId: pay.packageId }));
    setSaving(false);
    if (r.error) { setError(r.error.message); load(); pay.reload(); onChanged?.(); return; } // someone may have taken the last spot, or the pack's last class: show it
    if (isCourse && coursePay.payNow) { setJoined(r.data.package_id); return; }
    onSaved(canWait ? `${person.name} is on the waitlist for ${cls.name}` : `${person.name} booked in ${cls.name}`,
      showPay && payNow && takeMoney && pay.atStudio ? { sessionId: cls.id, bookingId: r.data.booking_id } : null);
  };

  if (joined) return <PackCheckout packageId={joined} onClose={() => onSaved(`${person.name} booked in ${cls.name}`)} />;
  if (selling) {
    // The pack is saved on its own: if the booking then fails, the customer keeps it.
    return (
      <SellPackPanel guardRef={guardRef} forService={cls.service_id} initialCustomer={buyerOf(person.value)} onClose={() => setSelling(false)}
        onIssued={(issued, _, buyer) => { setSelling(false); person.change(soldTo(issued, buyer)); pay.choose(issued.id, issued.customer_id); pay.reload(); }} />
    );
  }

  return (
    <PanelShell title="New booking" onClose={onClose} guardRef={guardRef} busy={saving} dirty={person.touched || !!sessionId} reason={problem}
      primary={{ label: canWait ? 'Add to waitlist' : 'Book', onClick: save, disabled: !!problem, loading: saving }}>
      <FormBody>
        <InlineError message={error} />
        <Segmented options={[['class', 'Group class'], ['private', 'Private session']]} value="class" onChange={(v) => { if (v === 'private') onPrivateSession(); }} />
        <ClassPersonField person={person} branchId={branchId} id="class-book" allowWalkIn={(!full && !isCourse) || person.value.walkIn} />
        <Field label="Day" required>
          <ClassDays from={today} classes={classes} value={day} onPick={(d) => { setDay(d); setSessionId(''); }} />
        </Field>
        <Field label="Class" required>
          {!classes ? <p className="text-[13px] text-text-secondary">Loading classes…</p> : !classes.length ? <p className="text-[13px] text-text-secondary">No classes in the next two weeks.</p> : (
            <ClassChoices classes={classes.filter((c) => c.date === day)} value={sessionId} onPick={(id) => { setSessionId(id); setError(''); }} />
          )}
        </Field>
        {course && course.left > 0 && (
          <>
            <InfoRows rows={[['Full course', courseBooks(course)], ['To pay', npr(coursePay.total), 'total']]} />
            {picked && coursePay.total > 0 && <Checkbox checked={coursePay.now} onChange={(e) => coursePay.setNow(e.target.checked)} label="Take payment now" />}
          </>
        )}
        {showPay && <PayPicker pay={pay} price={cls.price} onChange={person.renew} onSell={sell && !person.value.walkIn ? () => setSelling(true) : undefined} now={payNow} onNow={takeMoney ? setPayNow : undefined} />}
        {canWait && <InlineWarning message={`This class is full. ${cls.waiting ? `${cls.waiting} already waiting.` : 'No one is waiting yet.'}`} />}
      </FormBody>
    </PanelShell>
  );
};

export default BookClassPanel;
