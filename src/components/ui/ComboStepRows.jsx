import React from 'react';
import CustomSelect from './CustomSelect';
import StaffPickRow from './StaffPickRow';
import StaffPicker from './StaffPicker';
import TimeBoxInput from './TimeBoxInput';
import { formatClockRange } from '../../utils/clockTime';
import { pickedRowStatusMulti, staffDayRanges, clockToMin, rangeLabel } from '../../utils/staffFit';
import { stepStaff, stepRoom, stepStart } from '../../utils/comboStepSave';
import { nepalNow } from '../../utils/customerDirectory';
import { useUse24h } from '../../hooks/useUse24h';

// ZNLY-791: the Assign tab of a COMBO booking. One row per step, each with its own start time, staff and room (the same pickers and Free / Busy
// check as BookingStaffRows). The edits live in the panel (`picks` = { [itemId]: { therapistId, roomId, start } }); a step not in `picks` shows what is saved.
// Only the START is editable: the database derives the step's end from the service's length, and the booking window does not move.

const toHHMM = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

const ComboStepRows = ({
  steps, picks, setPicks, editable, readOnlyReason, date, bookingId, therapists, rooms = [], dayBookings, offStaff, allowOverlap,
  staffLabel, staffLabelPlural, use24h: use24hProp, isWithinBranchHours, branchHoursLabel, error,
}) => {
  const [use24hPref] = useUse24h();
  const use24h = use24hProp ?? use24hPref;
  const staffLower = (staffLabel || 'team member').toLowerCase();
  // Only the field that was edited is kept, so a later Save never re-sends the others from a stale copy (a step moved elsewhere in the meantime).
  const setPick = (s, patch) => setPicks((prev) => ({ ...prev, [s.id]: { ...prev[s.id], ...patch } }));
  return (
    <div className="space-y-4" data-combo-step-rows>
      {steps.map((s) => {
        const staffId = stepStaff(s, picks);
        const room = stepRoom(s, picks);
        const start = stepStart(s, picks);
        const s0 = clockToMin(start);
        const minutes = s.service?.duration_minutes || 60;
        const e0 = s0 != null ? s0 + minutes : null; // same 60-minute fallback as BookingStaffRows
        const endClock = e0 != null ? toHHMM(e0) : '';
        const name = s.service?.name || 'Step';
        const person = staffId ? ((therapists || []).find((t) => t.id === staffId) || (s.therapist?.id === staffId ? s.therapist : null) || { id: staffId, name: 'Unknown' }) : null;
        const people = person ? [person] : [];
        const roomObj = rooms.find((x) => x.id === room) || (s.room?.id === room ? s.room : null);
        const optional = s.service?.requires_therapist === false || roomObj?.requires_therapist === false;
        const info = pickedRowStatusMulti(people, {
          slot: dayBookings && s0 != null ? { start: s0, end: e0 } : null,
          rangesById: dayBookings && date ? staffDayRanges(dayBookings, { date, excludeBookingId: bookingId }) : {},
          offById: offStaff || {}, date, today: nepalNow().today, busyOk: allowOverlap,
        });
        return (
          <div key={s.id} className="rounded-spa-lg border border-border p-3 space-y-2.5" data-combo-step={s.id}>
            <div>
              <p className="text-[13px] font-medium text-text-primary">{name}</p>
              <p className="text-[12px] text-text-secondary" data-step-time>
                {[start ? formatClockRange(start, endClock, use24h) : '', `${minutes} min`].filter(Boolean).join(' · ')}
              </p>
            </div>
            {editable && (
              <div className="space-y-1">
                <label className="text-[12px] text-text-secondary">Start</label>
                <TimeBoxInput value={start} onChange={(val) => setPick(s, { start: val })} />
                {start && isWithinBranchHours && !isWithinBranchHours(start) && (
                  <p className="font-caption text-[11px] text-warning">Outside branch hours{branchHoursLabel ? ` (${branchHoursLabel})` : ''}</p>
                )}
              </div>
            )}
            <StaffPickRow
              key={`${s.id}-${s.therapist_id || ''}`}
              people={people}
              max={1}
              statusLine={editable ? info.statusLine : ''}
              pill={editable ? info.pill : null}
              problem={editable ? info.problem : ''}
              note={editable ? info.note : ''}
              assignedIds={s.therapist_id ? [s.therapist_id] : []}
              assignedNames={s.therapist?.name ? [s.therapist.name] : []}
              disabled={!editable}
              emptyLabel={`Pick ${staffLower}`}
              title={`${staffLabel || 'Team member'} for ${name}`}
              renderPicker={(close) => (
                <StaffPicker
                  people={therapists}
                  selectedIds={staffId ? [staffId] : []}
                  onChange={(next) => { setPick(s, { therapistId: next[0] || '' }); close(); }}
                  max={1}
                  header={{ title: `${staffLabel || 'Team member'} for ${name}`, sub: [name, s0 != null ? rangeLabel(s0, e0) : ''].filter(Boolean).join(' · ') }}
                  onNone={optional ? () => { setPick(s, { therapistId: '' }); close(); } : null}
                  noneLabel={`No ${staffLower} · self-service`}
                  staffLabel={staffLabel || 'Team member'}
                  staffLabelPlural={staffLabelPlural || 'Team'}
                  slot={date && start ? { date, start, end: endClock } : null}
                  serviceId={s.service_id}
                  bookings={dayBookings}
                  excludeBookingId={bookingId}
                  offById={offStaff}
                  assignedIds={s.therapist_id ? [s.therapist_id] : []}
                  disabled={!editable}
                />
              )}
            />
            {editable && rooms.length > 0 && (
              <CustomSelect
                value={room}
                onChange={(val) => setPick(s, { roomId: val })}
                options={[{ value: '', label: 'No room assigned' }, ...rooms.map((x) => ({ value: x.id, label: x.name, searchLabel: x.name }))]}
                placeholder="No room assigned"
                size="md"
                searchable
              />
            )}
          </div>
        );
      })}
      {!editable && readOnlyReason && <p className="text-[12px] text-text-secondary">{readOnlyReason}</p>}
      {error}
    </div>
  );
};

export default ComboStepRows;
