import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { refreshLight } from '../refreshLight';
import { grabOffset, timeFromPointerY } from '../calendarLayout';
import { edgeSpeed, edgeAcceleration } from '../scrollAxisLock';
import { useSensor, useSensors } from '@dnd-kit/core';
import { MouseOnlyPointerSensor, FingerSensor } from '../touchAwareSensor';
import {
  updateBlock,
  rescheduleBooking,
  SEEN_COLUMNS,
  assignTherapist,
  assignComboLine,
} from '../../../../../services/api';
import { findBlockOverlap, describeBlockOverlap } from '../../../../../utils/blockOverlap';
import { HOUR_HEIGHT } from '../CalendarGrid';
import { formatTimeFromSlot, calculateEndTime, bookingLengthMinutes, dropColumnId } from '../calendarDates';
import { movedCardKey } from '../moveMode';
import { isCheckedOutBlockedSlot } from '../calendarSlots';
import { useAvailabilityGuard } from '../../../../../contexts/AvailabilityOverrideContext';
import { teamMemberLower } from '../../../../../utils/industryTerms';
import { CAL_STEP_MIN } from '../../../../../utils/calendarStep';
import { heldPatchFor, peopleMainFirst, swapSlice } from '../heldBookings';

// Drag-and-drop for the calendar grid: sensors, pointer tracking, drag start/move/over/end, block drag, the
// cross-column confirm state and its execution.
export function useCalendarDnd({ calendarData, rawCalendarData, setCalendarData, holdBooking, columnMode, refreshCalendar, showToast, showGuide, gridRef }) {
  // A refused move: the ✦ guidance card (or the calm system card). Falls back to a toast when no card host is wired.
  const failWith = (error, fallback) => (showGuide ? showGuide(error, {}, 'calendar-move') : showToast(error?.message || fallback, 'error'));
  const { guard } = useAvailabilityGuard();
  // Drag state
  const [activeDragId, setActiveDragId] = useState(null);
  const [activeDragBooking, setActiveDragBooking] = useState(null);
  const [overSlotData, setOverSlotData] = useState(null); // { hour, minute, day }
  const [isRescheduling, setIsRescheduling] = useState(false);
  const [dragGrabOffset, setDragGrabOffset] = useState(0); // Y offset from card top where user grabbed

  // Cross-column reassignment confirmation
  const [pendingReassign, setPendingReassignState] = useState(null);
  const pendingRef = useRef(null);
  const dataRef = useRef(calendarData);
  dataRef.current = calendarData;
  // ZNLY-546: a drop that opens the confirm dialog holds the card at its new place at once (no snap-back while the dialog is open).
  // Replacing or clearing the pending drop (Cancel) releases the hold, so the card returns; Confirm takes the hold over (takePending).
  const setPendingReassign = useCallback((p) => {
    if (pendingRef.current?.release && pendingRef.current !== p) pendingRef.current.release(false);
    let next = p;
    const seen = p ? (p.seen || (pickedRef.current?.bookingId === p.bookingId ? pickedRef.current.seen : null) || seenRow(p.bookingId)) : null; // what the user saw, for the write's conditions (C16)
    if (p && holdBooking) {
      // what the held card shows while the dialog waits (a shared drag changes people only: migration 507)
      const patch = heldPatchFor(p);
      // the people on the booking BEFORE the hold changes what the grid shows (the confirm computes the new list from these)
      const therapistIdsBefore = p.therapistIdsBefore || peopleMainFirst(dataRef.current?.bookings?.find((b) => b.id === p.bookingId));
      next = { ...p, seen, therapistIdsBefore, release: holdBooking(p.bookingId, patch) };
    } else if (p) next = { ...p, seen };
    pendingRef.current = next;
    setPendingReassignState(next);
  }, [holdBooking]);
  // the booking row as the server last told us (no holds): only the columns the write is conditioned on
  const seenRow = (id) => { const b = rawRef.current?.bookings?.find((x) => x.id === id); return b ? { ...Object.fromEntries(SEEN_COLUMNS.map((c) => [c, b[c] ?? null])), ...(Array.isArray(b.booking_therapists) ? { staff_ids: [...new Set([b.therapist_id, ...peopleMainFirst(b)].filter(Boolean))] } : {}) } : undefined; }; // staff_ids (ZNLY-704): the people seen, so a colleague's add/remove refuses a stale swap
  const takePending = () => { const p = pendingRef.current; pendingRef.current = null; setPendingReassignState(null); return p; };

  const [activeDragBlock, setActiveDragBlock] = useState(null);

  // ZNLY-666: mouse / pen = 5 px as always; a finger holds 250 ms to pick + drag in one movement, the picked card then drags after 5 px.
  const sensors = useSensors(
    useSensor(MouseOnlyPointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(FingerSensor),
  );

  // ── Touch move mode (ZNLY-666) ────────────────────────────
  // picked = { cardKey, bookingId, origin: { booking, therapistIds }, sig }: the card a finger long-pressed. A drop while picked is a DRAFT
  // (pendingReassign.draft: held at the new spot, no dialog) that always reads "from" the origin; the bar's Confirm opens the usual dialog.
  const [picked, setPicked] = useState(null);
  const pickedRef = useRef(null);
  pickedRef.current = picked;
  const [touchDrag, setTouchDrag] = useState(false);
  const sigOf = (b) => JSON.stringify(b ? [b.date, b.start_time, b.end_time, b.therapist_id, b.room_id, b.status, b.payment_status, b.is_locked, (b.booking_therapists || []).map((x) => [x.therapist_id, x.start_time, x.end_time]).sort((x, y) => String(x[0]).localeCompare(String(y[0])))] : null); // rows sorted: the server's row order never counts as a change
  const cancelMove = useCallback(() => { setPendingReassign(null); setPicked(null); }, [setPendingReassign]);
  const pickBooking = useCallback((booking, cardKey) => {
    if (pendingRef.current && !pendingRef.current.draft) return; // a confirm is open
    const bookingId = booking.bookingId || booking.id;
    const raw = rawRef.current?.bookings?.find((b) => b.id === bookingId); // data without holds: what the server has
    setPendingReassign(null); // a previous pick's draft goes home first
    setPicked({ cardKey, bookingId, origin: { booking, therapistIds: peopleMainFirst(raw) }, sig: sigOf(raw), seen: seenRow(bookingId) });
  }, [setPendingReassign]);
  // is this drag the PICKED card (or the picked card drawn in its new column)? By card, never by booking: another card of the same booking is its own pick.
  const isPickedCard = (id) => {
    const pk = pickedRef.current; if (!pk) return false;
    if (id === pk.cardKey) return true;
    const pd = pendingRef.current;
    return !!pd && !pd.timeOnly && id === movedCardKey(pk.cardKey, pd.bookingId, pd.targetColId);
  };
  const dragFromPickRef = useRef(false); // this drag began on a picked card
  const confirmMove = useCallback(() => { const p = pendingRef.current; if (p?.draft) setPendingReassign({ ...p, draft: false }); }, [setPendingReassign]);
  const backToDraft = useCallback(() => { const p = pendingRef.current; if (p) setPendingReassign({ ...p, draft: true }); }, [setPendingReassign]);
  // sig is read from the data without holds (our own hold must not look like someone else's change)
  const rawRef = useRef(rawCalendarData);
  rawRef.current = rawCalendarData;
  useEffect(() => {
    if (!picked) return;
    const raw = rawCalendarData?.bookings?.find((b) => b.id === picked.bookingId);
    if (!raw || sigOf(raw) !== picked.sig) { cancelMove(); showToast('This booking just changed. Move it again.', 'info'); }
  }, [rawCalendarData]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!picked) return undefined;
    const onKey = (e) => { if (e.key === 'Escape' && !(pendingRef.current && !pendingRef.current.draft)) cancelMove(); };
    const onHide = () => { if (document.hidden && !(pendingRef.current && !pendingRef.current.draft)) cancelMove(); }; // an open confirm keeps its typed reason (the write is compared, so a late Confirm is safe)
    document.addEventListener('keydown', onKey);
    document.addEventListener('visibilitychange', onHide);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('visibilitychange', onHide); };
  }, [!!picked, cancelMove]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ref to track current pointer Y position during drag (synchronous updates)
  const pointerYRef = useRef(null);
  const pointerXRef = useRef(null);
  const fingerIdRef = useRef(null); // identifier of the touch that started the current drag

  // Track pointer position during drag
  useEffect(() => {
    if (!activeDragId) {
      pointerYRef.current = null;
      return;
    }

    // a mouse / pen follows its pointer; a finger drag follows ONLY the finger that started it (a second finger never steers it)
    const onPointer = (e) => { if (e.pointerType !== 'touch') pointerYRef.current = e.clientY; };
    const onTouch = (e) => {
      const t = [...(e.touches || [])].find((x) => x.identifier === fingerIdRef.current);
      if (t) { pointerYRef.current = t.clientY; pointerXRef.current = t.clientX; }
    };
    document.addEventListener('pointermove', onPointer);
    document.addEventListener('touchmove', onTouch, { passive: true });
    return () => { document.removeEventListener('pointermove', onPointer); document.removeEventListener('touchmove', onTouch); };
  }, [activeDragId]);

  // ZNLY-666 R6: a finger near an edge of the VISIBLE times / staff area scrolls the grid (strips a true 48 px: below the sticky header, right of the
  // sticky time gutter), faster nearer the edge, never more than one staff column per 400 ms, and it stops the moment the finger leaves.
  useEffect(() => {
    if (!activeDragId || !touchDrag) return undefined;
    const sc = gridRef.current?.closest?.('.calendar-grid-scroll');
    if (!sc) return undefined;
    // ZNLY-696: touch screens have two scrollers (sideways = sc, up/down = .cal-vscroll); a mouse screen has one (sc). Column snap is switched off while a card is carried by CalendarGrid (scroll-snap-type follows `cardActive`).
    const vs = sc.querySelector('.cal-vscroll') || sc;
    let raf = null; let last = null;
    const tick = (now) => {
      raf = requestAnimationFrame(tick);
      const dt = last == null ? 0 : Math.min(50, now - last); last = now;
      const r = sc.getBoundingClientRect();
      const lo = { x: r.left + (Number(sc.dataset.stickyLeft) || 0), y: r.top + (sc.querySelector('.sticky.top-0')?.getBoundingClientRect().height || 0) };
      const colW = sc.querySelector('[data-col-id]')?.getBoundingClientRect().width || 0;
      const accel = edgeAcceleration(colW);
      const sx = edgeSpeed(pointerXRef.current, lo.x, r.right, accel);
      const sy = edgeSpeed(pointerYRef.current, lo.y, r.bottom, accel);
      if (sx) sc.scrollLeft += sx * dt;
      if (sy) vs.scrollTop += sy * dt;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [activeDragId, touchDrag, gridRef]);

  // Calculate time slot from pointer Y position
  const calculateTimeFromPointer = useCallback((overData) => {
    if (!overData || !gridRef.current || pointerYRef.current === null) {
      return null;
    }

    const { day, colId, openHour } = overData;
    const gridRect = gridRef.current.getBoundingClientRect();

    // The card's TOP edge (pointer minus where it was grabbed) decides the slot, to the nearest 5 minutes (matches click + hover label). The live
    // effective hour height is read off the grid DOM, so drag-drop stays accurate at any zoom level.
    const effectiveHourHeight = parseFloat(gridRef.current.dataset.hourHeight) || HOUR_HEIGHT;
    const { hour, minute } = timeFromPointerY({ pointerY: pointerYRef.current, gridTop: gridRect.top, grabOffset: dragGrabOffset, hourHeight: effectiveHourHeight, openHour, step: CAL_STEP_MIN });

    return { day, colId, hour, minute };
  }, [dragGrabOffset]);

  // ── Drag and Drop Handlers ────────────────────────────────

  const handleDragStart = useCallback((event) => {
    const { active, activatorEvent } = event;
    setActiveDragId(active.id);
    const finger = activatorEvent?.type === 'touchstart';
    setTouchDrag(finger);
    const startY = activatorEvent?.clientY ?? activatorEvent?.touches?.[0]?.clientY;
    fingerIdRef.current = finger ? activatorEvent.touches?.[0]?.identifier ?? null : null;
    pointerYRef.current = startY ?? null;
    pointerXRef.current = activatorEvent?.clientX ?? activatorEvent?.touches?.[0]?.clientX ?? null;
    // a finger's hold on a booking card picks it (move mode) and the same movement carries on dragging it
    const heldBooking = active.data.current?.booking;
    // one move at a time: a hold on ANOTHER card first sends the picked one home, then picks this one (no dialog for either)
    // (a card or an overflow "+N" row that holds a booking: both are picked the same way)
    // a combo step is its own drag target (assign_combo_line); the held-pick move mode is keyed by booking, so a combo card never enters it
    const startsPick = !!(finger && heldBooking && !heldBooking.isCombo && activatorEvent.target?.closest?.('[data-booking-card],[data-hold-drag]'));
    if (startsPick && !isPickedCard(active.id)) {
      navigator.vibrate?.(10);
      pickBooking(active.data.current.booking, active.id);
    }
    dragFromPickRef.current = startsPick;

    if (active.data.current?.type === 'manual-block') {
      setActiveDragBlock(active.data.current.block);
      // Align the block's TOP edge with the slot (not wherever on the block the cursor grabbed it).
      // Same method as bookings below: expected top from the start time (the drop math has no TOP_PAD).
      const blk = active.data.current.block;
      if (blk?.fromTime && gridRef.current) {
        const gridRect = gridRef.current.getBoundingClientRect();
        const openHour = parseInt(gridRef.current.dataset?.openHour || '9', 10);
        const hourHeight = parseFloat(gridRef.current.dataset?.hourHeight || '72');
        const [bh, bm] = blk.fromTime.split(':').map(Number);
        const expectedTop = gridRect.top + (((bh - openHour) * 60 + bm) / 60) * hourHeight;
        setDragGrabOffset((startY ?? expectedTop) - expectedTop);
      } else {
        setDragGrabOffset(0);
      }
      return;
    }

    const booking = active.data.current?.booking;
    if (booking) {
      setActiveDragBooking(booking);
    }

    // Calculate how far down the card the user grabbed
    // This offset is used to align the card's TOP edge with the time slot
    const cursorY = startY ?? 0;

    // Calculate expected card top position based on booking's start time
    // This is more reliable than trying to get the DOM element's position
    if (booking?.startTime && gridRef.current) {
      const ds = gridRef.current.dataset;
      setDragGrabOffset(grabOffset({ cursorY, gridTop: gridRef.current.getBoundingClientRect().top, openHour: parseInt(ds?.openHour || '9', 10), hourHeight: ds?.hourHeight || '120', startTime: booking.startTime }));
    } else {
      setDragGrabOffset(0);
    }
  }, [pickBooking]);

  // Called on every mouse move during drag - calculates time from position
  const handleDragMove = useCallback((event) => {
    const { over } = event;
    if (!over?.data?.current) {
      setOverSlotData(null);
      return;
    }

    const timeData = calculateTimeFromPointer(over.data.current);
    if (timeData) {
      setOverSlotData(timeData);
    }
  }, [calculateTimeFromPointer]);

  // Called when hovering over a new droppable (less frequent than dragMove)
  const handleDragOver = useCallback((event) => {
    const { over } = event;
    if (!over?.data?.current) {
      setOverSlotData(null);
      return;
    }

    const timeData = calculateTimeFromPointer(over.data.current);
    if (timeData) {
      setOverSlotData(timeData);
    }
  }, [calculateTimeFromPointer]);

  // Build column name lookup maps for confirmation dialog
  const colNameMap = useMemo(() => {
    const map = { unassigned: 'Unassigned' };
    if (calendarData?.therapists) {
      for (const t of calendarData.therapists) map[t.id] = t.name;
    }
    if (calendarData?.rooms) {
      for (const r of calendarData.rooms) map[r.id] = r.name;
    }
    return map;
  }, [calendarData]);

  // Drag a block to a new day/time/column. Scoped to this occurrence (a recurring block's dragged
  // occurrence spins off its own one-off row). Declared above handleDragEnd because that callback's
  // dependency array references it eagerly.
  const handleMoveManualBlock = useCallback(async (block, newDate, newStartTime, targetColId) => {
    const patch = { blockId: block.blockId, scope: 'this', occurrenceDate: block.day, blockDate: newDate, startTime: newStartTime };
    // A whole-branch block renders one copy per column — moving whichever copy was grabbed must only
    // change day/time, never narrow it to that one column.
    if (!block.isWholeBranch) {
      if (columnMode === 'therapist') {
        patch.therapistId = targetColId === 'unassigned' ? null : targetColId;
      } else if (columnMode === 'room') {
        patch.roomId = targetColId === 'unassigned' ? null : targetColId;
      }
    }
    const result = await updateBlock(patch);
    if (result.error) {
      showToast(result.error.message || 'Failed to move block.', 'error');
      return;
    }
    refreshCalendar();
  }, [columnMode, refreshCalendar]);

  const handleDragEnd = useCallback((event) => {
    const { active, over } = event;
    // a finger that drifted < 8 px between hold and lift is a hold, not a move (no draft, no saved block)
    if (event.activatorEvent?.type === 'touchstart' && Math.hypot(event.delta?.x || 0, event.delta?.y || 0) < 8) {
      setActiveDragId(null); setActiveDragBooking(null); setActiveDragBlock(null); setOverSlotData(null); setDragGrabOffset(0); setTouchDrag(false);
      return;
    }

    if (active.data.current?.type === 'manual-block') {
      const finalTimeData = over?.data?.current
        ? calculateTimeFromPointer(over.data.current)
        : overSlotData;
      const block = active.data.current.block;
      setActiveDragId(null);
      setActiveDragBlock(null);
      setOverSlotData(null);
      setDragGrabOffset(0);

      if (!finalTimeData || finalTimeData.hour === undefined) return;
      const { day: newDate, colId: targetColId, hour, minute } = finalTimeData;
      const newStartTime = formatTimeFromSlot(hour, minute);
      const sourceColId = block.colId || 'unassigned';
      const effectiveTargetColId = dropColumnId(targetColId, sourceColId);
      if (newDate === block.day && newStartTime === block.fromTime.slice(0, 5) && effectiveTargetColId === sourceColId) {
        return; // no change
      }
      handleMoveManualBlock(block, newDate, newStartTime, effectiveTargetColId);
      return;
    }

    // A booking dropped on another day of the Month / Week / 4-Day lists: same time and staff, new date (the usual confirm dialog follows).
    const dayDrop = over?.data?.current?.type === 'day-cell' ? over.data.current.day : null;
    if (dayDrop && active.data.current?.booking) {
      const booking = active.data.current.booking;
      setActiveDragId(null); setActiveDragBooking(null); setOverSlotData(null); setDragGrabOffset(0);
      if (booking.date === dayDrop) return;
      if (booking.isShared) { showToast("A booking with more than one staff member can't change day by dragging yet.", 'info'); return; }
      const sourceColId = columnMode === 'therapist' ? (booking.therapistId || 'unassigned') : (booking.roomId || 'unassigned');
      setPendingReassign({
        booking, bookingId: booking.bookingId || booking.id, newDate: dayDrop,
        newStartTime: booking.startTime.slice(0, 5), newEndTime: booking.endTime.slice(0, 5), durationMinutes: bookingLengthMinutes(booking),
        targetColId: sourceColId, sourceColId, targetColName: colNameMap[sourceColId] || sourceColId, sourceColName: colNameMap[sourceColId] || sourceColId,
        type: columnMode, timeChanged: true, timeOnly: true,
      });
      return;
    }

    // Capture final position before clearing state
    // Fallback to last overSlotData if over is null (same-column drag may not trigger new over)
    const finalTimeData = over?.data?.current
      ? calculateTimeFromPointer(over.data.current)
      : overSlotData;

    // If not dropped on a valid target, just clear state
    if (!active.data.current?.booking || !finalTimeData) {
      setActiveDragId(null);
      setActiveDragBooking(null);
      setOverSlotData(null);
      setDragGrabOffset(0);
      return;
    }

    // ZNLY-666: a picked card's later drags still read "from" where it started (its card is drawn at the held spot)
    const pk = pickedRef.current && isPickedCard(active.id) ? pickedRef.current : null; // by card (its key follows its column once it is held there)
    if (!pk && dragFromPickRef.current) { // the pick was cancelled while the finger was down (the booking changed): this drop stages nothing
      dragFromPickRef.current = false;
      setActiveDragId(null); setActiveDragBooking(null); setOverSlotData(null); setDragGrabOffset(0); setTouchDrag(false);
      return;
    }
    const booking = pk ? pk.origin.booking : active.data.current.booking;
    const stage = (p) => setPendingReassign(pk ? { ...p, draft: true, therapistIdsBefore: pk.origin.therapistIds } : p);
    const { day: newDate, colId: targetColId, hour, minute } = finalTimeData;

    if (hour === undefined || minute === undefined) {
      setActiveDragId(null);
      setActiveDragBooking(null);
      setOverSlotData(null);
      setDragGrabOffset(0);
      return;
    }

    const newStartTime = formatTimeFromSlot(hour, minute);
    const bookingId = booking.bookingId || booking.id;

    // Determine source column based on column mode
    // For shared bookings, use the column-specific therapist ID
    const sourceColId = columnMode === 'therapist'
      ? (booking._colTherapistId || booking.therapistId || 'unassigned')
      : (booking.roomId || 'unassigned');
    const effectiveTargetColId = dropColumnId(targetColId, sourceColId);

    const isCrossColumn = sourceColId !== effectiveTargetColId;

    // Check if anything actually changed
    const oldTime = booking.startTime?.slice(0, 5);
    const oldDate = booking.date;
    if (oldTime === newStartTime && oldDate === newDate && !isCrossColumn) {
      setActiveDragId(null);
      setActiveDragBooking(null);
      setOverSlotData(null);
      setDragGrabOffset(0);
      if (pk && pendingRef.current?.draft) setPendingReassign(null); // dropped back on the start: nothing to confirm
      return; // No change
    }

    // Calculate new end time
    const durationMinutes = bookingLengthMinutes(booking);
    const newEndTime = calculateEndTime(hour, minute, durationMinutes);

    // Clear drag state
    setActiveDragId(null);
    setActiveDragBooking(null);
    setOverSlotData(null);
    setDragGrabOffset(0);

    // A booking with 2+ staff only changes PEOPLE by drag: the time never moves (change it from the booking panel). Its card carries the person's own slice,
    // so the dialog shows that slice: the person it moves to takes it (migration 507). The date is the booking's own; no time is sent.
    const sharedPeopleOnly = columnMode === 'therapist' && !!booking.isShared && !!booking._colTherapistId;
    const stageDate = sharedPeopleOnly ? booking.date : newDate;
    const stageStart = sharedPeopleOnly ? swapSlice(booking)[0] : newStartTime;
    const stageEnd = sharedPeopleOnly ? swapSlice(booking)[1] : newEndTime;

    if (columnMode === 'therapist' && isCrossColumn) {
      if (isCheckedOutBlockedSlot(calendarData?.checkedOutByTherapistAndDate, effectiveTargetColId, newDate, hour, minute)) {
        showToast(`This ${teamMemberLower()} has already checked out for the day and is not bookable after their check-out time.`, 'error');
        return;
      }
    }

    const manualBlockOnDrop = findBlockOverlap([...(calendarData?.blockOccurrences || []), ...(calendarData?.transferOccurrences || [])], {
      date: newDate,
      startTime: newStartTime,
      endTime: newEndTime,
      therapistId: columnMode === 'therapist' ? effectiveTargetColId : null,
      roomId: columnMode === 'room' ? effectiveTargetColId : null,
    });
    if (manualBlockOnDrop) {
      showToast(describeBlockOverlap(manualBlockOnDrop), 'error');
      return;
    }

    if (booking.isCombo && columnMode === 'therapist') {
      // ZNLY-791: ONE step of a combo moves (staff and/or start time); the step keeps its date and length, the booking row and the sibling steps are not touched.
      if (newDate !== oldDate) {
        showToast("A service in a combo can't move to another day by dragging.", 'info');
        return;
      }
      stage({
        booking, bookingId, comboItemId: booking.comboItemId, isComboLine: true,
        newDate: oldDate, newStartTime, newEndTime, durationMinutes,
        targetColId: effectiveTargetColId, sourceColId,
        targetColName: colNameMap[effectiveTargetColId] || effectiveTargetColId,
        sourceColName: colNameMap[sourceColId] || sourceColId,
        type: columnMode, timeChanged: oldTime !== newStartTime, timeOnly: !isCrossColumn,
      });
    } else if (isCrossColumn) {
      // Cross-column drop → show confirmation dialog
      stage({
        booking,
        bookingId,
        newDate: stageDate,
        newStartTime: stageStart,
        newEndTime: stageEnd,
        durationMinutes,
        targetColId: effectiveTargetColId,
        sourceColId,
        targetColName: colNameMap[effectiveTargetColId] || effectiveTargetColId,
        sourceColName: colNameMap[sourceColId] || sourceColId,
        type: columnMode,
        timeChanged: !sharedPeopleOnly && (oldTime !== newStartTime || oldDate !== newDate),
        isSharedReassign: booking.isShared && columnMode === 'therapist',
      });
    } else if (booking.isShared && booking._colTherapistId) {
      // A shared booking's time is not moved by dragging, Ctrl-selected cards included (ZNLY-707): people only. Same column = nothing to change (a held draft stays as it is).
      showToast("A booking with more than one staff member can't change time by dragging yet.", 'info');
      return;
    } else {
      // Same column — time-only reschedule, show confirmation dialog
      stage({
        booking,
        bookingId,
        newDate,
        newStartTime,
        newEndTime,
        durationMinutes,
        targetColId: effectiveTargetColId,
        sourceColId,
        targetColName: colNameMap[effectiveTargetColId] || effectiveTargetColId,
        sourceColName: colNameMap[sourceColId] || sourceColId,
        type: columnMode,
        timeChanged: true,
        timeOnly: true,
      });
    }
  }, [refreshCalendar, calculateTimeFromPointer, columnMode, colNameMap, calendarData, handleMoveManualBlock, overSlotData, guard, holdBooking, setPendingReassign]);

  // Handle cross-column reassignment confirmation
  const handleConfirmReassign = useCallback(async (presetReason) => {
    if (!pendingReassign) return;
    // ZNLY-418: a reason typed in the dialog (someone not on the service's staff list) goes out with the FIRST write, so no second prompt appears
    const go = (run) => guard((overrideReason) => run(overrideReason ?? presetReason));

    setPicked(null); // the move is being saved: move mode ends
    const { bookingId, newDate, newStartTime, targetColId, sourceColId, type, targetColName, timeOnly, isSharedReassign, isComboLine, comboItemId, therapistIdsBefore, seen, release = () => {} } = takePending();
    setIsRescheduling(true);
    let saved = false;

    try {
      if (isComboLine) {
        // ZNLY-791: one step of a combo (migration 525): staff (unless a time-only move) and the dropped start time, in one call
        const result = await go((overrideReason) => assignComboLine({
          itemId: comboItemId, startTime: newStartTime, overrideReason,
          ...(!timeOnly ? { therapistId: targetColId === 'unassigned' ? null : targetColId } : {}),
        }));
        if (result.error) {
          failWith(result.error, 'Failed to move this service.');
        } else {
          saved = true;
          showToast(timeOnly ? `Service moved to ${newStartTime}` : `Service moved to ${targetColName}`, 'success');
        }
      } else if (isSharedReassign) {
        // Shared booking: swap therapist in junction table
        // Get current therapist IDs from the booking_therapists
        const currentTherapistIds = therapistIdsBefore || peopleMainFirst(calendarData?.bookings?.find(b => b.id === bookingId));

        if (currentTherapistIds.includes(targetColId) && targetColId !== sourceColId) {
          // Dragged to a therapist who already has this booking → consolidate (remove source)
          const newIds = currentTherapistIds.filter(id => id !== sourceColId);
          const result = await go((overrideReason) => assignTherapist({ bookingId, therapistIds: newIds, overrideReason, seen }));
          if (result.error) {
            if (result.error.code === 'BOOKING_CHANGED') showToast(result.error.message, 'info'); else failWith(result.error, 'Failed to consolidate assignment.');
          } else if (result.data?.warning) {
            showToast(`Assignment partially saved: ${result.data.warning}`, 'error');
          } else {
            saved = true;
            showToast(`Consolidated to ${targetColName}`, 'success');
          }
        } else {
          // Dragged to a new therapist → replace source with target
          const newIds = currentTherapistIds.map(id => id === sourceColId ? targetColId : id);
          const result = await go((overrideReason) => assignTherapist({ bookingId, therapistIds: newIds, overrideReason, seen }));
          if (result.error) {
            if (result.error.code === 'BOOKING_CHANGED') showToast(result.error.message, 'info'); else failWith(result.error, `Failed to reassign ${teamMemberLower()}.`);
          } else if (result.data?.warning) {
            showToast(`Assignment partially saved: ${result.data.warning}`, 'error');
          } else {
            saved = true;
            showToast(`Reassigned from ${colNameMap[sourceColId] || teamMemberLower()} to ${targetColName}`, 'success');
          }
        }
      } else {
        // Standard reassignment (non-shared)
        const apiParams = { bookingId, newDate, newStartTime };
        if (!timeOnly) {
          if (type === 'therapist') apiParams.newTherapistId = targetColId === 'unassigned' ? 'unassigned' : targetColId;
          else apiParams.newRoomId = targetColId === 'unassigned' ? 'unassigned' : targetColId;
        }

        // The card already shows here (the hold made at the drop); no separate optimistic write (ZNLY-546).
        const result = await go((overrideReason) => rescheduleBooking({ ...apiParams, overrideReason, seen }));
        if (result.error) {
          if (result.error.code === 'BOOKING_CHANGED') showToast(result.error.message, 'info'); else failWith(result.error, 'Failed to reassign booking.');
        } else {
          saved = true;
          showToast(timeOnly ? `Rescheduled to ${newStartTime}` : `Reassigned to ${targetColName}`, 'success');
        }
      }
    } catch (err) {
      failWith(err, 'An error occurred while reassigning.');
    } finally {
      release(saved); // failed or refused: the card returns now; saved: kept until a refresh that started after the save lands
      refreshLight(refreshCalendar);
      setIsRescheduling(false);
    }
  }, [pendingReassign, refreshCalendar, calendarData, colNameMap, guard]);

  const handleDragCancel = useCallback(() => {
    setTouchDrag(false);
    setActiveDragId(null);
    setActiveDragBooking(null);
    setActiveDragBlock(null);
    setOverSlotData(null);
    setDragGrabOffset(0);
  }, []);


  return {
    sensors, activeDragId, activeDragBooking, activeDragBlock, overSlotData, isRescheduling, pendingReassign, setPendingReassign,
    picked, pickBooking, cancelMove, confirmMove, backToDraft, touchDrag,
    handleDragStart, handleDragMove, handleDragOver, handleDragEnd, handleDragCancel, handleConfirmReassign,
  };
}
