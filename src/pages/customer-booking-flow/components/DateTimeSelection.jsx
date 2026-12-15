import { nepalToday, addDays } from '../../../utils/nepalTime';
import { friendlyError } from '../../../utils/friendlyError';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import Icon from '../../../components/AppIcon';
import { fetchBranchAvailabilityWindow, fetchTherapistAvailabilityWindow, fetchPublicClosedDateRanges, fetchBranchSlotHours, fetchServiceEligibleGenderHeadcount, fetchOpenAnyTimes, getRoomCapacity } from '../../../services/api';
import { useTenant } from '../../../contexts/TenantContext';
import {
  slotRangeForDate,
  getNepalNow,
  getNepalToday,
  minutesToTime24,
  minutesToTime12,
  buildOccupancy,
  isDateInRanges,
} from '../utils/availability';
import { buildTherapistOccupancy, isTherapistFree, anyProfessionalFree } from '../../provider-profile-flow/utils/therapistAvailability';
import Tooltip from 'components/ui/Tooltip';
import { openAnyRows, rejectedByExact } from 'utils/openAnyRows';

// Chip strip and availability fetch both span the branch's full effective window
// (selectedBranch?.advance_booking_days, default 30) — see `effectiveWindow` below.

// Memoized — this renders a full calendar + time-slot grid, and its parent (the "Book
// Your Visit" drawer / booking flow page) re-renders on every scroll animation frame to
// drive the collapsing header (see useScrollCollapse). Without this, the whole calendar
// re-rendered on every one of those frames too, which is what made scrolling feel janky/
// stuttery rather than smooth — same fix as ServiceCard in ServiceSelection.jsx.
const DateTimeSelection = React.memo(function DateTimeSelection({ selectedDateTime, onDateTimeSelect, selectedService, selectedBranch, genderPreference, onGenderPreferenceChange, therapistFilter = null }) {
  const { enableStaffGender, enableRooms, staffLabel, orgSlug } = useTenant();
  const [selectedDate, setSelectedDate] = useState(selectedDateTime?.date || '');
  const [selectedTime, setSelectedTime] = useState(selectedDateTime?.time || '');
  const [therapistCounts, setTherapistCounts] = useState({ male: 0, female: 0 });
  const [availabilityWindow, setAvailabilityWindow] = useState(null); // whole effective window
  const [therapistWindow, setTherapistWindow] = useState(null); // whole effective window, only when therapistFilter is set
  const [therapistWindowError, setTherapistWindowError] = useState(null);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [closedRanges, setClosedRanges] = useState([]);
  const [branchHours, setBranchHours] = useState(null); // branch's own opening hours; null until loaded / on failure (legacy range)

  // Per-branch cap on how far ahead customers can book online (branches.
  // advance_booking_days, migration-303; enforced server-side by
  // check_branch_advance_booking_window()). null/undefined (not yet customized) defers to
  // the same 30-day default the frontend has always hardcoded.
  const effectiveWindow = selectedBranch?.advance_booking_days ?? 30;

  // Fetch therapist counts for the selected branch, scoped to who's actually eligible
  // for selectedService (ZNLY-168 — previously counted every active therapist at the
  // branch regardless of service, so a hairdresser counted the same as a masseuse
  // toward "female availability" for a massage). Real availability is still gated by
  // room capacity below; this remains an advisory gender signal. Skipped while
  // filtering by a specific professional — genderOk is forced true in that case, so
  // this fetch's result would go unused. Depends on !!therapistFilter too (not just
  // branch id) so that when a filter clears mid-session (e.g. a roster refetch
  // failure resets it to null), this re-fires instead of leaving stale
  // {male:0,female:0} counts that would mark every slot unavailable under the
  // gender-preference path.
  useEffect(() => {
    if (!selectedBranch?.id || !selectedService?.id || therapistFilter) return;
    async function fetchTherapistCounts() {
      try {
        const counts = await fetchServiceEligibleGenderHeadcount(orgSlug, selectedBranch.id, selectedService.id);
        setTherapistCounts(counts);
      } catch (err) {
        console.error('[DateTimeSelection] gender headcount fetch failed:', err.message);
      }
    }
    fetchTherapistCounts();
  }, [selectedBranch?.id, selectedService?.id, orgSlug, !!therapistFilter]);

  // Generate the branch's effective advance-booking window (date-chip strip)
  const dates = useMemo(() => {
    const result = [];
    const today = nepalToday();

    for (let i = 0; i < effectiveWindow; i++) {
      // The Nepal calendar day i days from today; labels are read from that date (noon UTC, formatted in UTC) so the device timezone can't shift them.
      const fullDate = addDays(today, i);
      const date = new Date(`${fullDate}T12:00:00Z`);

      const dayName = date.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
      const dayNumber = date.getUTCDate();
      const monthName = date.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });

      result.push({
        dayName,
        dayNumber,
        monthName,
        fullDate,
        isToday: i === 0,
        isWeekend: date.getUTCDay() === 0 || date.getUTCDay() === 6
      });
    }

    return result;
  }, [effectiveWindow]);

  // Fetch the rolling 14-day real-availability window once per branch — replaces the old
  // per-date-click fetch. Duration/service changes don't need a refetch; they only change which
  // of the already-fetched bookings block a candidate slot (computed in `computedDays` below).
  useEffect(() => {
    if (!selectedBranch?.id) return;
    setLoadingSlots(true);
    fetchBranchAvailabilityWindow(selectedBranch.id, dates[0].fullDate, dates[effectiveWindow - 1].fullDate, { serviceId: selectedService?.id, durationMinutes: selectedService?.durationMinutes })
      .then(setAvailabilityWindow)
      .catch((err) => console.error('[DateTimeSelection] availability fetch failed:', err.message))
      .finally(() => setLoadingSlots(false));
  }, [selectedBranch?.id, selectedService?.id, selectedService?.durationMinutes]); // eslint-disable-line react-hooks/exhaustive-deps

  // Staff-configured closed dates (holidays/maintenance) for this branch — blocks the
  // whole day below regardless of room/gender availability, and independent of
  // enableRooms (the capacity RPC only folds these in for room-based tenants).
  useEffect(() => {
    if (!selectedBranch?.id) { setClosedRanges([]); return; }
    fetchPublicClosedDateRanges(selectedBranch.id)
      .then(({ data }) => setClosedRanges(data || []))
      .catch((err) => console.error('[DateTimeSelection] closed-dates fetch failed:', err.message));
  }, [selectedBranch?.id]);

  useEffect(() => {
    if (!selectedBranch?.id) { setBranchHours(null); return; }
    fetchBranchSlotHours(selectedBranch).then(({ data }) => setBranchHours(data || null));
  }, [selectedBranch?.id]);

  // Per-therapist busy rows — only fetched when filtering by a specific professional
  // or "any professional"; every other caller (every other tenant, and this tenant's
  // own gender-preference path) never triggers this at all.
  //
  // On failure, therapistWindowError is set rather than left to a silent console.error:
  // therapistWindow staying null previously made computedDays' therapistOk default to
  // true (nothing to check against), so a fetch failure read as every slot being free —
  // honest handling requires computedDays to treat "we don't know" as unavailable.
  const loadTherapistWindow = () => {
    setTherapistWindowError(null);
    if (!selectedBranch?.id || !therapistFilter) return;
    setTherapistWindow(null);
    fetchTherapistAvailabilityWindow(orgSlug, selectedBranch.id, dates[0].fullDate, dates[effectiveWindow - 1].fullDate)
      .then(setTherapistWindow)
      .catch((err) => {
        console.error('[DateTimeSelection] therapist availability fetch failed:', err.message);
        setTherapistWindowError(friendlyError(err, 'Could not load availability.'));
      });
  };

  useEffect(() => {
    loadTherapistWindow();
  }, [selectedBranch?.id, !!therapistFilter, orgSlug]); // eslint-disable-line react-hooks/exhaustive-deps

  // "Any professional": the server's own answer (the same search create runs) for a day, replacing the per-half-hour estimate below.
  // Loaded for the picked day and the six after it; the estimate stays on screen until a day's answer arrives (no blanking).
  const isAny = !!therapistFilter && !therapistFilter.therapistId;
  const anyRows = isAny && selectedService?.id ? openAnyRows(selectedService, genderPreference) : null;
  const anyKey = anyRows ? `${selectedBranch?.id}|${JSON.stringify(anyRows)}` : null;
  const [anyTimes, setAnyTimes] = useState({ key: null, byDate: {} });
  useEffect(() => {
    if (!isAny || !selectedBranch?.id || !selectedService?.id) return undefined;
    const from = Math.max(0, dates.findIndex((d) => d.fullDate === selectedDate));
    const wanted = dates.slice(from, from + 7).map((d) => d.fullDate);
    const rows = anyRows;   // every selected service, in order (ZNLY-748 F1)
    let cancelled = false;
    (async () => {
      for (const date of wanted) {
        try {
          const times = await fetchOpenAnyTimes(orgSlug, selectedBranch.id, date, rows);
          if (cancelled) return;
          if (times) setAnyTimes((prev) => ({ key: anyKey, byDate: { ...(prev.key === anyKey ? prev.byDate : {}), [date]: new Set(times) } }));
        } catch (err) {
          console.error('[DateTimeSelection] open Any times failed:', err.message);
          return;
        }
      }
    })();
    return () => { cancelled = true; };
  }, [anyKey, selectedDate, orgSlug, dates]); // eslint-disable-line react-hooks/exhaustive-deps
  // The exact answer can land after the customer picked a time the estimate offered: a time it leaves out is unselected here and in the parent,
  // so Continue cannot go on with it (CodeRabbit r2). A time it includes stays selected.
  useEffect(() => {
    if (anyTimes.key === anyKey && rejectedByExact(anyTimes.byDate, selectedDate, selectedTime)) {
      setSelectedTime('');
      onDateTimeSelect({ date: selectedDate, time: '' });
    }
  }, [anyTimes, anyKey, selectedDate, selectedTime]); // eslint-disable-line react-hooks/exhaustive-deps

  // Real, duration-aware, per-room-capacity availability across the whole fetched window.
  const computedDays = useMemo(() => {
    if (!availabilityWindow) return [];

    const rooms = availabilityWindow.rooms || [];
    const { byRoom, byGender, byBranch } = buildOccupancy(availabilityWindow.bookings || []);
    // Start times with no eligible, on-shift, free staff member (staff-availability rule). No reasons are shown to customers.
    const noStaff = new Set(availabilityWindow.noStaffStarts || []);

    const therapistOccupancy = therapistFilter
      ? buildTherapistOccupancy(therapistWindow?.bookings || [])
      : null;

    const duration = selectedService?.durationMinutes || 60;
    // Cap on concurrent anonymous online bookings for this branch (branches.
    // online_booking_capacity) — null/undefined means uncapped. Only applies when no
    // specific staff member will be assigned, which is exactly when
    // check_branch_online_capacity() fires (therapist_id IS NULL). Note "Any
    // professional" (therapistFilter.eligibleIds, no therapistId) still submits a NULL
    // therapist_id, so the cap DOES apply there — hence the check is on therapistId, not
    // on therapistFilter being set at all.
    const onlineCapacity = therapistFilter?.therapistId ? null : (selectedBranch?.online_booking_capacity ?? null);
    const nepalToday = getNepalToday();
    const nepalNow = getNepalNow();
    const nowMinutes = nepalNow.getHours() * 60 + nepalNow.getMinutes();
    const dayList = dates;

    return dayList.map((d) => {
      const isToday = d.fullDate === nepalToday;
      const range = slotRangeForDate(d.fullDate, branchHours); // null = the branch's day off
      const isClosed = isDateInRanges(d.fullDate, closedRanges) || range === null;
      const slots = [];

      for (let start = range ? range.startMin : 0; range && start + duration <= range.endMin; start += 30) {
        const isPast = isToday && start <= nowMinutes;

        let roomAvailable = true;
        if (enableRooms) {
          roomAvailable = rooms.some((room) => {
            const capacity = getRoomCapacity(room);
            for (let offset = 0; offset < duration; offset += 30) {
              const occupied = byRoom[d.fullDate]?.[room.id]?.get(start + offset) || 0;
              if (occupied >= capacity) return false;
            }
            return true;
          });
        }

        let maleAvailable = true;
        let femaleAvailable = true;
        for (let offset = 0; offset < duration; offset += 30) {
          const booked = byGender[d.fullDate]?.get(start + offset) || { male: 0, female: 0 };
          if (therapistCounts.male - booked.male <= 0) maleAvailable = false;
          if (therapistCounts.female - booked.female <= 0) femaleAvailable = false;
        }

        const genderOk = therapistFilter ? true : (
          (genderPreference === 'male' && maleAvailable) ||
          (genderPreference === 'female' && femaleAvailable) ||
          (genderPreference === 'no-preference' && (maleAvailable || femaleAvailable))
        );

        let therapistOk = true;
        if (therapistFilter) {
          if (therapistWindowError) {
            // Fetch failed and we have no busy-row data to check against — treat as
            // unavailable rather than free (see loadTherapistWindow's comment above).
            therapistOk = false;
          } else if (therapistOccupancy) {
            const exact = !therapistFilter.therapistId && anyTimes.key === anyKey ? anyTimes.byDate[d.fullDate] : null;
            therapistOk = therapistFilter.therapistId
              ? isTherapistFree(therapistOccupancy, therapistFilter.therapistId, d.fullDate, start, duration)
              : exact ? exact.has(minutesToTime24(start)) : anyProfessionalFree(therapistOccupancy, therapistFilter.eligibleIds || [], d.fullDate, start, duration);
          }
        }

        // Already at the branch's online cap for any half-hour this service would span —
        // the DB trigger would reject this booking at submit, so grey it out now instead.
        let branchCapacityOk = true;
        if (onlineCapacity !== null) {
          for (let offset = 0; offset < duration; offset += 30) {
            if ((byBranch[d.fullDate]?.get(start + offset) || 0) >= onlineCapacity) {
              branchCapacityOk = false;
              break;
            }
          }
        }

        // Skipped for a specific professional: that person's own busy rows (shift, break, leave) already cover it.
        const staffOk = therapistFilter?.therapistId ? true : !noStaff.has(`${d.fullDate}|${minutesToTime24(start)}`);

        const isAvailable = !isPast && !isClosed && roomAvailable && genderOk && therapistOk && branchCapacityOk && staffOk;

        slots.push({
          time24: minutesToTime24(start),
          time12: minutesToTime12(start),
          maleAvailable,
          femaleAvailable,
          isPast,
          isAvailable,
        });
      }

      return { date: d.fullDate, slots, isClosed };
    });
  }, [availabilityWindow, therapistWindow, therapistWindowError, therapistFilter, anyTimes, anyKey, selectedService?.durationMinutes, genderPreference, enableRooms, therapistCounts, dates, closedRanges, branchHours, selectedBranch?.online_booking_capacity, effectiveWindow]);

  const closedDatesSet = useMemo(() => {
    const set = new Set();
    dates.forEach((d) => { if (isDateInRanges(d.fullDate, closedRanges) || slotRangeForDate(d.fullDate, branchHours) === null) set.add(d.fullDate); });
    return set;
  }, [dates, closedRanges, branchHours]);

  const timeSlots = useMemo(
    () => computedDays.find((d) => d.date === selectedDate)?.slots || [],
    [computedDays, selectedDate]
  );

  // Nearest open slots across the whole fetched window — clicking one jumps straight to that
  // date+time instead of the customer having to browse day by day. Capped at one slot per day so
  // the 3 picks are genuinely different options, not 3 near-identical times an hour apart.
  const nearestSlots = useMemo(() => {
    const picks = [];
    for (const d of computedDays) {
      const earliest = d.slots.find((s) => s.isAvailable);
      if (earliest) picks.push({ ...earliest, date: d.date });
      if (picks.length === 3) break;
    }
    return picks;
  }, [computedDays]);

  const datesWithNoAvailability = useMemo(() => {
    const set = new Set();
    computedDays.forEach((d) => {
      if (!d.slots.some((s) => s.isAvailable)) set.add(d.date);
    });
    return set;
  }, [computedDays]);

  // Some (but not all) slots are taken — distinct from fully booked, so customers can see a day
  // still has openings before they tap into it.
  const datesPartiallyBooked = useMemo(() => {
    const set = new Set();
    computedDays.forEach((d) => {
      const upcoming = d.slots.filter((s) => !s.isPast);
      if (upcoming.length === 0) return;
      const availableCount = upcoming.filter((s) => s.isAvailable).length;
      if (availableCount > 0 && availableCount < upcoming.length) set.add(d.date);
    });
    return set;
  }, [computedDays]);

  const noSlotsInWindow = computedDays.length > 0 && nearestSlots.length === 0;

  // Time slots only render once a date is picked, so the ref isn't attached to
  // anything yet at the moment the click handler runs -- rAF waits one frame for
  // React to commit that new DOM before scrolling to it.
  const timeSlotsRef = useRef(null);
  const scrollToTimeSlots = () => {
    requestAnimationFrame(() => {
      timeSlotsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const handleDateSelect = (date) => {
    setSelectedDate(date);
    setSelectedTime('');
    onDateTimeSelect({ date, time: '' });
    scrollToTimeSlots();
  };

  const handleTimeSelect = (time) => {
    setSelectedTime(time);
    onDateTimeSelect({ date: selectedDate, time });
  };

  const handleQuickPick = (slot) => {
    setSelectedDate(slot.date);
    setSelectedTime(slot.time24);
    onDateTimeSelect({ date: slot.date, time: slot.time24 });
    scrollToTimeSlots();
  };

  const getTherapistIcon = (slot) => {
    if (therapistFilter) return null;
    if (genderPreference === 'male' && slot.maleAvailable) {
      return <Icon name="User" size={12} className="text-blue-600" />;
    } else if (genderPreference === 'female' && slot.femaleAvailable) {
      return <Icon name="User" size={12} className="text-pink-600" />;
    } else if (genderPreference === 'no-preference') {
      if (slot.maleAvailable && slot.femaleAvailable) {
        return <Icon name="Users" size={12} className="text-primary" />;
      } else if (slot.maleAvailable) {
        return <Icon name="User" size={12} className="text-blue-600" />;
      } else if (slot.femaleAvailable) {
        return <Icon name="User" size={12} className="text-pink-600" />;
      }
    }
    return null;
  };

  // Split into date/time parts (rather than one combined string) so the button can
  // always render date on its own line and time on the next — a single wrapped
  // string breaks at whatever width happens to be available, which split "11:30 AM"
  // itself across lines rather than the clean "date, then time" split every card
  // should have.
  const formatQuickPickParts = (slot) => {
    const dateInfo = dates.find((d) => d.fullDate === slot.date);
    const dayLabel = dateInfo?.isToday ? 'Today' : dateInfo ? `${dateInfo.dayName} ${dateInfo.dayNumber}` : slot.date;
    return { dayLabel, time: slot.time12 };
  };

  return (
    <div className="space-y-4">
      {selectedService && (
        <div className="flex items-center gap-2 px-4 py-2 bg-primary/5 border border-primary/10 rounded-spa text-sm">
          <Icon name="Clock" size={14} className="text-primary" />
          <span className="font-body font-body-normal text-text-secondary">
            Showing real availability for <span className="font-body font-body-medium text-text-primary">{selectedService.name}</span>
            {' '}({selectedService.durationMinutes || 60} min){enableRooms ? ' — a slot is only shown open if a room is free for the entire duration.' : '.'}
          </span>
        </div>
      )}

      {therapistFilter && therapistWindowError && (
        <div className="flex items-center justify-between gap-3 px-4 py-2 bg-error/5 border border-error/20 rounded-spa text-sm">
          <span className="font-body font-body-normal text-text-secondary">
            Could not load availability for this professional. No slots are shown until this is retried.
          </span>
          <button
            onClick={loadTherapistWindow}
            className="font-body font-body-medium text-primary hover:text-primary/80 spa-transition-fast shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Gender Preference - only shown for industries that use it, and never alongside
          a specific-professional filter (that already determines who serves this slot) */}
      {enableStaffGender && !therapistFilter && (
        <div className="bg-surface rounded-spa-lg border border-border p-5">
          <h3 className="font-heading font-heading-medium text-base text-text-primary mb-3">
            {staffLabel} Gender Preference
          </h3>
          <div className="grid grid-cols-3 gap-2.5">
            {[
              { value: 'female', label: `Female ${staffLabel}`, icon: 'User', color: 'pink' },
              { value: 'male', label: `Male ${staffLabel}`, icon: 'User', color: 'blue' },
              { value: 'no-preference', label: 'No Preference', icon: 'Users', color: 'primary' }
            ].map((option) => (
              <label
                key={option.value}
                className={`relative flex flex-col items-center text-center gap-1.5 p-3 rounded-spa border cursor-pointer spa-transition-fast shadow-spa-resting hover:shadow-spa-elevated ${
                  genderPreference === option.value
                    ? 'border-primary bg-primary/5 shadow-spa-elevated' :'border-border hover:border-primary/50'
                }`}
              >
                <input
                  type="radio"
                  name="genderPreference"
                  value={option.value}
                  checked={genderPreference === option.value}
                  onChange={(e) => onGenderPreferenceChange(e.target.value)}
                  className="sr-only"
                />
                <div className={`absolute top-1.5 right-1.5 w-4 h-4 rounded-full flex items-center justify-center spa-transition-fast ${
                  genderPreference === option.value
                    ? 'bg-primary'
                    : 'border-2 border-border'
                }`}>
                  {genderPreference === option.value && (
                    <Icon name="Check" size={10} className="text-primary-foreground" />
                  )}
                </div>
                <div className={`w-7 h-7 shrink-0 rounded-full flex items-center justify-center ${
                  option.color === 'pink' ? 'bg-pink-100' :
                  option.color === 'blue' ? 'bg-blue-100' : 'bg-primary/10'
                }`}>
                  <Icon
                    name={option.icon}
                    size={14}
                    className={
                      option.color === 'pink' ? 'text-pink-600' :
                      option.color === 'blue' ? 'text-blue-600' : 'text-primary'
                    }
                  />
                </div>
                <span className="font-body font-body-medium text-xs leading-tight text-text-primary">
                  {option.label}
                </span>
              </label>
            ))}
          </div>
        </div>
      )}

      {/* Quick picks — nearest real openings across the whole window */}
      {!loadingSlots && nearestSlots.length > 0 && (
        <div className="bg-surface rounded-spa-lg border border-border p-4">
          <h3 className="font-heading font-heading-medium text-base text-text-primary mb-3">
            Quick picks — next available
          </h3>
          <div className="grid grid-cols-3 gap-2">
            {nearestSlots.map((slot, i) => {
              const { dayLabel, time } = formatQuickPickParts(slot);
              return (
                <button
                  key={`${slot.date}-${slot.time24}-${i}`}
                  onClick={() => handleQuickPick(slot)}
                  className={`flex flex-col items-center justify-center text-center gap-0.5 px-2 py-1.5 rounded-spa border spa-transition-fast spa-touch-target ${
                    selectedDate === slot.date && selectedTime === slot.time24
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'border-border hover:border-primary/50 text-text-primary'
                  }`}
                >
                  <Icon name="Zap" size={12} className="shrink-0" />
                  <span className="font-body font-body-medium text-xs">{dayLabel}</span>
                  <span className="font-body font-body-medium text-xs">{time}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Date Selection — @container lets this show fewer, bigger columns when it's rendered
          inside a narrow parent (e.g. the v2 booking drawer) and the full 7 columns when it
          has a wide page-width parent (v1), without either caller needing to pass a prop. */}
      <div className="@container bg-surface rounded-spa-lg border border-border p-6">
        <div className="flex items-center justify-between flex-wrap gap-2 mb-4">
          <h3 className="font-heading font-heading-medium text-lg text-text-primary">
            Select date
          </h3>
          {(computedDays.some((d) => !d.slots.some((s) => s.isAvailable)) || datesPartiallyBooked.size > 0) && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-secondary">
              {computedDays.some((d) => !d.slots.some((s) => s.isAvailable)) && (
                <div className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-error inline-block" />
                  <span className="font-caption">Fully booked</span>
                </div>
              )}
              {datesPartiallyBooked.size > 0 && (
                <div className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-warning inline-block" />
                  <span className="font-caption">Limited availability</span>
                </div>
              )}
            </div>
          )}
        </div>
        <div className="grid grid-cols-4 @2xl:grid-cols-7 gap-2">
          {dates.map((date) => {
            const isClosed = closedDatesSet.has(date.fullDate);
            const isFull = !isClosed && datesWithNoAvailability.has(date.fullDate);
            const isPartial = !isClosed && !isFull && datesPartiallyBooked.has(date.fullDate);
            const isSelected = selectedDate === date.fullDate;
            return (
              <button
                key={date.fullDate}
                onClick={() => !isClosed && handleDateSelect(date.fullDate)}
                disabled={isClosed}
                className={`relative flex flex-col items-center py-2 px-1 rounded-spa spa-transition-fast spa-touch-target ${
                  isClosed
                    ? 'bg-background border border-border text-text-secondary/50 cursor-not-allowed opacity-70'
                    : isSelected
                      ? 'bg-primary text-primary-foreground'
                      : isFull
                        ? 'bg-error/5 border border-error/20 text-text-secondary hover:bg-error/10'
                        : isPartial
                          ? 'bg-warning/5 border border-warning/20 text-text-secondary hover:bg-warning/10'
                          : date.isToday
                            ? 'bg-accent/10 text-accent hover:bg-accent/20' :'hover:bg-background text-text-secondary hover:text-text-primary'
                }`}
              >
                {(isClosed || isFull || isPartial) && (
                  <Tooltip label={isClosed ? 'Business closed on this date' : isFull ? 'Fully booked for this service' : 'Limited availability for this service'} className="contents"><span
                    className={`absolute -top-1.5 -right-1.5 px-1.5 py-0.5 rounded-full text-[9px] font-caption font-caption-medium leading-none whitespace-nowrap text-white border ${
                      isSelected ? 'border-primary-foreground/40' : 'border-surface'
                    } ${isClosed ? 'bg-text-secondary' : isFull ? 'bg-error' : 'bg-warning'}`}
                  >
                    {isClosed ? 'Closed' : isFull ? 'Full' : 'Low'}
                  </span></Tooltip>
                )}
                <span className="font-caption font-caption-normal text-[10px] mb-0.5">
                  {date.dayName}
                </span>
                <span className="font-heading font-heading-semibold text-base">
                  {date.dayNumber}
                </span>
                <span className="font-caption font-caption-normal text-[10px]">
                  {date.monthName}
                </span>
                {date.isToday && (
                  <div className={`w-1 h-1 rounded-full mt-0.5 ${isSelected ? 'bg-primary-foreground' : 'bg-accent'}`}></div>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Time Selection — @container: same reasoning as the date grid above, fewer/wider
          columns when this renders inside the narrow v2 drawer than inside the wide v1 page. */}
      {selectedDate && (
        <div ref={timeSlotsRef} className="@container bg-surface rounded-spa-lg border border-border p-6 scroll-mt-20">
          <h3 className="font-heading font-heading-medium text-lg text-text-primary mb-4">
            Available time slots
          </h3>
          {loadingSlots ? (
            <div className="text-center py-8">
              <div className="animate-spin w-8 h-8 border-2 border-primary border-t-transparent rounded-full mx-auto mb-4"></div>
              <p className="font-body font-body-normal text-text-secondary">Checking availability…</p>
            </div>
          ) : (
            <div className="grid grid-cols-4 @sm:grid-cols-6 @2xl:grid-cols-8 gap-2">
              {timeSlots.map((slot) => (
                <button
                  key={slot.time24}
                  onClick={() => slot.isAvailable && handleTimeSelect(slot.time24)}
                  disabled={!slot.isAvailable}
                  className={`aspect-5/4 flex flex-col items-center justify-center py-2 px-1 rounded-spa spa-transition-fast spa-touch-target ${
                    !slot.isAvailable
                      ? 'opacity-50 cursor-not-allowed bg-background text-text-secondary'
                      : selectedTime === slot.time24
                        ? 'bg-primary text-primary-foreground'
                        : 'hover:bg-background text-text-secondary hover:text-text-primary border border-border hover:border-primary/50'
                  }`}
                >
                  <span className="font-body font-body-medium text-xs mb-0.5 whitespace-nowrap">
                    {slot.time12}
                  </span>
                  {slot.isAvailable && (
                    <div className="flex items-center space-x-1">
                      {getTherapistIcon(slot)}
                    </div>
                  )}
                  {slot.isPast && (
                    <span className="font-caption text-[10px] text-text-secondary">Past</span>
                  )}
                </button>
              ))}
            </div>
          )}

          {!loadingSlots && timeSlots.filter(slot => slot.isAvailable).length === 0 && (
            <div className="text-center py-8">
              <Icon name="CalendarX" size={48} className="text-error/60 mx-auto mb-4" />
              <p className="font-body font-body-medium text-text-primary">
                {closedDatesSet.has(selectedDate)
                  ? 'The business is closed on this date.'
                  : datesWithNoAvailability.has(selectedDate)
                    ? 'This day is fully booked for the selected service.'
                    : `No available slots for the selected date${enableStaffGender ? ' and preference' : ''}.`}
              </p>
              <p className="font-caption font-caption-normal text-sm text-text-secondary mt-2">
                Try a different date{enableStaffGender ? ' or gender preference' : ''} — or tap a Quick Pick above.
              </p>
            </div>
          )}
        </div>
      )}

      {/* Empty-window fallback — the whole effective window was fetched eagerly, so if
          nothing's available there's nothing further to check. */}
      {!loadingSlots && noSlotsInWindow && (
        <div className="bg-background rounded-spa p-4 text-center">
          <p className="font-body font-body-normal text-sm text-text-secondary">
            No openings found in the next {effectiveWindow} days for this service.
          </p>
        </div>
      )}

      {/* Legend — meaningless once a specific professional/filter already decides availability */}
      {!therapistFilter && (
        <div className="bg-background rounded-spa p-4">
          <h4 className="font-body font-body-medium text-sm text-text-primary mb-3">
            {staffLabel} availability legend
          </h4>
          <div className="flex flex-wrap gap-4 text-xs">
            <div className="flex items-center space-x-2">
              <div className="w-4 h-4 bg-blue-100 rounded-full flex items-center justify-center">
                <Icon name="User" size={8} className="text-blue-600" />
              </div>
              <span className="font-caption font-caption-normal text-text-secondary">
                Male {staffLabel.toLowerCase()} available
              </span>
            </div>
            <div className="flex items-center space-x-2">
              <div className="w-4 h-4 bg-pink-100 rounded-full flex items-center justify-center">
                <Icon name="User" size={8} className="text-pink-600" />
              </div>
              <span className="font-caption font-caption-normal text-text-secondary">
                Female {staffLabel.toLowerCase()} available
              </span>
            </div>
            <div className="flex items-center space-x-2">
              <div className="w-4 h-4 bg-primary/10 rounded-full flex items-center justify-center">
                <Icon name="Users" size={8} className="text-primary" />
              </div>
              <span className="font-caption font-caption-normal text-text-secondary">
                Both Available
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});

export default DateTimeSelection;
