import React, { useEffect, useState } from 'react';
import Icon from '../../../../components/AppIcon';
import { PanelShell, FormBody, Field, SelectField, Stepper, TimeField, DateField, MoneyInput, Segmented, SwitchRow, InlineError, formatShortDate } from 'components/ui/PanelFormKit';
import { createClass, fetchClassTypes, saveClassType } from '../../../../services/api';
import { useIndustry } from '../../../../hooks/useIndustry';
import { nepalNow, addDays } from '../../../../utils/nepalTime';
import { round2 } from '../../../../utils/splitTenders';
import { npr } from '../Area/listKit';
import { WEEKDAYS, weekdayOf, hasStarted, weeklyDates } from './classes';
import { ClashList, ClassTypeFields, EMPTY_TYPE, typeProblem, useCategories, useStaffAndStudios } from './classFormBits';

const NEW = '__new';

// Add a weekly or one-time class, or a full course: a set number of weekly dates sold as one. Short form; the rest sits under "More options", which always shows its values.
const AddClassPanel = ({ branchId, initial = {}, onClose, onSaved, guardRef }) => {
  const { staffLabel, locationLabel } = useIndustry();
  const today = nepalNow().today;
  const day = initial.date && initial.date >= today ? initial.date : today;
  const [start0] = useState(() => ({
    typeId: initial.typeId || '', kind: 'weekly', days: initial.date ? [weekdayOf(day)] : [], date: day, start: initial.time || '',
    therapistId: initial.therapistId || '', roomId: initial.roomId || '', startsOn: day, ends: 'none', count: '12', endsOn: '', spots: null, price: '', makeups: false,
  }));
  const [f, setF] = useState(start0);
  const [type, setType] = useState(EMPTY_TYPE);
  const [types, setTypes] = useState([]);
  const [typesError, setTypesError] = useState('');
  const [more, setMore] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [clash, setClash] = useState(null);
  const { therapists, rooms, loading, error: loadError } = useStaffAndStudios(branchId);
  const categories = useCategories('', (name) => setType((t) => (t.category ? t : { ...t, category: name })));

  useEffect(() => {
    let live = true;
    fetchClassTypes().then(({ data, error: e }) => {
      if (!live) return;
      setTypes(data || []);
      if (e) setTypesError(e.message);
    });
    return () => { live = false; };
  }, []);

  const set = (k) => (v) => { setF((o) => ({ ...o, [k]: v, ...(k === 'roomId' ? { spots: null } : {}) })); setClash(null); setError(''); };
  const isNew = f.typeId === NEW;
  const picked = types.find((t) => t.id === f.typeId);
  const room = rooms.find((r) => r.id === f.roomId);
  const course = f.kind === 'course';
  const weekly = f.kind !== 'once';
  const ends = course ? 'count' : f.ends;
  const noCapacity = !!room && !(room.capacity > 0);
  const spots = f.spots ?? (room?.capacity > 0 ? String(room.capacity) : '');
  const run = { weekdays: f.days, startsOn: f.startsOn, start: f.start };
  const counted = weekly && ends === 'count' ? weeklyDates({ ...run, count: Number(f.count) || 0 }) : null;
  const endsOn = !weekly ? null : ends === 'date' ? f.endsOn || null : ends === 'count' ? counted[counted.length - 1] || null : null;
  const maxEnd = addDays(f.startsOn, 365);

  const problem = (() => {
    if (!f.typeId) return 'Choose a class.';
    if (isNew && typeProblem(type)) return typeProblem(type);
    if (course && !(round2(f.price) > 0)) return 'Enter the course price.';
    if (weekly && !f.days.length) return 'Pick at least one day.';
    if (!f.start) return 'Pick a start time.';
    if (!weekly && hasStarted(f.date, f.start)) return 'That time has passed.';
    if (!f.therapistId) return `Choose the ${staffLabel.toLowerCase()}.`;
    if (!f.roomId) return `Choose the ${locationLabel.toLowerCase()}.`;
    if (!(Number(spots) >= 1)) return 'Enter the number of spots.';
    if (room?.capacity > 0 && Number(spots) > room.capacity) return `${room.name} holds ${room.capacity}.`;
    if (weekly && ends === 'count' && !(Number(f.count) >= 1)) return 'Enter the number of classes.';
    if (weekly && ends === 'count' && counted.length < Number(f.count)) return 'That many classes run past one year. Use fewer.';
    if (weekly && ends === 'date' && !f.endsOn) return 'Pick the last date.';
    if (weekly && ends === 'date' && !weeklyDates({ ...run, endsOn: f.endsOn }).length) return 'No class falls before that date.';
    if (weekly && endsOn > maxEnd) return 'A class can run at most one year ahead.';
    return '';
  })();

  // How many classes "Add without these dates" leaves; null = no end, so not countable.
  const total = !weekly ? 1 : ends === 'count' ? Number(f.count) : ends === 'date' && f.endsOn ? weeklyDates({ ...run, endsOn: f.endsOn }).length : null;
  const left = clash && total != null ? total - clash.length : null;

  const save = async (skipClashes) => {
    setSaving(true); setError('');
    let serviceId = f.typeId;
    let name = picked?.name;
    if (isNew) {
      const made = await saveClassType({ name: type.name.trim(), minutes: Number(type.minutes), price: Number(type.price), category: type.category });
      if (made.error) { setSaving(false); setError(made.error.message); return; }
      serviceId = made.data;
      name = type.name.trim();
      // The type now exists: a clash or error below must not save it a second time.
      setTypes((list) => [...list, { id: made.data, name, duration_minutes: Number(type.minutes), price_npr: Number(type.price), is_active: true }]);
      setF((o) => ({ ...o, typeId: made.data }));
    }
    const r = await createClass({
      branchId, serviceId, weekdays: weekly ? [...f.days].sort() : null, startsOn: weekly ? f.startsOn : null, date: weekly ? null : f.date,
      start: f.start, therapistId: f.therapistId, roomId: f.roomId, spots: Number(spots), endsOn, skipClashes,
      coursePrice: course ? round2(f.price) : null, allowMakeups: course && f.makeups,
    });
    setSaving(false);
    if (r.error) { setError(r.error.message); return; }
    if (!r.data.success) { setClash(r.data.clashes); return; }
    if (course) { onSaved(`${name} added as a full course of ${r.data.created} ${r.data.created === 1 ? 'class' : 'classes'}`); return; }
    onSaved(`${name} added ${weekly ? `every ${[...f.days].sort().map((d) => WEEKDAYS[d]).join(', ')}` : `on ${formatShortDate(f.date)}`}`);
  };

  const summary = [
    weekly && `Starts ${formatShortDate(f.startsOn)}`,
    course && (f.makeups ? 'Make-ups allowed' : 'No make-ups'),
    weekly && !course && (f.ends === 'none' ? 'No end' : f.ends === 'count' ? `${f.count || 0} classes` : f.endsOn ? `Ends ${formatShortDate(f.endsOn)}` : 'No last date yet'),
    spots ? `${spots} spots` : 'Spots not set',
  ].filter(Boolean).join(' · ');
  const spotsField = (
    <Field label="Spots" required id="class-spots">
      <Stepper id="class-spots" ariaLabel="Spots" min={1} max={room?.capacity > 0 ? room.capacity : undefined} value={spots} onChange={set('spots')} />
    </Field>
  );
  const classOptions = [
    { value: NEW, label: '+ New class' },
    ...types.filter((t) => t.is_active || t.id === f.typeId).map((t) => ({ value: t.id, label: t.name })),
  ];

  return (
    <PanelShell title="Add class" onClose={onClose} guardRef={guardRef} busy={saving}
      dirty={JSON.stringify(f) !== JSON.stringify(start0) || !!type.name || !!type.price} reason={problem}
      primary={{ label: 'Add class', onClick: () => save(false), disabled: !!problem || loading, loading: saving }}>
      <FormBody>
        <InlineError message={loadError || typesError} />
        <Field label="Class" required>
          <SelectField value={f.typeId} onChange={set('typeId')} options={classOptions} placeholder="Choose a class" />
        </Field>
        {picked && <p className="text-xs text-text-secondary">{picked.duration_minutes} min{course ? '' : ` · ${npr(picked.price_npr)}`}</p>}
        {isNew && <ClassTypeFields value={type} onChange={setType} categories={categories} />}
        <Field label="Type" hint={course ? 'One payment books every class. No drop-ins.' : undefined}>
          <Segmented options={[['weekly', 'Weekly'], ['once', 'One time'], ['course', 'Full course']]} value={f.kind} onChange={set('kind')} />
        </Field>
        {weekly ? (
          <Field label="Days" required>
            <div className="grid grid-cols-7 gap-1" role="group" aria-label="Days">
              {WEEKDAYS.map((name, d) => {
                const on = f.days.includes(d);
                return (
                  <button key={name} type="button" aria-pressed={on} aria-label={name}
                    onClick={() => set('days')(on ? f.days.filter((x) => x !== d) : [...f.days, d])}
                    className={`h-10 max-md:h-11 rounded-spa border text-[13px] font-body font-body-medium ${on ? 'bg-primary text-white border-primary' : 'bg-surface text-text-secondary border-border'}`}>
                    {name.slice(0, 2)}
                  </button>
                );
              })}
            </div>
          </Field>
        ) : (
          <DateField label="Date" required min={today} value={f.date} onChange={set('date')} />
        )}
        {course && (
          <>
            <Field label="Number of classes" required id="course-count" hint={endsOn ? `Ends ${formatShortDate(endsOn)}.` : undefined}>
              <Stepper id="course-count" ariaLabel="Number of classes" min={1} value={f.count} onChange={set('count')} />
            </Field>
            <Field label="Course price" required id="course-price" hint="For all the classes.">
              <MoneyInput id="course-price" value={f.price} onChange={set('price')} />
            </Field>
          </>
        )}
        <TimeField label="Start time" required step={5} value={f.start} onChange={set('start')} />
        <Field label={staffLabel} required>
          <SelectField value={f.therapistId} onChange={set('therapistId')} options={therapists.map((t) => ({ value: t.id, label: t.name }))} placeholder={`Choose ${staffLabel.toLowerCase()}`} />
        </Field>
        <Field label={locationLabel} required>
          <SelectField value={f.roomId} onChange={set('roomId')} options={rooms.map((r) => ({ value: r.id, label: r.name }))} placeholder={`Choose ${locationLabel.toLowerCase()}`} />
        </Field>
        {noCapacity && spotsField}

        <div className="border border-border rounded-spa">
          <button type="button" aria-expanded={more} onClick={() => setMore((v) => !v)} className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left">
            <span>
              <span className="block text-[13px] font-body font-body-medium text-text-primary">More options</span>
              <span className="block text-xs text-text-secondary">{summary}</span>
            </span>
            <Icon name={more ? 'ChevronUp' : 'ChevronDown'} size={16} className="text-text-secondary shrink-0" />
          </button>
          {more && (
            <div className="px-3 pb-3 space-y-4">
              {weekly && <DateField label="Start from" min={today} value={f.startsOn} onChange={set('startsOn')} />}
              {course && <SwitchRow id="course-makeups" label="Allow make-up classes" description="Staff can book another class for someone who missed one." checked={f.makeups} onChange={set('makeups')} />}
              {weekly && !course && (
                <Field label="Ends">
                  <SelectField value={f.ends} onChange={set('ends')} options={[{ value: 'none', label: 'No end' }, { value: 'count', label: 'After N classes' }, { value: 'date', label: 'On a date' }]} />
                </Field>
              )}
              {f.kind === 'weekly' && f.ends === 'count' && (
                <Field label="Number of classes" id="class-count">
                  <Stepper id="class-count" ariaLabel="Number of classes" min={1} value={f.count} onChange={set('count')} />
                </Field>
              )}
              {f.kind === 'weekly' && f.ends === 'date' && <DateField label="Last date" min={f.startsOn} max={maxEnd} value={f.endsOn} onChange={set('endsOn')} />}
              {!noCapacity && spotsField}
            </div>
          )}
        </div>

        <ClashList clashes={clash} />
        {clash && weekly && (left == null || left > 0) && (
          <button type="button" disabled={saving || !!problem} onClick={() => save(true)} className="w-full h-10 max-md:h-11 rounded-spa border border-border text-[13px] font-body font-body-medium text-text-primary hover:bg-background disabled:opacity-60">
            Add without these dates{left != null ? ` (${left} ${left === 1 ? 'class' : 'classes'} left)` : ''}
          </button>
        )}
        <InlineError message={error} />
      </FormBody>
    </PanelShell>
  );
};

export default AddClassPanel;
