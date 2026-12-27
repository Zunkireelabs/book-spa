import React, { useState } from 'react';
import { PanelShell, FormBody, Field, SelectField, Stepper, TimeField, DateField, RadioCards, InfoRows, InlineError, formatShortDate } from 'components/ui/PanelFormKit';
import { changeClass, changeClassWeekly } from '../../../../services/api';
import { useIndustry } from '../../../../hooks/useIndustry';
import { useUse24h } from '../../../../hooks/useUse24h';
import { formatClockTime } from '../../../../utils/clockTime';
import { nepalNow, addDays } from '../../../../utils/nepalTime';
import { WEEKDAYS, weekdayOf, hasStarted, hm } from './classes';
import { ClashList, useStaffAndStudios } from './classFormBits';

// Change one date, one weekday or every class day. With `change` (from a drag) it only confirms the move.
const EditClassPanel = ({ cls, change = null, branchId, onClose, onSaved, guardRef }) => {
  const { staffLabel, locationLabel } = useIndustry();
  const [use24h] = useUse24h();
  const { therapists, rooms, error: loadError } = useStaffAndStudios(branchId);
  const [scope, setScope] = useState('this');
  const [f, setF] = useState(() => ({
    date: change?.date ?? cls.date, weekday: cls.weekday, start: change?.start ?? hm(cls.start_time),
    therapistId: change?.therapistId ?? cls.therapist_id, roomId: change?.roomId ?? cls.room_id, spots: String(cls.spots),
  }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [clash, setClash] = useState(null); // { clashes, total }
  const set = (k) => (v) => { setF((o) => ({ ...o, [k]: v })); setClash(null); setError(''); };

  const weekly = scope !== 'this';
  const dayMoved = f.date !== cls.date;
  // A dropped weekday moves every later class forward 1 to 6 days from its slot, not to the dropped date; 0 = same weekday.
  const shift = change && scope === 'weekday' && dayMoved ? (weekdayOf(f.date) - cls.weekday + 7) % 7 : 0;
  // A weekly change sends only what was changed: null keeps what each day has.
  const diff = {
    weekday: scope !== 'weekday' ? null : change ? (shift ? weekdayOf(f.date) : null) : (f.weekday !== cls.weekday ? f.weekday : null),
    start: f.start !== hm(cls.start_time) ? f.start : null,
    therapistId: f.therapistId !== cls.therapist_id ? f.therapistId : null,
    roomId: f.roomId !== cls.room_id ? f.roomId : null,
    spots: Number(f.spots) !== cls.spots ? Number(f.spots) : null,
  };
  const unchanged = Object.values(diff).every((v) => v == null) && (weekly || !dayMoved);
  const room = rooms.find((r) => r.id === f.roomId);
  const problem = unchanged ? (change && weekly && dayMoved ? 'Use "Only this date" to move it back.' : 'Nothing is changed yet.')
    : !f.start ? 'Pick a start time.'
    : !(Number(f.spots) >= 1) ? 'Enter the number of spots.'
    : room?.capacity > 0 && Number(f.spots) > room.capacity ? `${room.name} holds ${room.capacity}.`
    : !weekly && hasStarted(f.date, f.start) ? 'That time has passed.' : '';

  const save = async (skipClashes = false) => {
    setSaving(true); setError('');
    const r = weekly
      ? await changeClassWeekly({ sessionId: cls.id, allDays: scope === 'all', ...diff, skipClashes })
      : await changeClass({ sessionId: cls.id, date: f.date, start: f.start, therapistId: f.therapistId, roomId: f.roomId, spots: Number(f.spots) });
    setSaving(false);
    if (r.error) { setError(r.error.message); return; }
    if (!r.data.success) { setClash(r.data); return; }
    onSaved(change ? `${cls.name} moved` : `${cls.name} saved`, r.data.people);
  };

  const scopes = [
    { value: 'this', title: 'Only this date' },
    ...(cls.schedule_id ? [
      { value: 'weekday', title: `Every ${WEEKDAYS[cls.weekday]}` },
      ...(change && dayMoved ? [] : [{ value: 'all', title: 'Every class day' }]),
    ] : []),
  ];
  const nameOf = (list, id, fallback) => list.find((x) => x.id === id)?.name || fallback;
  const moves = change ? [
    !weekly && dayMoved && ['Day', `${formatShortDate(cls.date)} → ${formatShortDate(f.date)}`],
    shift > 0 && ['Day', `Every ${WEEKDAYS[cls.weekday]} → Every ${WEEKDAYS[weekdayOf(f.date)]}, from ${formatShortDate(addDays(cls.slot_date, shift))}`],
    diff.start && ['Start time', `${formatClockTime(hm(cls.start_time), use24h)} → ${formatClockTime(f.start, use24h)}`],
    diff.therapistId && [staffLabel, `${cls.therapist_name} → ${nameOf(therapists, f.therapistId, 'another')}`],
    diff.roomId && [locationLabel, `${cls.room_name} → ${nameOf(rooms, f.roomId, 'another')}`],
    ['Bookings on this class that move', String(cls.booked)],
  ] : null;
  // A clashing date with people booked is never skipped (the RPC refuses it too).
  const canSkip = weekly && clash && (clash.total ?? 0) > clash.clashes.length && !clash.clashes.some((x) => x.booked > 0);

  return (
    <PanelShell title={change ? `Move ${cls.name}` : `Edit ${cls.name}`} onClose={onClose} guardRef={guardRef} busy={saving}
      dirty={!change && !unchanged} reason={problem}
      primary={{ label: change ? 'Move' : 'Save', onClick: () => save(false), disabled: !!problem, loading: saving }}>
      <FormBody>
        <InlineError message={loadError} />
        {change && <InfoRows rows={moves} />}
        {scopes.length > 1 && (
          <Field label="What do you want to change?">
            <RadioCards label="What do you want to change?" options={scopes} value={scope} onChange={(v) => { setScope(v); setClash(null); setError(''); if (!change) setF((o) => ({ ...o, date: cls.date, weekday: cls.weekday })); }} />
          </Field>
        )}
        {!change && (
          <>
            {scope === 'this' && <DateField label="Date" min={nepalNow().today} value={f.date} onChange={set('date')} />}
            {scope === 'weekday' && (
              <Field label="Day">
                <SelectField value={f.weekday} onChange={set('weekday')} options={WEEKDAYS.map((label, value) => ({ value, label }))} />
              </Field>
            )}
            <TimeField label="Start time" step={5} value={f.start} onChange={set('start')} />
            <Field label={locationLabel}>
              <SelectField value={f.roomId} onChange={set('roomId')} options={rooms.map((r) => ({ value: r.id, label: r.name }))} placeholder={cls.room_name} />
            </Field>
            <Field label={staffLabel}>
              <SelectField value={f.therapistId} onChange={set('therapistId')} options={therapists.map((t) => ({ value: t.id, label: t.name }))} placeholder={cls.therapist_name} />
            </Field>
            <Field label="Spots" id="class-spots">
              <Stepper id="class-spots" ariaLabel="Spots" min={1} value={f.spots} onChange={set('spots')} />
            </Field>
            <p className="text-xs text-text-secondary">Name, length and price are changed in Classes & sessions, for every class of this type.</p>
          </>
        )}
        <ClashList clashes={clash?.clashes} />
        {canSkip && (
          <button type="button" disabled={saving} onClick={() => save(true)} className="w-full h-10 max-md:h-11 rounded-spa border border-border text-[13px] font-body font-body-medium text-text-primary hover:bg-background disabled:opacity-60">
            {change ? 'Move' : 'Save'} without these dates
          </button>
        )}
        <InlineError message={error} />
      </FormBody>
    </PanelShell>
  );
};

export default EditClassPanel;
