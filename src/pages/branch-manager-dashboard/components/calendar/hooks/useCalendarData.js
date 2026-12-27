import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { applyHolds, createHoldStore } from '../heldBookings';
import {
  fetchClassSessions,
  getCalendarBookings,
  getCalendarScreenRaw,
  fetchBlocksForRange,
  fetchTransferOccurrences,
  isTransferFeatureMissing,
  fetchAttendance,
  LEAVE_LIKE_ATTENDANCE_STATUSES,
  updateTherapistOrder,
  updateRoomOrder,
  invalidateBookingDayCounts,
} from '../../../../../services/api';
import { getDateRange } from '../calendarDates';
import { friendlyError } from '../../../../../utils/friendlyError';
import { indexShifts } from '../../../../../services/availabilityShading';

// Calendar data for the visible range: bookings/therapists/rooms, block + transfer occurrences, attendance, the
// blocks/transfers availability flags, and the optimistic column-reorder handlers. Auto-refresh is wired by the
// caller (it needs the panel/drag state that decides when to pause).
export function useCalendarData({ branchId, currentDate, viewMode, withClasses = false }) {
  // Calendar data state
  const [calendarData, setCalendarData] = useState(null);
  // ZNLY-546: dropped / resized cards held at their new place until the save is confirmed (see heldBookings.js)
  const [holdsVersion, setHoldsVersion] = useState(0);
  const holdStore = useRef(null);
  if (!holdStore.current) holdStore.current = createHoldStore(() => setHoldsVersion((v) => v + 1));
  const shownData = useMemo(() => applyHolds(calendarData, holdStore.current.holds), [calendarData, holdsVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  // ZNLY-553: true while ANOTHER range loads (its dated data already dropped); a same-range refresh never sets it.
  const [rangeLoading, setRangeLoading] = useState(false);

  // Attendance indicators
  const [attendanceMap, setAttendanceMap] = useState({});
  // { [therapistId]: { status, checkInTime, checkOutTime } } for the first visible day: feeds today's column-header status line.
  const [attendanceByTherapist, setAttendanceByTherapist] = useState({});
  // Availability rule rows for the visible range, { [therapistId]: { [date]: row } } (therapist_shifts_for_range).
  const [shiftsByTherapist, setShiftsByTherapist] = useState({});

  // False when the DB has no manual_blocks table yet (migration-001 not applied): hides "Add block".
  const [blocksAvailable, setBlocksAvailable] = useState(true);
  // Staff transfers. False when the DB has no transfer tables/RPCs yet (migrations 003–005 not applied).
  const [transfersAvailable, setTransfersAvailable] = useState(true);

  // ── Data fetching ──────────────────────────────────────────

  // The last FULL load (branch + range) and a request counter: a light refresh is only allowed on top of a full load of the same
  // branch and range, and an older response never overwrites a newer one.
  const fullKeyRef = useRef(null);
  const reqRef = useRef(0);
  const lastFetchStartedAtRef = useRef(0); // lets the Realtime refresh skip itself when a refresh already started after the event
  const fullPendingRef = useRef(0); // full loads still in flight: a light refresh then runs as a full one so it cannot discard them

  // ZNLY-551/553: keep the columns (team, rooms, hours) for an empty grid of the new dates, drop everything dated from the old range.
  const dropDatedData = useCallback(() => {
    fullKeyRef.current = null;
    setCalendarData((prev) => prev && { ...prev, bookings: [], classes: [], checkedOutByTherapistAndDate: {}, blockOccurrences: [], transferOccurrences: [] });
    setAttendanceMap({}); setAttendanceByTherapist({}); setShiftsByTherapist({});
  }, []);

  const fetchData = useCallback(async (startDate, endDate, { light = false } = {}) => {
    if (!branchId || !startDate || !endDate) return;
    const key = `${branchId}|${startDate}|${endDate}`;
    const id = ++reqRef.current;
    const startedAt = Date.now();
    lastFetchStartedAtRef.current = startedAt;

    // LIGHT (after a booking change): re-read only the bookings; attendance, blocks, transfers and shifts stay as loaded, and the API
    // reuses the saved branch hours / team / rooms. Without a matching full load it falls through to the full path below.
    if (light && fullKeyRef.current === key && fullPendingRef.current === 0) {
      const [rawLight, classRes] = await Promise.all([
        getCalendarScreenRaw(branchId, startDate, endDate, { light: true, fresh: true }),
        withClasses ? fetchClassSessions(branchId, startDate, endDate) : { data: [] },
      ]);
      if (id !== reqRef.current) return;
      if (classRes.error) { setError(classRes.error.message); return; }
      if (rawLight.error) { setError(friendlyError(rawLight.error, "Couldn't load the calendar.")); return; }
      const result = await getCalendarBookings(branchId, startDate, endDate, { reuseStatic: true, raw: rawLight.data });
      if (id !== reqRef.current) return;
      if (result.error) { setError(friendlyError(result.error, "Couldn't load the calendar.")); return; }
      setError(null);
      setCalendarData((prev) => ({ ...result.data, classes: classRes.data, blockOccurrences: prev?.blockOccurrences || [], transferOccurrences: prev?.transferOccurrences || [] }));
      holdStore.current.settle(startedAt);
      return;
    }

    setLoading(true);
    setError(null);
    fullPendingRef.current += 1;
    // ZNLY-553: the old range's cards never show under the new dates, even for the moment the new range is loading.
    if (fullKeyRef.current !== key) { dropDatedData(); setRangeLoading(true); }

    // ZNLY-495: ONE request (get_calendar_screen) for everything; each function below turns its rows into the same result it always built.
    const [screen, classRes] = await Promise.all([
      getCalendarScreenRaw(branchId, startDate, endDate),
      withClasses ? fetchClassSessions(branchId, startDate, endDate) : { data: [] },
    ]);
    let result; let attResult; let blocksResult; let transferResult; let shiftsResult;
    if (screen.error) {
      result = { data: null, error: screen.error }; attResult = { data: null }; blocksResult = { data: null }; transferResult = { data: null }; shiftsResult = { data: [] };
    } else {
      const raw = screen.data;
      [result, attResult, blocksResult, transferResult] = await Promise.all([
        getCalendarBookings(branchId, startDate, endDate, { raw }),
        fetchAttendance({ branchId, date: startDate, raw }),
        fetchBlocksForRange(branchId, startDate, endDate, raw),
        fetchTransferOccurrences(branchId, startDate, endDate, raw),
      ]);
      shiftsResult = { data: raw.shifts || [] };
    }

    fullPendingRef.current -= 1;
    if (id !== reqRef.current) return; // a newer refresh started while this one was loading
    // A class load that failed is the calendar's load failing: never a calendar that silently has no classes.
    if (result.error || classRes.error) {
      setError(result.error ? friendlyError(result.error, "Couldn't load the calendar.") : classRes.error.message);
      // ZNLY-551: a failed load of ANOTHER range shows an empty grid of the new dates (its dated data was dropped when it started);
      // a failed reload of the SAME range keeps its rows.
      setLoading(false); setRangeLoading(false);
      return;
    }
    fullKeyRef.current = key;

    // Blocks are best-effort: a failure (e.g. DB without migration-001) must not break the calendar.
    const blocksTableMissing = ['PGRST205', '42P01'].includes(blocksResult.error?.code);
    setBlocksAvailable(!blocksTableMissing);
    setTransfersAvailable(!isTransferFeatureMissing(transferResult.error));
    setCalendarData({ ...result.data, classes: classRes.data, blockOccurrences: blocksResult.data || [], transferOccurrences: transferResult.data || [] });
    holdStore.current.settle(startedAt);

    const attMap = {};
    if (attResult.data) {
      for (const a of attResult.data) {
        if (a.status === 'Absent' || LEAVE_LIKE_ATTENDANCE_STATUSES.includes(a.status)) {
          attMap[a.therapistId] = a.status === 'Absent' ? 'Absent' : 'Leave';
        }
      }
    }
    setAttendanceMap(attMap);
    setAttendanceByTherapist(Object.fromEntries((attResult.data || []).filter((a) => a.status).map((a) => [a.therapistId, { status: a.status, checkInTime: a.checkInTime || null, checkOutTime: a.checkOutTime || null }])));
    setShiftsByTherapist(indexShifts(shiftsResult.data));
    setLoading(false); setRangeLoading(false);
  }, [branchId, dropDatedData, withClasses]);

  // Reload when date or view changes
  useEffect(() => {
    if (!branchId) return;
    const { start, end } = getDateRange(currentDate, viewMode);
    fetchData(start, end);
  }, [branchId, currentDate, viewMode, fetchData]);

  const refreshCalendar = useCallback(() => {
    invalidateBookingDayCounts(); // picker counts must reflect what just changed
    const { start, end } = getDateRange(currentDate, viewMode);
    fetchData(start, end);
  }, [currentDate, viewMode, fetchData]);

  // refreshCalendar.light(): after a BOOKING change (move, assign, status, payment, create...). See fetchData.
  const refreshCalendarLight = useCallback(() => {
    invalidateBookingDayCounts();
    const { start, end } = getDateRange(currentDate, viewMode);
    fetchData(start, end, { light: true });
  }, [currentDate, viewMode, fetchData]);
  refreshCalendar.light = refreshCalendarLight;

  const handleTherapistReorder = useCallback(async (orderedIds) => {
    if (!branchId) return;
    // Optimistic: reorder therapists array in local state
    setCalendarData(prev => {
      if (!prev) return prev;
      const therapistMap = {};
      prev.therapists.forEach(t => { therapistMap[t.id] = t; });
      const reordered = orderedIds
        .map(id => therapistMap[id])
        .filter(Boolean);
      // Append any therapists not in orderedIds (safety)
      prev.therapists.forEach(t => {
        if (!orderedIds.includes(t.id)) reordered.push(t);
      });
      return { ...prev, therapists: reordered };
    });

    // Persist to DB
    const { error } = await updateTherapistOrder({ branchId, orderedIds });
    if (error) {
      console.error('[Calendar] Failed to persist therapist order:', error.message);
      refreshCalendar();
    }
  }, [branchId, refreshCalendar]);

  // ── Room column reorder ───────────────────────────────────
  const handleRoomReorder = useCallback(async (orderedIds) => {
    if (!branchId) return;
    // Optimistic: reorder rooms array in local state
    setCalendarData(prev => {
      if (!prev) return prev;
      const roomMap = {};
      prev.rooms.forEach(r => { roomMap[r.id] = r; });
      const reordered = orderedIds
        .map(id => roomMap[id])
        .filter(Boolean);
      // Append any rooms not in orderedIds (safety)
      prev.rooms.forEach(r => {
        if (!orderedIds.includes(r.id)) reordered.push(r);
      });
      return { ...prev, rooms: reordered };
    });

    // Persist to DB
    const { error } = await updateRoomOrder({ branchId, orderedIds });
    if (error) {
      console.error('[Calendar] Failed to persist room order:', error.message);
      refreshCalendar();
    }
  }, [branchId, refreshCalendar]);


  return {
    calendarData: shownData, rawCalendarData: calendarData, setCalendarData, holdBooking: holdStore.current.hold, loading, rangeLoading, error, attendanceMap, attendanceByTherapist, shiftsByTherapist, blocksAvailable, transfersAvailable,
    fetchData, refreshCalendar, handleTherapistReorder, handleRoomReorder, lastFetchStartedAtRef,
  };
}
