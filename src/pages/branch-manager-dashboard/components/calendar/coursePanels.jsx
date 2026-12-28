import React, { useEffect, useState } from 'react';
import { Field, SelectField, TextInput, TimeField, DateField, MoneyInput, Segmented, InlineError, formatShortDate } from 'components/ui/PanelFormKit';
import Icon from 'components/AppIcon';
import { addCourseDate, bookMakeupClass, fetchAllBranches, fetchClassSessions, fetchPackage } from '../../../../services/api';
import { useIndustry } from '../../../../hooks/useIndustry';
import { addDays, nepalNow } from '../../../../utils/nepalTime';
import { wordBranchCap } from '../../../../utils/industryTerms';
import { round2 } from '../../../../utils/splitTenders';
import { MiniButton, npr } from '../Area/listKit';
import { PackPayFields, PackPayments, usePackPay } from '../Packages/packPayments';
import { ClashList, ClassChoices, ClassDays, useStaffAndStudios } from './classFormBits';
import { AddButton, ClassPersonField } from './classPeople';
import { CLASS_DAYS, hm, roomOption, suggestedCoursePrice } from './classes';

// The parts of the class panel that only a full course has. One payment books every class left, so a place is sold like a pack.

// What one place in a full course costs and how it is paid. The price is the one suggested for the classes left, unless it is changed.
export function useCoursePay(course, name, person) {
  const [price, setPrice] = useState(null); // null = the suggested price
  useEffect(() => setPrice(null), [course?.id]);
  const priceText = price ?? (course ? suggestedCoursePrice(course) : '');
  const total = round2(priceText);
  // a retry of the same sale keeps its request id, so it can never be taken twice; any change is a new sale
  const pay = usePackPay({ total: total || 0, name, onEdit: person.renew, resetKey: course?.id });
  const problem = !course ? 'Loading the course'
    : String(priceText).trim() === '' || !(total >= 0) ? 'Enter the course price'
    : course.price != null && total > course.price ? `The full course costs ${npr(course.price)}`
    : pay.problem;
  return {
    ...pay, priceText, total, problem,
    clear: () => { setPrice(null); pay.clear(); },
    setPrice: (v) => { person.renew(); setPrice(v); },
    sale: () => ({ price: total, paid: pay.now, dueHolder: pay.dueHolder, tenders: pay.now > 0 ? pay.tenders.map((t) => ({ amount: t.amount, payment_mode: t.paymentMode })) : null }),
  };
}

export const courseBooks = (course) => (course.left === course.total ? `Books all ${course.total} classes` : `Books the ${course.left} ${course.left === 1 ? 'class' : 'classes'} left of ${course.total}`);

// "Add to the full course". onJoin(sale) resolves to { error }.
export const CourseJoin = ({ cls, person, busy, onJoin }) => {
  const { course } = cls;
  const pay = useCoursePay(course, person.name, person);
  if (!course.left) return <p className="px-3 py-2.5 border border-border rounded-spa bg-background text-[13px] text-text-secondary">This course has no classes left.</p>;
  const join = async () => { const r = await onJoin(pay.sale()); if (!r.error) pay.clear(); };
  return (
    <div className="border border-border rounded-spa p-3 space-y-3">
      <ClassPersonField person={person} branchId={cls.branch_id} id="course-add" title="Add to the full course" allowWalkIn={false} />
      <p className="text-xs text-text-secondary">{courseBooks(course)}.</p>
      <Field label="Course price" id="course-price" hint="Suggested for the classes left. You can change it.">
        <MoneyInput id="course-price" value={pay.priceText} onChange={pay.setPrice} />
      </Field>
      {person.touched && !person.problem && pay.total > 0 && <PackPayFields pay={pay} id="course" busy={busy} onPay={join} />}
      <AddButton label="Add to class" person={person} problem={pay.problem} busy={busy} onClick={join} />
    </div>
  );
};

// On a date the studio cancelled: the course runs one class longer, or gets a replacement date. Everyone who lost the class is booked on it.
export const MakeUpDate = ({ cls, onAdded }) => {
  const { staffLabel, locationLabel } = useIndustry();
  const [kind, setKind] = useState('extend');
  const [f, setF] = useState({ date: '', start: hm(cls.start_time), therapistId: cls.therapist_id || '', roomId: cls.room_id || '' });
  const [clash, setClash] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const { therapists, rooms, error: loadError } = useStaffAndStudios(cls.branch_id);
  const set = (k) => (v) => { setF((o) => ({ ...o, [k]: v })); setClash(null); setError(''); };
  const extend = kind === 'extend';
  const ready = extend || (f.date && f.start && f.therapistId && f.roomId);

  const save = async () => {
    setSaving(true); setError(''); setClash(null);
    const r = await addCourseDate({ sessionId: cls.id, ...(extend ? {} : f) });
    setSaving(false);
    if (r.error) { setError(r.error.message); return; }
    if (!r.data.success) { setClash(r.data.clashes); return; }
    onAdded(`${cls.name} is made up on ${formatShortDate(r.data.date)}`, r.data.people);
  };

  return (
    <section aria-label="Make up this class" className="border border-border rounded-spa p-3 space-y-3">
      <Field label="Make up this class" hint={extend ? `The course runs one class longer, to ${formatShortDate(cls.course.extend_on)}.` : 'Everyone in the course is booked on the new date.'}>
        <Segmented options={[['extend', 'Extend the course'], ['replace', 'Replacement date']]} value={kind} onChange={(v) => { setKind(v); setClash(null); setError(''); }} />
      </Field>
      {!extend && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <DateField label="Date" min={nepalNow().today} value={f.date} onChange={set('date')} />
            <TimeField label="Start time" step={15} value={f.start} onChange={set('start')} />
          </div>
          <Field label={staffLabel}><SelectField value={f.therapistId} onChange={set('therapistId')} options={therapists.map((t) => ({ value: t.id, label: t.name }))} placeholder={`Pick the ${staffLabel.toLowerCase()}`} /></Field>
          <Field label={locationLabel}><SelectField value={f.roomId} onChange={set('roomId')} options={rooms.map(roomOption)} placeholder={`Pick the ${locationLabel.toLowerCase()}`} /></Field>
          <InlineError message={loadError} />
        </>
      )}
      <ClashList clashes={clash} />
      <InlineError message={error} />
      <MiniButton primary disabled={saving || !ready} onClick={save}>Add class</MiniButton>
    </section>
  );
};

// "Make-up class" of one person: any open class with a free spot, two weeks at a time, at any location this login can see.
export const MakeupPicker = ({ cls, person, onBooked }) => {
  const [branches, setBranches] = useState([]);
  const [branchId, setBranchId] = useState(cls.branch_id);
  const [today] = useState(() => nepalNow().today);
  const [from, setFrom] = useState(today); // the first of the two weeks shown
  const [day, setDay] = useState('');
  const [got, setGot] = useState(null);
  const [sessionId, setSessionId] = useState('');
  const [round, setRound] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { let live = true; fetchAllBranches().then((r) => { if (live) setBranches((r.data || []).filter((b) => b.is_active !== false)); }); return () => { live = false; }; }, []);
  useEffect(() => {
    let live = true;
    setGot(null); setSessionId('');
    fetchClassSessions(branchId, from, addDays(from, CLASS_DAYS - 1)).then((r) => {
      if (!live) return;
      const classes = (r.data || []).filter((c) => c.status === 'open' && c.booked < c.spots && c.id !== cls.id);
      setGot({ error: r.error?.message || '', classes });
      setDay((d) => (classes.some((c) => c.date === d) ? d : classes[0]?.date || ''));
    });
    return () => { live = false; };
  }, [branchId, from, round, cls.id]);

  const page = (n) => { setFrom(addDays(from, n * CLASS_DAYS)); setDay(''); setError(''); };
  const book = async () => {
    setSaving(true); setError('');
    const r = await bookMakeupClass({ bookingId: person.booking_id, sessionId });
    setSaving(false);
    if (r.error) { setError(r.error.message); setRound((n) => n + 1); return; } // someone may have taken the last spot
    const to = got.classes.find((c) => c.id === sessionId);
    onBooked(`${person.name} makes this class up in ${to.name} on ${formatShortDate(to.date)}`);
  };

  return (
    <div className="w-full border border-border rounded-spa p-3 space-y-3">
      {branches.length > 1 && (
        <Field label={wordBranchCap()}><SelectField value={branchId} onChange={(id) => { setBranchId(id); setDay(''); }} options={branches.map((b) => ({ value: b.id, label: b.name }))} /></Field>
      )}
      <Field label="Day" labelExtra={(
        <span className="flex items-center gap-1.5">
          <span className="text-xs text-text-secondary">{formatShortDate(from)} – {formatShortDate(addDays(from, CLASS_DAYS - 1))}</span>
          <MiniButton aria-label="Previous 2 weeks" disabled={saving || from <= today} onClick={() => page(-1)}><Icon name="ChevronLeft" size={14} className={from <= today ? 'opacity-30' : ''} /></MiniButton>
          <MiniButton aria-label="Next 2 weeks" disabled={saving} onClick={() => page(1)}><Icon name="ChevronRight" size={14} /></MiniButton>
        </span>
      )}><ClassDays from={from} classes={got?.classes} value={day} onPick={(d) => { setDay(d); setSessionId(''); }} /></Field>
      {!got ? <p className="text-[13px] text-text-secondary">Loading classes…</p>
        : got.error ? <InlineError message={got.error} />
        : got.classes.length ? <ClassChoices classes={got.classes.filter((c) => c.date === day)} value={sessionId} onPick={setSessionId} />
        : <p className="text-[13px] text-text-secondary">No class with a free spot in these two weeks.</p>}
      <InlineError message={error} />
      <MiniButton primary aria-label={`Book the make-up class for ${person.name}`} disabled={saving || !sessionId} onClick={book}>Book make-up class</MiniButton>
    </div>
  );
};

// The payments and receipt of someone's place, as for any pack. `due` changes after a payment, so the list is read again.
export const CoursePayments = ({ packageId, due }) => {
  const [got, setGot] = useState(null);
  useEffect(() => {
    let live = true;
    fetchPackage(packageId).then((r) => { if (live) setGot(r); });
    return () => { live = false; };
  }, [packageId, due]);
  if (got?.error) return <div className="w-full"><InlineError message="Couldn't load the payments." /></div>;
  if (!got) return <p className="w-full text-[12.5px] text-text-tertiary">Loading payments…</p>;
  return <div className="w-full"><PackPayments pkg={got.data} /></div>;
};
