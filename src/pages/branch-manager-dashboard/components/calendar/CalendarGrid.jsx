import { buildClientIndex, customerIdOf, isSameClient } from './sameClient';
import Button from 'components/ui/Button';
import { buildVisitIndex, bookingOf, highlightLevel, visitDayInfo, visitGroups } from './sameVisit';
import { useOrg } from '../../../../contexts/OrgContext';
import React, { Fragment, useMemo, useRef, useEffect, useLayoutEffect, useState, useCallback, useContext } from 'react';
import { DndContext, closestCenter, TouchSensor, useSensor, useSensors } from '@dnd-kit/core';
import { MoveModeContext } from './moveMode';
import { nameForList } from '../../../../services/dataMasking';
import { HOLD_CONSTRAINT, MouseOnlyPointerSensor } from './touchAwareSensor';
import { SortableContext, horizontalListSortingStrategy, arrayMove, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useDroppable } from '@dnd-kit/core';
import Icon from '../../../../components/AppIcon';
import CalendarBookingCard from './CalendarBookingCard';
import { BookingHoverLayer, useHoverCardBookingId } from './BookingHoverCard';
import { toKathmanduParts, addDays, startOfWeek } from './calendarDates';
import { formatClockTime, formatHourLabel, formatClockRange } from '../../../../utils/clockTime';
import SharedBookingLines from './SharedBookingLines';
import { STATUS_DOT_COLOR, isClosedByBlocks } from '../../../../utils/todayStatusLine';
import OverflowBadge from './OverflowBadge';
import { overflowListBox } from './overflowList';
import { useViewportWidth, PHONE_MAX } from '../../../../hooks/useViewportWidth';
import { transferShadeSegments, dedupeAgainst } from '../../../../utils/transferShade';
import { createWheelBurst, scrollGridBy, scrollGridTo } from './scrollAxisLock';
import TransferHeaderLine, { describeColumnTransfer, describeTransferOnDay } from './TransferHeaderLine';
import { useIndustry } from '../../../../hooks/useIndustry';
import ManualBlockOverlay from './ManualBlockOverlay';
import {
  MAX_VISIBLE_OVERLAP,
  OVERLAP_PADDING,
  BADGE_MIN_HEIGHT,
  clusterOverlapping,
  clusterEndTime,
  earliestStartTime,
  getOverlapLayout,
  timeFromPointerY,
} from './calendarLayout';
import { bookingPanelPx, PANEL_INSET } from '../../../../components/ui/SidePanel';
import { scrollIntoTopBand } from '../../../../utils/gestures';
import { findBlockOverlap, formatBlockRange } from '../../../../utils/blockOverlap';
import { SHADE_STYLES, buildShadeSegments, shiftHeaderInfo, slotVerdict, outsideReasonText, outsideNote } from '../../../../services/availabilityShading';
import { hhmmToMinutes } from '../../../../services/availability';
import { staffWord, wordBranch } from '../../../../utils/industryTerms';
import BottomSheet from '../../../../components/ui/BottomSheet';
import StaffDayMenu from './StaffDayMenu';
import { dayLabel as staffDayText } from '../../../../components/ui/RosterDayDialog';
import { CAL_STEP_MIN } from '../../../../utils/calendarStep';
import {
  PHONE_HOUR_BASE, PHONE_MAX_LANES, phoneColumnCount, phoneColumnWidth, clampPhoneZoom, assignPhoneLanes, coupleName, shortName, avatarColor,
} from './phoneCalendarLayout';
import Tooltip from 'components/ui/Tooltip';
import { useStaffPhotos } from 'lib/staffPhotos';

// Export these constants for time calculation in parent
export const SLOT_HEIGHT = 36; // px per 30-min slot (72px per hour) - for visual grid lines
export const HOUR_HEIGHT = SLOT_HEIGHT * 2; // 72px per hour
import { SHORT_BELOW } from '../../../../services/calendarCardLayout';
const STACK_CARD_PX = 36; // two lines: time, then name (a short card beside another one stacks the same way)
const MULTI_DAY_COL_PX = 460; // Week / 4-Day column width
const MULTI_DAY_MIN_PX = 300; // the narrowest a 4-Day column gets before the grid scrolls sideways
const SHOW_ALL_LANE_PX = 140; // width of one side-by-side card when every card is shown (long enough for start–end)
const TIME_COL_WIDTH_DESKTOP = 44; // one gutter width for phone and desktop (see PHONE_TIME_COL)
// Phone (< md): 100px-minimum staff columns (3 at 360-430), taller hours, Unassigned becomes a bar above the grid (ZNLY-299, phoneCalendarLayout.js).
const PHONE_TIME_COL = 44; // keep equal to TIME_COL_WIDTH_DESKTOP
const PINNED_SHADOW = '6px 0 8px -6px rgba(14,13,12,0.16)'; // right shadow on the pinned Unassigned column while the grid is scrolled

// Pinch-to-zoom bounds (mobile/touch only) — effective hour height 40px–320px
export const MIN_ZOOM = 40 / HOUR_HEIGHT;
export const MAX_ZOOM = 320 / HOUR_HEIGHT;
export const clampZoom = (v) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v));
const touchDistance = (t0, t1) => Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);

function formatShortDate(dateStr) {
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

// Single source of truth for resolving a non-shared booking's assigned
// therapist for display and column-bucketing. Two storage representations
// exist for the same fact — the flat bookings.therapist_id column (primary)
// and the booking_therapists junction table (secondary/legacy source, also
// used for shared/multi-therapist bookings via a separate path) — plus a
// third, independent axis: whether that therapist is visible under the
// CURRENT view filter (All Positions / attendance-absent / service-only).
// Every call site that needs "which therapist does this booking belong to"
// must go through this function. Do not re-derive this inline at a new call
// site — extend the truth table this function encodes instead.
function resolveSingleTherapist(booking, therapistMap) {
  const junctionRow = booking.booking_therapists?.length === 1 ? booking.booking_therapists[0] : null;

  // Priority order: flat column first (primary), junction row second.
  const candidates = [
    booking.therapist_id ? { id: booking.therapist_id, name: booking.therapist?.name || null } : null,
    junctionRow ? { id: junctionRow.therapist_id, name: junctionRow.therapist?.name || null } : null,
  ].filter(Boolean);

  // First candidate that's actually visible in the current filtered view wins.
  const visible = candidates.find(c => isTherapistVisible(c.id, therapistMap));

  // Display name is always populated if ANY candidate exists — prefer the
  // resolved-visible candidate's live name (reflects renames), else fall
  // back to the highest-priority (flat) candidate's embedded snapshot name
  // so the card never goes blank just because the therapist is currently
  // absent/filtered.
  const displayName = visible
    ? (therapistMap[visible.id] || visible.name)
    : (candidates[0]?.name || null);

  return {
    id: visible ? visible.id : null,   // colId / baseEntry.therapistId — null means treat as unassigned
    name: displayName,                  // baseEntry.therapistName — always populated if any assignment exists
  };
}

// Shared visibility check, used by resolveSingleTherapist above AND by the
// isShared (multi-therapist) per-entry loop below — do not duplicate this
// check inline at either site.
function isTherapistVisible(therapistId, therapistMap) {
  return therapistMap[therapistId] !== undefined;
}

// Single droppable column component (replaces 144 tiny zones per column)
// Note: This is a sibling to booking cards, not a parent, so pointerEvents doesn't block them
const DroppableColumn = ({ id, data, height, isActive }) => {
  const { setNodeRef, isOver } = useDroppable({
    id,
    data,
  });

  return (
    <div
      ref={setNodeRef}
      className={`absolute inset-0 transition-colors duration-100 ${
        isOver && isActive ? 'bg-primary/5' : ''
      }`}
      style={{
        height,
        // Only capture pointer events when actively dragging
        pointerEvents: isActive ? 'auto' : 'none',
      }}
    />
  );
};

// Sortable wrapper for draggable column headers
const SortableColumnHeader = ({ id, children, minWidth }) => {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  const style = {
    transform: transform ? CSS.Transform.toString({ ...transform, y: 0 }) : undefined,
    transition,
    opacity: isDragging ? 0.4 : 1,
    cursor: isDragging ? 'grabbing' : 'grab',
    flex: 1,
    minWidth,
  };
  return (
    <div
      ref={setNodeRef}
      className={`relative outline-hidden focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-inset ${isDragging ? 'z-dropdown' : ''}`}
      style={style}
      {...attributes}
      {...listeners}
    >
      {children}
    </div>
  );
};

// Per-view differences in the inside of a grid column (see renderColumnBody in CalendarGrid). Each flag is one
// explicit difference, so unifying a view later is a one-line change here:
//   gridLines         draw the hour/half-hour hairlines inside the column (otherwise the parent row draws them once)
//   nowLine           draw the now-line inside the column, before or after the droppable zone (null: the parent row draws it)
//   shading           per-therapist availability shading (off shift / break / leave / other branch), see renderShadeOverlays
//   checkoutOverlay   grey "Checked out" shading for a therapist who has clocked out for the day
//   cardInteractions  shared-booking card resize + Cmd/Ctrl multi-select on the cards
const COLUMN_BODY = {
  // Day view: therapist or room column
  column: { gridLines: false, nowLine: null, shading: true, checkoutOverlay: true, cardInteractions: true },
  // Day view: pinned Unassigned column
  unassigned: { gridLines: true, nowLine: 'before-droppable', shading: false, checkoutOverlay: false, cardInteractions: false },
  // 4-Day view: one column per day, all therapists/rooms merged
  multiDay: { gridLines: false, nowLine: 'after-droppable', shading: false, checkoutOverlay: false, cardInteractions: false },
};

// Black tooltip under a column header: centred on the cell, wrapped at 420px, and kept 8px inside the window on both sides.
const HeaderTooltip = ({ tip }) => {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth;
    el.style.left = `${Math.max(8, Math.min(tip.x - w / 2, window.innerWidth - 8 - w))}px`;
  }, [tip]);
  return (
    <div
      ref={ref}
      className="fixed px-2 py-1 bg-text-primary text-white text-[10px] font-body rounded-sm z-dropdown pointer-events-none"
      style={{ left: tip.x, top: tip.y, maxWidth: 'min(420px, calc(100vw - 16px))', width: 'max-content' }}
    >
      {tip.name}
    </div>
  );
};

const CalendarGrid = ({
  loadFailed = false, // ZNLY-551: the day's load failed: never say "No bookings" for a day we could not read
  loading = false, // ZNLY-553: the day is still loading: never say "No bookings" before we know
  therapists,
  rooms = [],
  bookings,
  branchHours,
  attendanceMap,
  attendanceByTherapist,
  shiftsByTherapist = {},
  checkedOutByTherapistAndDate,
  onBookingClick,
  onBookingResize,
  onMultiDrag,
  onEmptySlotClick,
  currentDate,
  viewMode = 'day',
  columnMode = 'therapist',
  activeDragId = null,
  gridRef, // Ref to get grid position for time calculation
  freezeUnassigned = true,
  hideUnassigned = false, // own-only login (ZNLY-278): no Unassigned column, it would show colleagues' work
  onToggleFreezeUnassigned,
  onTherapistReorder,
  onRoomReorder,
  blockOccurrences,
  onDeleteManualBlock,
  onResizeManualBlock,
  canExtend = false, // ZNLY-407: bottom-edge grip on bookings (org setting)
  onExtendBooking,
  onEditManualBlock,
  pickMode = false,
  draftGhost,
  selectedBookingId,
  onDragCreate,
  overlapOccurrences,
  onEditTransfer,
  staffDayActions, // { changeHours(col), usualHours(col), profile(col) } — manager/admin only; undefined hides the header menu
  hideSensitive = false,
  showAll = false, // opened from the Month's "+N more": every card gets its own lane (columns widen, the grid scrolls sideways), nothing hidden in "+N"
  hoverCard = null, // booking card props for the hover popover (mockup 2B)
  startHour,
  endHour,
  showFullDay = false,
  intervalMinutes = 30,
  use24h = false,
  zoomScale: zoomScaleProp,
  onZoomScaleChange,
  onOpenUnassigned, // phone Unassigned bar: opens the Assign list (undefined = this login cannot assign: no bar)
  assignCount = null, // therapist view: the Assign list's first-group count for the day shown (needsStaff), so bar, link and list agree
  onOpenAssignList, // desktop: "Assign ›" link under the count in the Unassigned column header
}) => {
  const photos = useStaffPhotos();
  const { locationLabel } = useIndustry();
  const scrollRef = useRef(null);
  const gridBodyRef = useRef(null);
  // ZNLY-696 Lock B (touch screens): two native scrollers. `scrollRef` (.calendar-grid-scroll) scrolls SIDEWAYS only and holds the header row;
  // `vRef` (.cal-vscroll) scrolls UP/DOWN only. The browser latches one of them per stroke until the finger lifts, so no JS touch code is needed.
  // A mouse screen keeps the one scroller as before (no vRef, the wrapper divs are plain fragments).
  const vRef = useRef(null);
  const [nested, setNested] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches);
  useEffect(() => {
    const mq = window.matchMedia?.('(pointer: coarse)');
    if (!mq) return undefined;
    const on = () => setNested(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  const NestWrap = nested ? 'div' : Fragment;
  const NestV = nested ? 'div' : Fragment;
  const PIN_L = nested ? 'cal-xpin' : 'sticky left-0'; // stays at the left edge while the columns scroll sideways

  // Linked highlight for shared bookings: the booking under the pointer/focus (cleared after a short delay so moving
  // between its copies doesn't flicker), falling back to the one open in the side panel.
  const [hoverSharedId, setHoverSharedId] = useState(null);
  const sharedClearTimer = useRef(null);
  const activateShared = useCallback((id) => {
    clearTimeout(sharedClearTimer.current);
    setHoverSharedId(id);
  }, []);
  const deactivateShared = useCallback(() => {
    clearTimeout(sharedClearTimer.current);
    sharedClearTimer.current = setTimeout(() => setHoverSharedId(null), 100);
  }, []);
  useEffect(() => () => clearTimeout(sharedClearTimer.current), []);
  // ZNLY-281: same-client highlight. Any card under the pointer/focus (or open in a popover / the panel) lights up that client's other cards on screen.
  const [hoverClientId, setHoverClientId] = useState(null);
  const clientClearTimer = useRef(null);
  const activateClient = useCallback((id) => { clearTimeout(clientClearTimer.current); setHoverClientId(id); }, []);
  const deactivateClient = useCallback(() => { clearTimeout(clientClearTimer.current); clientClearTimer.current = setTimeout(() => setHoverClientId(null), 100); }, []);
  useEffect(() => () => clearTimeout(clientClearTimer.current), []);
  const popoverBookingId = useHoverCardBookingId();
  const activeSharedId = hoverSharedId || popoverBookingId || selectedBookingId || null;
  // ZNLY-402: the visit rules (sameVisit.js) only for orgs with "Several services in one booking" ON; every other org keeps the same-client rules (sameClient.js) exactly as before.
  const { multiServiceBookings } = useOrg();
  const clientIndex = useMemo(() => (multiServiceBookings ? buildVisitIndex(bookings) : buildClientIndex(bookings)), [bookings, multiServiceBookings]); // one map for the whole render, no per-card scans
  // ZNLY-435: "Also booked today" is the same rule for every org (a visit counts once); only the outline above differs by setting.
  const dayIndex = useMemo(() => (multiServiceBookings ? clientIndex : buildVisitIndex(bookings)), [bookings, multiServiceBookings, clientIndex]);
  const activeKey = hoverClientId || popoverBookingId || selectedBookingId || null;
  // Visit marker ("1/2") and the hover card's whole-visit list: from the rows already loaded, no per-card fetch.
  const visitById = useMemo(() => {
    const tm = Object.fromEntries(therapists.map((t) => [t.id, t.name]));
    const staffOf = (b) => (b.booking_therapists?.length > 1
      ? b.booking_therapists.map((bt) => tm[bt.therapist_id] || bt.therapist?.name).filter(Boolean).join(', ')
      : resolveSingleTherapist(b, tm).name);
    return visitGroups(bookings, staffOf);
  }, [bookings, therapists]);
  const activeBooking = useMemo(() => (multiServiceBookings ? bookingOf(bookings, activeKey) : null), [bookings, activeKey, multiServiceBookings]);
  const activeCustomerId = useMemo(() => (multiServiceBookings ? null : customerIdOf(bookings, activeKey)), [bookings, activeKey, multiServiceBookings]);
  // Hide the connector of the booking being dragged (its copies are mid-move); it redraws from fresh data on drop.
  const draggingSharedId = activeDragId ? String(activeDragId).split('__')[0] : null;

  const days = useMemo(() => {
    if (viewMode === '4day') return [0, 1, 2, 3].map(i => addDays(currentDate, i));
    if (viewMode === 'week') {
      // Same startOfWeek as getDateRange, so the fetched range, the columns and the mini month picker agree.
      const start = startOfWeek(currentDate);
      return Array.from({ length: 7 }, (_, i) => addDays(start, i));
    }
    return [currentDate];
  }, [currentDate, viewMode]);

  const isMultiDay = days.length > 1;
  const viewportW = useViewportWidth();
  const isPhone = viewportW <= PHONE_MAX;
  const fitMulti = days.length > 1 && !isPhone; // Week / 4-Day on desktop: cards show their whole start–end, name under it, at least STACK_CARD_PX tall
  const cardMinPx = isPhone ? 24 : STACK_CARD_PX; // the shortest a booking card is drawn: two lines on desktop (time range, then name), so a short card never shows a clipped name
  const TIME_COL_WIDTH = isPhone ? PHONE_TIME_COL : TIME_COL_WIDTH_DESKTOP;
  const snapCols = nested && !isMultiDay; // native column snap: the header cells are the snap targets
  const phoneDay = isPhone && !isMultiDay; // single-day phone grid: 100px-min staff columns, 96px hours, Unassigned as a bar

  // ── Zoom (toolbar buttons only; ZNLY-695: the two-finger pinch is gone, two fingers on the grid do nothing) ──
  // Relayouts the grid at a scaled HOUR_HEIGHT/column width rather than a CSS transform, so drag/tap hit-testing stays correct at any zoom level.
  // Controlled by the parent toolbar's zoom buttons (zoomScale prop).
  const zoomScaleRaw = zoomScaleProp != null ? zoomScaleProp : 1;
  const zoomScale = isPhone ? clampPhoneZoom(zoomScaleRaw) : zoomScaleRaw; // phones: zoom only goes up (a saved 55% reads as 100%)

  // ZNLY-302 / ZNLY-696 axis lock. Touch: native (see `nested` above), no JS. Mouse wheel / trackpad: events pass through untouched
  // unless clearly diagonal; those get the minor axis dropped and are applied once per animation frame. Shift+wheel is left to the browser.
  const lockCfgRef = useRef({ phoneDay: false, colW: 0 });
  const cardActiveRef = useRef(false); // a card is picked or being dragged (ZNLY-666)
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return undefined;
    let wx = 0; let wy = 0; let wraf = null;
    const burst = createWheelBurst();
    const onWheel = (e) => {
      if (e.shiftKey || e.ctrlKey || e.metaKey || e.deltaMode !== 0) return;
      const r = burst.feed(e.timeStamp, e.deltaX, e.deltaY);
      if (!r.changed) return;
      e.preventDefault();
      wx += r.dx; wy += r.dy;
      if (wraf) return;
      wraf = requestAnimationFrame(() => { wraf = null; scrollGridBy(el, vRef.current || el, wx, wy); wx = 0; wy = 0; });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => { if (wraf) cancelAnimationFrame(wraf); el.removeEventListener('wheel', onWheel); };
  }, [viewMode]);

  // Touch: the sideways pinned parts (time gutter, pinned Unassigned) follow the outer scroller on the compositor (CSS scroll-driven
  // animation); --cal-maxx is its travel. Where animation-timeline is missing, --cal-x is written from the scroll event instead.
  useEffect(() => {
    const el = scrollRef.current;
    if (!nested || !el) return undefined;
    const setMax = () => el.style.setProperty('--cal-maxx', `${Math.max(0, el.scrollWidth - el.clientWidth)}px`);
    setMax();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(setMax) : null;
    ro?.observe(el); if (el.firstElementChild) ro?.observe(el.firstElementChild);
    const noTimeline = !(window.CSS?.supports?.('animation-timeline: scroll()'));
    const onScrollX = () => el.style.setProperty('--cal-x', `${el.scrollLeft}px`);
    if (noTimeline) { onScrollX(); el.addEventListener('scroll', onScrollX, { passive: true }); } // start from the current scroll, not a stale value
    return () => { ro?.disconnect(); el.removeEventListener('scroll', onScrollX); };
  }, [nested, viewMode]);

  // Effective hour height. Phone day view: 96px at 100% (desktop and phone multi-day stay 72px); zoom scales both the same way.
  const eHH = (phoneDay ? PHONE_HOUR_BASE : HOUR_HEIGHT) * zoomScale;
  const eSlot = eHH / 2; // effective 30-min slot height

  // Multi-select for shared booking cards (Cmd/Ctrl + click)
  const [selectedCardIds, setSelectedCardIds] = useState(new Set());
  const [openOverflowKey, setOpenOverflowKey] = useState(null); // the cluster whose "+N more" list is open (ZNLY-712)

  const handleCardSelect = useCallback((booking, e) => {
    if (!booking.isShared) return false; // only shared cards are multi-selectable
    const cardKey = `${booking.id}__${booking._colTherapistId}`;
    if (e.metaKey || e.ctrlKey) {
      // Toggle selection
      setSelectedCardIds(prev => {
        const next = new Set(prev);
        if (next.has(cardKey)) next.delete(cardKey);
        else next.add(cardKey);
        return next;
      });
      return true; // consumed the click
    }
    // Normal click — clear selection
    if (selectedCardIds.size > 0) {
      setSelectedCardIds(new Set());
    }
    return false;
  }, [selectedCardIds]);

  // Clear selection when clicking empty grid area
  const handleGridClick = useCallback((e) => {
    if (selectedCardIds.size > 0 && !e.metaKey && !e.ctrlKey) {
      setSelectedCardIds(new Set());
    }
  }, [selectedCardIds]);

  // getSelectedBookings and onMultiDrag effect are below bookingsByDayAndCol

  // Expose grid body ref to parent for position calculation
  // No dependency list: the body element is replaced when the wrapper (touch / mouse) or the view changes, so the exported ref follows every commit.
  useEffect(() => {
    if (gridRef) {
      gridRef.current = gridBodyRef.current;
    }
  });

  // Visible hour range: branch hours padded by 1h each side, extended to include
  // any booking on a displayed day that falls outside it. Falls back to 9–21.
  // Calendar settings: startHour/endHour are the configured business hours (override the branch-hours default); showFullDay
  // renders 00:00-24:00 with the hours outside business hours shaded.
  const { openHour, closeHour, businessStartHour, businessEndHour } = useMemo(() => {
    const hourOf = (t, fallback) => {
      const n = parseInt(String(t || '').split(':')[0], 10);
      return Number.isNaN(n) ? fallback : n;
    };
    const minsOf = (t) => {
      const [h, m] = String(t || '').split(':').map(Number);
      return Number.isNaN(h) ? null : h * 60 + (m || 0);
    };
    let open = hourOf(branchHours?.openTime, 9);
    let closeMins = minsOf(branchHours?.closeTime);
    let close = closeMins == null ? 21 : Math.ceil(closeMins / 60);
    open = Math.max(0, open - 1);
    close = Math.min(24, close + 1);
    (bookings || []).forEach(b => {
      const date = b.date || (b.start_datetime ? b.start_datetime.split('T')[0] : null);
      if (!date || !days.includes(date)) return;
      const st = b.start_time || (b.start_datetime ? b.start_datetime.split('T')[1]?.slice(0, 8) : null);
      const et = b.end_time || (b.end_datetime ? b.end_datetime.split('T')[1]?.slice(0, 8) : null);
      const sm = minsOf(st);
      const em = minsOf(et);
      if (sm != null) open = Math.min(open, Math.floor(sm / 60));
      if (em != null) close = Math.max(close, Math.min(24, Math.ceil(em / 60)));
    });
    if (close <= open) close = Math.min(24, open + 1);
    if (Number.isInteger(startHour) && Number.isInteger(endHour) && endHour > startHour) {
      // configured hours replace the branch-hours padding but never hide a booking that falls outside them
      let o = startHour; let c = endHour;
      (bookings || []).forEach(b => {
        const date = b.date || (b.start_datetime ? b.start_datetime.split('T')[0] : null);
        if (!date || !days.includes(date)) return;
        const st = b.start_time || (b.start_datetime ? b.start_datetime.split('T')[1]?.slice(0, 8) : null);
        const et = b.end_time || (b.end_datetime ? b.end_datetime.split('T')[1]?.slice(0, 8) : null);
        const sm = minsOf(st); const em = minsOf(et);
        if (sm != null) o = Math.min(o, Math.floor(sm / 60));
        if (em != null) c = Math.max(c, Math.min(24, Math.ceil(em / 60)));
      });
      open = o; close = c;
    }
    const bizStart = Number.isInteger(startHour) ? startHour : hourOf(branchHours?.openTime, 9);
    const bizEnd = Number.isInteger(endHour) && endHour > bizStart ? endHour : (closeMins == null ? 21 : Math.ceil(closeMins / 60));
    if (showFullDay) return { openHour: 0, closeHour: 24, businessStartHour: bizStart, businessEndHour: bizEnd };
    return { openHour: open, closeHour: close, businessStartHour: bizStart, businessEndHour: bizEnd };
  }, [branchHours, bookings, days, startHour, endHour, showFullDay]);

  const TOP_PAD = 12;  // breathing room above the first hour line

  const hours = useMemo(() => {
    const result = [];
    for (let h = openHour; h < closeHour; h++) result.push(h);
    return result;
  }, [openHour, closeHour]);

  const totalHeight = hours.length * eHH + TOP_PAD;

  // ── Build columns based on mode ──────────────────────────
  const columns = useMemo(() => {
    if (columnMode === 'room') {
      const cols = rooms.map(r => ({
        id: r.id,
        name: r.name,
        type: 'room',
        icon: 'DoorOpen',
        subtitle: null,
        attendance: null,
      }));
      if (!phoneDay) cols.push({ id: 'unassigned', name: 'No Room', type: 'unassigned', icon: 'AlertCircle', subtitle: null, attendance: null });
      return cols;
    }
    // therapist mode
    const cols = therapists.map(t => ({
      id: t.id,
      name: t.name,
      type: 'therapist',
      icon: 'User',
      subtitle: t.gender,
      attendance: attendanceMap[t.id],
      transferredOut: t.transferredOut,
      transferredIn: t.transferredIn,
      transferId: t.transferId,
      returnsAt: t.returnsAt,
      transferStartAt: t.transferStartAt,
      fromBranch: t.fromBranch,
      scheduledTransfer: t.scheduledTransfer,
      plannedRevertAt: t.plannedRevertAt,
      transferReverted: t.transferReverted,
      transferRevertedAt: t.transferRevertedAt,
      transferFromBranch: t.transferFromBranch,
      transferToBranch: t.transferToBranch,
    }));
    if (!hideUnassigned && !phoneDay) cols.push({ id: 'unassigned', name: 'Unassigned', type: 'unassigned', icon: 'AlertCircle', subtitle: null, attendance: null });
    return cols;
  }, [therapists, rooms, attendanceMap, columnMode, hideUnassigned, phoneDay]);

  // ── Group bookings by day and column ─────────────────────
  const bookingsByDayAndCol = useMemo(() => {
    const map = {};
    days.forEach(day => {
      map[day] = {};
      columns.forEach(c => { map[day][c.id] = []; });
    });

    // Build lookup maps for complementary info
    const therapistMap = {};
    therapists.forEach(t => { therapistMap[t.id] = t.name; });
    const roomMap = {};
    rooms.forEach(r => { roomMap[r.id] = r.name; });

    bookings.forEach(b => {
      const bookingDate = b.date || (b.start_datetime ? b.start_datetime.split('T')[0] : null);
      if (!bookingDate || !map[bookingDate]) return;

      const startTime = b.start_time || (b.start_datetime ? b.start_datetime.split('T')[1]?.slice(0, 8) : null);
      const endTime = b.end_time || (b.end_datetime ? b.end_datetime.split('T')[1]?.slice(0, 8) : null);
      // Combo service: booking_combo_items carries one row per bundled service, each with its own therapist/time slice.
      // Takes priority over isShared (a combo's primary therapist_id/booking_therapists must not render a second overlapping card).
      const isCombo = b.booking_combo_items?.length > 0;
      const isShared = !isCombo && columnMode === 'therapist' && b.booking_therapists?.length > 1;
      // Couple in separate rooms: each therapist's effective room is their own booking_therapists.room_id override,
      // falling back to the booking's primary room. >1 distinct effective room means the booking needs a card in each.
      const effectiveRoomIds = !isCombo && columnMode === 'room' && b.booking_therapists?.length > 0
        ? [...new Set(b.booking_therapists.map(bt => bt.room_id || b.room_id).filter(Boolean))]
        : [];
      const isRoomShared = !isCombo && columnMode === 'room' && effectiveRoomIds.length > 1;
      // ZNLY-723: the hover card dedupes by staff id, so keep each name paired with its id (two different "Ana"s stay two).
      const staffOf = (rows) => rows.map(r => ({ id: r.therapist_id, name: therapistMap[r.therapist_id] || r.therapist?.name })).filter(t => t.name);
      const staff = isShared ? staffOf(b.booking_therapists) : isCombo ? staffOf(b.booking_combo_items) : null;
      const { id: visibleTherapistId, name: therapistName } = staff
        ? { id: null, name: staff.map(t => t.name).join(', ') }
        : resolveSingleTherapist(b, therapistMap);

      const baseEntry = {
        id: b.id,
        bookingId: b.id,
        bookingNumber: b.booking_number,
        customerName: b.customer_name,
        customerPhone: b.customer_phone || null,
        companionName: b.companion_name || null, // couple: the second guest's name
        isWalkIn: !!b.is_walk_in, // ZNLY-327: customerName already reads "Walk-in · <label>"
        customerId: b.customer_id || null, // ZNLY-281: same-client highlight matches on this id only
        visitId: b.visit_id || null, // ZNLY-402: same-visit link (NULL = its own visit); utils/visit.js
        serviceName: b.service?.name || 'Service',
        serviceCategory: b.service?.category || null, // ZNLY-414: colours the card when "by category" is on
        serviceDuration: b.service?.duration_minutes || null,
        status: b.status,
        paymentStatus: b.payment_status,
        isLocked: b.is_locked || false,
        startTime,
        endTime,
        createdAt: b.created_at || null,
        date: bookingDate,
        therapistId: visibleTherapistId,
        roomId: b.room_id,
        therapistName,
        therapists: staff, // [{ id, name }] for shared / combo; null = the one therapist in therapistName
        roomName: b.room?.name || roomMap[b.room_id] || null,
        baseAmount: b.base_amount,
        discountAmount: b.discount_amount,
        finalAmount: b.final_amount,
        // Set by the API when this account isn't permitted to see money, so the
        // card can show ••• rather than the "—" it uses for a genuinely absent amount.
        pricesWithheld: b.pricesWithheld === true,
        specialRequests: b.special_requests || null,
        customerNotes: b.customerNotes,   // customers.notes (undefined if the lookup failed)
        referredBy: b.referred_by || null,
        previousDue: b.previousDue,     // { count, amount } | null | undefined
        isNewCustomer: !!b.isNewCustomer,
        createdByName: b.creator?.full_name || null,
        // Booked through the public online flow (no staff creator), and whether the service needs a therapist at all.
        isOnline: !b.created_by,
        // Payment rows (only when this account may see money): drives the half-filled payment tag and the package/voucher icon.
        payments: Array.isArray(b.payments) ? b.payments.map(pm => ({ amount: Number(pm.amount || 0), paymentMode: pm.payment_mode })) : [],
        amountPaid: Array.isArray(b.payments) ? b.payments.reduce((t, pm) => t + Number(pm.amount || 0), 0) : undefined,
        requiresTherapist: b.service?.requires_therapist !== false,
        isShared,
        sharedCount: isShared ? b.booking_therapists.length : 0,
        isCombo,
        comboCount: isCombo ? b.booking_combo_items.length : 0,
      };

      if (isCombo) {
        // One card per component, each in its own therapist's (or room's) column at the component's own start/end time.
        // An unassigned component lands in the 'unassigned' column rather than being dropped.
        const columnOrder = columns.map(c => c.id);
        const orderedItems = [...b.booking_combo_items].sort((a, c) => (a.display_order ?? 0) - (c.display_order ?? 0));
        const resolvedColIds = orderedItems.map(ci => {
          if (columnMode === 'room') return (ci.room_id || b.room_id) || 'unassigned';
          return ci.therapist_id && isTherapistVisible(ci.therapist_id, therapistMap) ? ci.therapist_id : 'unassigned';
        });
        const leftmostId = columnOrder.find(cid => resolvedColIds.includes(cid)) ?? 'unassigned';
        orderedItems.forEach((ci, index) => {
          const colId = resolvedColIds[index];
          if (!map[bookingDate][colId]) map[bookingDate][colId] = [];
          map[bookingDate][colId].push({
            ...baseEntry,
            serviceName: ci.service?.name || baseEntry.serviceName,
            serviceCategory: ci.service?.category || baseEntry.serviceCategory,
            serviceDuration: ci.service?.duration_minutes || null,
            roomId: ci.room_id || b.room_id,
            roomName: roomMap[ci.room_id] || baseEntry.roomName,
            _colTherapistId: columnMode === 'room' ? baseEntry.therapistId : colId,
            _colRoomId: columnMode === 'room' ? colId : undefined,
            _isFaded: colId !== leftmostId,
            _comboIndex: index,
            comboItemId: ci.id,
            stepServiceId: ci.service_id || null, // the step's OWN service (the card's serviceId would be the combo's): the drag's "not on this service's list" check reads it
            startTime: ci.start_time || startTime,
            endTime: ci.end_time || endTime,
            _bookingStartTime: startTime,
            _bookingEndTime: endTime,
          });
        });
      } else if (isShared) {
        // Place booking in each assigned therapist's column with per-therapist times
        // Leftmost column in current visual order = primary (unfaded), rest = faded
        const columnOrder = columns.map(c => c.id);
        const assignedIds = b.booking_therapists.map(bt => bt.therapist_id);
        const leftmostId = columnOrder.find(cid => assignedIds.includes(cid));

        b.booking_therapists.forEach(bt => {
          const colId = bt.therapist_id;
          // Skip co-therapists currently filtered out of view — same reasoning as
          // resolveSingleTherapist: an id with no rendered column must not create
          // a silent orphan bucket.
          if (!isTherapistVisible(colId, therapistMap)) return;
          if (!map[bookingDate][colId]) map[bookingDate][colId] = [];
          map[bookingDate][colId].push({
            ...baseEntry,
            _colTherapistId: colId,
            _isMainCard: colId === b.therapist_id,
            _isFaded: colId !== leftmostId,
            startTime: bt.start_time || startTime,
            endTime: bt.end_time || endTime,
            _bookingStartTime: startTime,
            _bookingEndTime: endTime,
          });
        });
      } else if (isRoomShared) {
        // One card per distinct room the couple's therapists are in (companions sharing a room render as one card).
        // Reuses the shared-card connector (data-shared / data-booking-id); drag is locked on these cards.
        const columnOrder = columns.map(c => c.id);
        const leftmostRoomId = columnOrder.find(cid => effectiveRoomIds.includes(cid));
        effectiveRoomIds.forEach(rid => {
          if (!map[bookingDate][rid]) map[bookingDate][rid] = [];
          map[bookingDate][rid].push({
            ...baseEntry,
            _colRoomId: rid,
            _isFaded: rid !== leftmostRoomId,
            isRoomShared: true,
            roomName: roomMap[rid] || null,
          });
        });
      } else {
        const colId = columnMode === 'room'
          ? (b.room_id || 'unassigned')
          : (visibleTherapistId || 'unassigned');
        if (!map[bookingDate][colId]) map[bookingDate][colId] = [];
        map[bookingDate][colId].push(baseEntry);
      }
    });

    return map;
  }, [bookings, columns, days, columnMode, therapists, rooms]);

  // Expose selected bookings to parent for multi-drag
  const getSelectedBookings = useCallback(() => {
    if (selectedCardIds.size === 0) return [];
    const allBookings = [];
    Object.values(bookingsByDayAndCol).forEach(cols => {
      Object.values(cols).forEach(bks => {
        bks.forEach(b => {
          const key = b._colTherapistId ? `${b.id}__${b._colTherapistId}` : b.id;
          if (selectedCardIds.has(key)) allBookings.push(b);
        });
      });
    });
    return allBookings;
  }, [selectedCardIds, bookingsByDayAndCol]);

  useEffect(() => {
    if (onMultiDrag) onMultiDrag(getSelectedBookings);
  }, [getSelectedBookings, onMultiDrag]);

  // ── Position helpers ──────────────────────────────────────
  const timeToTop = (timeStr) => {
    if (!timeStr) return 0;
    const [h, m] = timeStr.split(':').map(Number);
    return ((h - openHour) * 60 + m) / 60 * eHH + TOP_PAD;
  };

  const LANE_MIN_PX = 12; // the shortest a card may be squeezed when it shares a lane with the next booking
  const CARD_GAP = 2; // px a booking card is drawn shorter than its time span (start stays exact)
  const timeToHeight = (startStr, endStr, min = 24) => {
    if (!startStr || !endStr) return eSlot;
    const [sh, sm] = startStr.split(':').map(Number);
    const [eh, em] = endStr.split(':').map(Number);
    let rawMinutes = (eh * 60 + em) - (sh * 60 + sm);
    // A manual block spanning exactly 1440 minutes (whole-day holiday from 00:00) has identical start/end clock times:
    // treat 0 like a negative (wrapped past midnight) so it renders full-day, not as a sliver.
    if (rawMinutes <= 0) rawMinutes += 1440;
    return Math.max(rawMinutes / 60 * eHH, min);
  };

  const openHourStr = `${String(openHour).padStart(2, '0')}:00`;
  const closeHourStr = `${String(closeHour).padStart(2, '0')}:00`;

  // ── Keep the draft ghost fully visible beside the open side panel ─────────────────────────────
  // The panel overlays the right ~420px of the screen (nothing underneath moves). When it opens, and whenever the draft
  // retargets, scroll the grid's OWN scroll container so the draft column sits fully inside [grid left, viewport − panel]
  // (~24px margin), vertically too if the time is off screen; a column that is already visible isn't scrolled. While the
  // panel is open a trailing spacer (= panel width) gives even the last column room to scroll clear of the panel; it covers
  // the header row and the body so their scroll positions stay in sync. On close the previous scroll position is restored
  // first and the spacer removed afterwards.
  const draftScrollRestoreRef = useRef(null);
  const [spacerActive, setSpacerActive] = useState(false);
  // Focus target: the quick-create ghost, or the booking card open in the details panel.
  const draftKey = draftGhost
    ? (draftGhost.kind === 'transfer'
      ? `tr|${draftGhost.therapistId}|${draftGhost.date}|${draftGhost.startTime}`
      : `${draftGhost.kind || 'bk'}|${draftGhost.date}|${draftGhost.therapistId || ''}|${draftGhost.roomId || ''}|${draftGhost.startTime}|${draftGhost.durationMinutes}`)
    : (selectedBookingId ? `booking|${selectedBookingId}` : null);
  const focusSelector = draftGhost ? '[data-draft-ghost]' : `[data-booking-key="${selectedBookingId}"]`;
  // The panel's real width (it differs per content: every booking panel shares PANEL_WIDTH_BOOKING); falls back to defaults.
  const panelWidthNow = () => {
    if (window.innerWidth < 768) return 0; // phones: the booking bottom sheet (no side panel)
    const el = document.querySelector('[data-side-panel]');
    if (el && el.getBoundingClientRect().width > 0) return Math.round(el.getBoundingClientRect().width) + PANEL_INSET; // + the gap to the screen edge
    return (window.innerWidth >= 1024 ? bookingPanelPx(window.innerWidth) : 400) + PANEL_INSET;
  };
  const [spacerW, setSpacerW] = useState(0);
  const gridScrolledRef = useRef(false);
  const [gridScrolled, setGridScrolled] = useState(false); // drives the pinned Unassigned column's right shadow
  const draftSpacer = spacerActive ? spacerW : 0;
  // The draft spacer widens (and, closed, narrows) the scroll range without resizing an observed box: the pinned gutter's travel is re-read after it.
  useEffect(() => {
    const el = scrollRef.current;
    if (nested && el) el.style.setProperty('--cal-maxx', `${Math.max(0, el.scrollWidth - el.clientWidth)}px`);
  }, [nested, draftSpacer]);
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return undefined;
    const vs = vRef.current || scroller; // the up/down scroller (the same element on a mouse screen)
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const behavior = smooth ? 'smooth' : 'auto';
    if (!draftKey) {
      const saved = draftScrollRestoreRef.current;
      draftScrollRestoreRef.current = null;
      vs.style.paddingBottom = '';
      if (saved) scrollGridTo(scroller, vs, saved.left, saved.top ?? vs.scrollTop, behavior);
      const t = setTimeout(() => setSpacerActive(false), saved && smooth ? 450 : 0);
      return () => clearTimeout(t);
    }
    if (!draftScrollRestoreRef.current) draftScrollRestoreRef.current = { left: scroller.scrollLeft };
    setSpacerActive(true);
    if (window.innerWidth < 768) {
      // ZNLY-285 phone: the open booking sits in a bottom sheet. A bottom spacer (= sheet height) lets any card scroll clear of it,
      // and the card is scrolled into the visible top 38%. Quick-create / block drafts have their own full-screen sheet: untouched.
      if (draftGhost || !selectedBookingId) return undefined;
      if (draftScrollRestoreRef.current && draftScrollRestoreRef.current.top == null) draftScrollRestoreRef.current.top = vs.scrollTop;
      const sheetEl = () => document.querySelector('[data-detent-sheet]');
      const applyPad = () => {
        const el = sheetEl();
        const h = el && el.getAttribute('data-detent-sheet') === 'half' ? Math.round(el.getBoundingClientRect().height) : 0;
        vs.style.paddingBottom = h ? `${h}px` : '';
        return h;
      };
      const ensureVisibleY = () => {
        const h = applyPad();
        const card = gridBodyRef.current?.querySelector(focusSelector);
        if (!card || !h) return;
        const g = card.getBoundingClientRect();
        const sr = scroller.getBoundingClientRect();
        const visTop = sr.top + 48; // sticky column header
        const visBottom = Math.min(sr.bottom, window.innerHeight - h);
        const dy = scrollIntoTopBand(g.top, visTop, visBottom);
        let dx = 0;
        const stickyLeft = TIME_COL_WIDTH + (!isMultiDay && pinUnassigned ? unassignedW : 0);
        if (g.left < sr.left + stickyLeft + 12) dx = g.left - (sr.left + stickyLeft + 12);
        else if (g.right > sr.right - 12) dx = Math.min(g.right - (sr.right - 12), g.left - (sr.left + stickyLeft + 12)); // never push its start (the time) under the pinned columns
        if (dx || dy) scrollGridBy(scroller, vs, dx, dy, behavior);
      };
      const t1 = setTimeout(ensureVisibleY, 260); // after the sheet has slid in and settled at its fixed 62% height
      const el0 = sheetEl();
      const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(applyPad) : null;
      if (el0 && ro) ro.observe(el0);
      return () => { clearTimeout(t1); ro?.disconnect(); vs.style.paddingBottom = ''; }; // the old scroller must not keep the sheet's padding
    }
    const ensureVisible = () => {
      const panelW = panelWidthNow();
      const ghost = gridBodyRef.current?.querySelector(focusSelector);
      if (!ghost) return;
      const g = ghost.getBoundingClientRect();
      const sr = scroller.getBoundingClientRect();
      const stickyLeft = TIME_COL_WIDTH + (!isMultiDay && pinUnassigned ? unassignedW : 0);
      const visLeft = sr.left + stickyLeft + 24;
      const visRight = Math.min(sr.right, window.innerWidth - panelW) - 24;
      let dx = 0;
      if (g.left < visLeft) dx = g.left - visLeft;
      // A card wider than the free space keeps its start (time, name) in view rather than its end.
      else if (g.right > visRight) dx = Math.min(g.right - visRight, g.left - visLeft);
      if (columns.length === 1) dx = 0; // one column: sliding sideways would only cut its own name off (the panel shows the booking)
      let dy = 0;
      if (g.top < sr.top + headerH + 4) dy = g.top - (sr.top + headerH + 12); // the sticky column header sits inside the scroller
      else if (g.bottom > sr.bottom - 12) dy = g.bottom - sr.bottom + 48;
      if (dx || dy) scrollGridBy(scroller, vs, dx, dy, behavior);
    };
    // Measure the real panel, size the spacer to it, then (after the spacer rendered) scroll into view.
    let timer2;
    const timer = setTimeout(() => {
      setSpacerW(panelWidthNow());
      timer2 = setTimeout(ensureVisible, 60);
    }, 80);
    return () => { clearTimeout(timer); clearTimeout(timer2); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey, nested]); // the vertical scroller is replaced when the pointer type changes: rebind to the new one

  // Live preview of the block being added/edited, in its final hatched neutral style; the edge turns red when it sits on
  // existing bookings. Whole-location blocks show on every column; therapist/room blocks only on their own column (therapist /
  // room view respectively), mirroring getManualBlockRanges.
  const renderBlockPreview = (colId, day, colType) => {
    const g = draftGhost;
    const visible = g.wholeBranch
      || (colType === 'therapist' && g.therapistId === colId)
      || (colType === 'room' && g.roomId === colId);
    if (!visible) return null;
    const startMin = Number(g.startTime.slice(0, 2)) * 60 + Number(g.startTime.slice(3, 5));
    const endMin = startMin + (g.durationMinutes || 30);
    const pad = (n) => String(n).padStart(2, '0');
    const endStr = `${pad(Math.floor(endMin / 60) % 24)}:${pad(endMin % 60)}`;
    const h = Math.max(timeToHeight(g.startTime, endStr), 20);
    return (
      <div
        key={`block-preview-${colId}-${day}`}
        data-draft-ghost="true"
        data-block-preview="true"
        className={`absolute inset-x-0.5 rounded-spa pointer-events-none overflow-hidden px-2 py-1 z-0 ${g.overlap ? 'border-[1.5px] border-error' : 'border border-text-tertiary/60'}`}
        style={{
          top: timeToTop(g.startTime),
          height: h,
          // Translucent and below booking cards (DOM order, z-0) so any booking it sits on stays visible and clickable.
          backgroundColor: 'rgba(244,244,246,0.45)',
          backgroundImage: 'repeating-linear-gradient(135deg, rgba(14,13,12,0.025) 0, rgba(14,13,12,0.025) 1px, transparent 1px, transparent 7px)',
        }}
      >
        <div className={`font-body text-[11px] leading-tight truncate ${g.overlap ? 'text-error' : 'text-text-secondary'}`}>{g.label || 'Blocked'}</div>
        {h >= 36 && <div className={`font-body text-[11px] leading-tight truncate ${g.overlap ? 'text-error/80' : 'text-text-tertiary'}`}>{formatClockTime(g.startTime, use24h)}–{formatClockTime(endStr, use24h)}</div>}
      </div>
    );
  };

  // Preview of the transfer window on the therapist's column: shaded from the start moment to the estimated return
  // (or to the end of the open day for a permanent / not-yet-complete transfer).
  const renderTransferPreview = (colId, day, colType) => {
    const g = draftGhost;
    if (colType !== 'therapist' || colId !== g.therapistId || !g.date || !g.startTime || day < g.date) return null;
    if (g.endDate && day > g.endDate) return null;
    if (!g.endDate && !g.permanent && day > g.date) return null;
    const from = day === g.date ? (g.startTime > openHourStr ? g.startTime : openHourStr) : openHourStr;
    let to = closeHourStr;
    if (g.endDate && day === g.endDate && g.endTime) to = g.endTime < closeHourStr ? g.endTime : closeHourStr;
    if (to <= from) return null;
    const h = Math.max(timeToHeight(from, to), 20);
    const back = g.endDate ? `back ${formatBackLabel(g.endDate, g.endTime)}` : g.permanent ? 'permanently' : '';
    return (
      <div
        key={`transfer-preview-${colId}-${day}`}
        data-draft-ghost="true"
        data-transfer-preview="true"
        className="absolute inset-x-0.5 rounded-spa pointer-events-none overflow-hidden px-2 py-1 z-4 border-[1.5px] border-dashed border-primary/50"
        style={{ top: timeToTop(from), height: h, backgroundColor: 'rgba(45,90,39,0.07)' }}
      >
        <div className="font-body text-[11px] leading-tight text-primary/80 truncate">Transferred{back ? ` · ${back}` : ''}</div>
      </div>
    );
  };
  const formatBackLabel = (ymd, hm) => {
    const [h, m] = (hm || '00:00').split(':').map(Number);
    const t = formatClockTime(`${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`, use24h);
    if (ymd === todayStr) return t;
    return `${new Date(`${ymd}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${t}`;
  };

  // Dashed "New booking" ghost for the quick-create draft (follows the panel's date / time / therapist / service).
  // ZNLY-666: while a move is waiting to be confirmed, the booking's original spot keeps a faded, non-interactive copy.
  const renderMoveGhost = (colId, day) => {
    if (!moveGhost || moveGhost.date !== day || (colId !== 'all' && moveGhost.colId !== colId)) return null; // a merged day column ('all', week / 4-day) matches by date only
    const b = moveGhost.booking;
    return (
      <div data-move-ghost="true" aria-hidden="true" className="absolute left-0.5 right-0.5 rounded-spa pointer-events-none overflow-hidden border border-dashed border-text-tertiary bg-text-tertiary/10 px-[9px] py-[3px] opacity-60"
        style={{ top: timeToTop(b.startTime), height: timeToHeight(b.startTime, b.endTime) - CARD_GAP }}>
        <div className="font-data text-[11px] text-text-secondary whitespace-nowrap">{formatClockRange(b.startTime, b.endTime, use24h)}</div>
        <div className="font-body font-semibold text-[12.5px] text-text-primary truncate">{hideSensitive ? '•••••' : nameForList(b.customerName, b.customerPhone)}</div>
      </div>
    );
  };

  // The draft's services (one ghost each) and the column each one is drawn in; none for a block / transfer preview or another day.
  const draftServices = (day) => (draftGhost && !draftGhost.kind && draftGhost.startTime && draftGhost.date === day ? [draftGhost, ...(draftGhost.extras || [])] : []);
  const draftColOf = (x, colId) => (colId === 'all' ? 'all' : (columnMode === 'room' ? x.roomId : x.therapistId) || 'unassigned');

  const renderDraftGhost = (colId, day, colType) => {
    if (!draftGhost) return null;
    if (draftGhost.kind === 'transfer') return renderTransferPreview(colId, day, colType);
    if (!draftGhost.startTime || draftGhost.date !== day) return null;
    if (draftGhost.kind === 'block') return renderBlockPreview(colId, day, colType);
    // One ghost per service of the draft, each on its own staff / room column.
    const all = draftServices(day);
    const colOf = (x) => draftColOf(x, colId);
    return all.map((d, i) => {
    if (colOf(d) !== colId) return null;
    const startMin = Number(d.startTime.slice(0, 2)) * 60 + Number(d.startTime.slice(3, 5));
    const endMin = startMin + (d.durationMinutes || 30);
    const pad = (n) => String(n).padStart(2, '0');
    const endStr = `${pad(Math.floor(endMin / 60) % 24)}:${pad(endMin % 60)}`;
    const range = `${formatClockTime(d.startTime, use24h)}–${formatClockTime(endStr, use24h)}`;
    // A short service gets a readable minimum height, but never past the start of the next service in this column.
    const next = all.filter((x) => colOf(x) === colId && x.startTime > d.startTime).map((x) => x.startTime).sort()[0];
    const ghostHeight = Math.min(Math.max(timeToHeight(d.startTime, endStr), 22), next ? timeToTop(next) - timeToTop(d.startTime) - 1 : Infinity);
    const tiny = ghostHeight < 22;
    const name = draftGhost.name ? (hideSensitive ? '•••••' : draftGhost.name) : 'New booking';
    const title = d.serviceName ? `${name} · ${d.serviceName}` : name;
    const bad = draftGhost.overlap;
    const tone = bad ? 'text-error' : 'text-primary';
    return (
      <div
        key={`draft-${i}`}
        data-draft-ghost="true"
        className={`absolute inset-x-0.5 rounded-spa pointer-events-none px-2 overflow-hidden z-4 border-dashed ${tiny ? 'border flex flex-col justify-center' : `border-[1.5px] ${ghostHeight >= 36 ? 'py-1' : 'py-px'}`} ${
          bad ? 'border-error bg-error/6' : 'border-primary bg-primary/6'
        }`}
        style={{ top: timeToTop(d.startTime), height: ghostHeight }}
      >
        {ghostHeight >= 36 ? (
          <>
            <span className={`font-body text-[11px] leading-tight truncate block ${tone}`}>{range}</span>
            <span className={`font-body text-[11px] font-medium leading-tight truncate block ${tone}`}>{ghostHeight < 50 ? title : name}</span>
            {d.serviceName && ghostHeight >= 50 && <span className={`font-body text-[11px] leading-tight truncate block ${tone}`}>{d.serviceName}</span>}
          </>
        ) : (
          <span className={`font-body ${tiny ? 'text-[9px] leading-none' : 'text-[11px] leading-tight'} truncate block ${tone}`}>{range}{d.serviceName ? ` ${title}` : ''}</span>
        )}
      </div>
    );
    });
  };

  // Manual-block occurrences covering this column/day as renderable ranges. A block with neither
  // therapistId nor roomId is a whole-branch block and applies to every column (including
  // Unassigned and the 4-day day columns). Therapist/room-scoped blocks only show in the matching
  // view: therapist blocks in therapist mode, room blocks in room mode.
  const getManualBlockRanges = (col, day, occurrences) => {
    if (!occurrences?.length) return [];
    return occurrences
      .filter(occ => {
        if (occ.date !== day) return false;
        if (!occ.therapistId && !occ.roomId) return true;
        if (col.type === 'therapist') return occ.therapistId === col.id;
        if (col.type === 'room') return occ.roomId === col.id;
        return false;
      })
      .map(occ => ({
        fromTime: occ.startTime,
        toTime: occ.endTime,
        description: occ.description,
        blockId: occ.blockId,
        seriesId: occ.seriesId,
        day: occ.date,
        // Column this occurrence is rendered under — drag-to-move uses it to detect a column change.
        colId: occ.therapistId || occ.roomId || col.id,
        // Whole-branch blocks render one copy per column; moving one must not narrow it to a single column.
        isWholeBranch: !occ.therapistId && !occ.roomId,
      }));
  };

  // Resize a manual block by dragging its bottom edge: live preview via `resizingBlock`
  // state, snapped to 5 minutes and persisted on mouseup (scoped to this occurrence).
  const [resizingBlock, setResizingBlock] = useState(null); // { blockId, day, previewHeight }
  const blockResizeRef = useRef(null);
  const handleBlockResizeStart = useCallback((e, block, day) => {
    e.stopPropagation();
    e.preventDefault();
    const startY = e.clientY;
    const startHeight = Math.max(timeToHeight(block.fromTime, block.toTime), 20);
    blockResizeRef.current = { blockId: block.blockId, day, startY, startHeight };
    setResizingBlock({ blockId: block.blockId, day, previewHeight: startHeight });

    const handleMouseMove = (moveEvent) => {
      const ref = blockResizeRef.current;
      if (!ref) return;
      const newHeight = Math.max(20, ref.startHeight + (moveEvent.clientY - ref.startY));
      setResizingBlock({ blockId: ref.blockId, day: ref.day, previewHeight: newHeight });
    };

    const handleMouseUp = (upEvent) => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
      const ref = blockResizeRef.current;
      blockResizeRef.current = null;
      setResizingBlock(null);
      if (!ref) return;
      // A plain click (no real drag) must never commit a resize.
      if (Math.abs(upEvent.clientY - ref.startY) < 5) return;
      const rawHeight = Math.max(20, ref.startHeight + (upEvent.clientY - ref.startY));
      const snappedMinutes = Math.max(10, Math.round((rawHeight / eHH * 60) / CAL_STEP_MIN) * CAL_STEP_MIN);
      const originalMinutes = Math.round(ref.startHeight / eHH * 60);
      if (snappedMinutes === originalMinutes) return;
      onResizeManualBlock?.({ blockId: ref.blockId, day: ref.day, durationMinutes: snappedMinutes });
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
  }, [eHH, onResizeManualBlock]);

  const handleDeleteBlockClick = useCallback((e, block, day) => {
    e.stopPropagation();
    onDeleteManualBlock?.({ blockId: block.blockId, day, seriesId: block.seriesId, description: block.description });
  }, [onDeleteManualBlock]);

  const renderManualBlocks = (col, day) =>
    getManualBlockRanges(col, day, blockOccurrences)
      .filter((range) => !(draftGhost?.hideBlock && draftGhost.hideBlock.blockId === range.blockId && draftGhost.hideBlock.day === range.day))
      .map((range, i) => {
      const isResizingThis = resizingBlock?.blockId === range.blockId && resizingBlock?.day === range.day;
      const blockHeight = isResizingThis
        ? resizingBlock.previewHeight
        : Math.max(timeToHeight(range.fromTime, range.toTime), 20);
      return (
        <ManualBlockOverlay
          key={`manual-block-${range.blockId}-${range.day}-${col.id}-${i}`}
          range={{ ...range, colId: range.isWholeBranch ? col.id : range.colId }}
          blockTop={timeToTop(range.fromTime)}
          blockHeight={blockHeight}
          onDeleteClick={onDeleteManualBlock ? (e) => handleDeleteBlockClick(e, range, range.day) : undefined}
          onResizeStart={onResizeManualBlock ? (e) => handleBlockResizeStart(e, range, range.day) : undefined}
          onClick={() => onEditManualBlock?.(range)}
          passThrough={pickMode}
          use24h={use24h}
        />
      );
    });

  // A therapist who's already checked out is blocked from their check-out time through
  // the rest of THAT specific day only — other days on the same column stay bookable.
  const getCheckoutBlockRange = (col, day) => {
    const checkOutTime = checkedOutByTherapistAndDate?.[`${col.id}_${day}`];
    if (!checkOutTime) return null;
    const parts = toKathmanduParts(checkOutTime);
    if (!parts || parts.date !== day) return null;
    if (parts.time <= openHourStr) return { fromTime: openHourStr, toTime: closeHourStr };
    return { fromTime: parts.time, toTime: closeHourStr };
  };

  // Current time
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(id);
  }, []);
  const nowParts = toKathmanduParts(now.toISOString());
  const todayStr = nowParts?.date;
  const nowTime = (nowParts?.time || '00:00').replace(/^24:/, '00:');
  const nowTop = timeToTop(`${nowTime}:00`);
  const nowLabel = formatClockTime(nowTime, use24h);

  // Scroll the grid to the current time once, when the calendar opens on today.
  // Deferred via rAF so it runs after the flex layout has sized the scroll
  // container (setting scrollTop too early clamps it to 0). The ref guard keeps
  // it one-shot so later data refreshes don't yank the user's scroll position.
  const hasScrolledToNowRef = useRef(false);
  useEffect(() => {
    if (hasScrolledToNowRef.current || !days.includes(todayStr)) return;
    let raf1, raf2, timer;
    const tryScroll = () => {
      const el = vRef.current || scrollRef.current;
      if (!el || el.clientHeight === 0 || el.scrollHeight <= el.clientHeight) return false;
      // One scroller: the sticky header sits inside it, so centre the now-line below the header. Nested: the header is outside the up/down scroller.
      const headerH = vRef.current ? 0 : (el.firstElementChild?.offsetHeight || 0);
      el.scrollTop = Math.max(0, (nowTop || 0) - (el.clientHeight - headerH) / 2);
      hasScrolledToNowRef.current = true;
      return true;
    };
    if (!tryScroll()) {
      raf1 = requestAnimationFrame(() => {
        if (!tryScroll()) {
          raf2 = requestAnimationFrame(() => {
            if (!tryScroll()) timer = setTimeout(tryScroll, 200);
          });
        }
      });
    }
    return () => {
      if (raf1) cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
      if (timer) clearTimeout(timer);
    };
  }, [days, todayStr, nowTop]);

  // Phone day: columns fill the screen in whole units (3 at 360-430) and zoom never changes their width.
  // Desktop Day view with many staff: exactly 5 staff columns fit beside the pinned time + Unassigned columns (tablet: 2), the rest
  // scroll sideways and snap to whole columns. Fewer staff keep the normal 200px columns.
  const [bodyW, setBodyW] = useState(0);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => setBodyW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const staffCount = columns.filter(c => c.type !== 'unassigned').length;
  const perScreen = viewportW >= 1024 ? 5 : 2;
  const fitCols = !isPhone && !isMultiDay && bodyW > 0 && staffCount > perScreen;
  const fitColW = fitCols ? Math.max(120, Math.floor((bodyW - TIME_COL_WIDTH) / (perScreen + (hideUnassigned || !freezeUnassigned ? 0 : 1)))) : 0;
  const baseColWidth = phoneDay ? phoneColumnWidth(viewportW) : isPhone && isMultiDay ? Math.floor(((bodyW || viewportW) - TIME_COL_WIDTH) / 2) : // phone Week / 4-Day: two days fill the grid (its width, not the window's, or a third peeks in), the rest scroll sideways, so a card is never squeezed to a sliver
     fitCols ? fitColW : Math.round((isMultiDay ? 80 : 200) * zoomScale);
  // showAll: the most lanes any one column needs, so each column is wide enough for SHOW_ALL_LANE_PX per lane
  const showAllLanes = useMemo(() => {
    if (!showAll || isMultiDay || phoneDay) return 0;
    let most = 1;
    for (const list of Object.values(bookingsByDayAndCol[currentDate] || {})) {
      for (const cluster of clusterOverlapping(list, (24 / eHH) * 60)) most = Math.max(most, assignPhoneLanes(cluster, 0, 50).placed.reduce((m, x) => Math.max(m, x.lane + 1), 1));
    }
    return most;
  }, [showAll, isMultiDay, phoneDay, bookingsByDayAndCol, currentDate, eHH]);
  const minColWidth = showAllLanes > 1 ? Math.max(baseColWidth, showAllLanes * SHOW_ALL_LANE_PX + 4) : baseColWidth;
  // Week / 4-Day on desktop: every day column is the same fixed width (a card needs ~140 px for its whole start–end, so 3 side by side); a moment
  // with more cards than that keeps the "+N" box. The grid scrolls sideways when the days are wider than the screen.
  // 4-Day: the four days share the screen when each still gets MULTI_DAY_MIN_PX (stage shows all four at 1440); Week keeps the fixed width and scrolls.
  const dayWidth = () => (fitMulti
    ? (days.length <= 4 && bodyW > 0 ? Math.max(minColWidth, MULTI_DAY_MIN_PX, Math.min(MULTI_DAY_COL_PX, Math.floor((bodyW - TIME_COL_WIDTH) / days.length))) : Math.max(minColWidth, MULTI_DAY_COL_PX))
    : minColWidth);
  const pinUnassigned = !hideUnassigned && !phoneDay && freezeUnassigned;
  lockCfgRef.current = { phoneDay, colW: minColWidth };
  const unassignedW = minColWidth;

  // Phone "+N" tile: the bookings it hides, listed in a bottom sheet (each row opens the booking).
  const [overflowSheet, setOverflowSheet] = useState(null);

  // Phone: soft shadow on the right edge while more columns lie off-screen.
  const [moreRight, setMoreRight] = useState(false);
  const updateMoreRight = useCallback(() => {
    const el = scrollRef.current;
    setMoreRight(!!el && el.scrollWidth - el.clientWidth - el.scrollLeft > 2);
  }, []);

  // ── Column header tooltip (fixed-position to escape overflow-hidden) ──
  const [headerTooltip, setHeaderTooltip] = useState(null);
  const [isHeaderDragging, setIsHeaderDragging] = useState(false);
  const showHeaderTooltip = useCallback((e, name) => {
    if (isHeaderDragging) return;
    const rect = e.currentTarget.getBoundingClientRect();
    setHeaderTooltip({ name, x: rect.left + rect.width / 2, y: rect.bottom + 4 });
  }, [isHeaderDragging]);
  const hideHeaderTooltip = useCallback(() => setHeaderTooltip(null), []);
  const headerTipTimer = useRef(null);
  const lastHeaderDragRef = useRef(0); // a click right after a header drag is the drag's release, not a tap
  const [staffMenu, setStaffMenu] = useState(null); // { col, x, y, subtitle } — staff header menu
  useEffect(() => () => clearTimeout(headerTipTimer.current), []);

  // ── Header drag-to-reorder (nested DndContext) ────────────
  const headerSensors = useSensors(
    useSensor(MouseOnlyPointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: HOLD_CONSTRAINT }), // ZNLY-666: a swipe on the header scrolls; hold, then drag
  );
  const { ghost: moveGhost, pickedKey: movePickedKey } = useContext(MoveModeContext);
  const cardActive = !!activeDragId || !!movePickedKey;
  cardActiveRef.current = cardActive;

  // ── Column header renderer ────────────────────────────────
  const stackedHeader = !isMultiDay; // Day view (phone and desktop) uses the avatar / name / status header: stacked on phone, one row on desktop (mockup 2A)
  const rowHeader = stackedHeader && !isPhone;
  const headerH = phoneDay ? 76 : !isMultiDay ? 46 : 40;
  const renderColumnHeader = (col) => {
    const isUnassigned = col.type === 'unassigned';
    const activeBlock = col.type !== 'unassigned' && days.includes(todayStr)
      ? getManualBlockRanges(col, todayStr, blockOccurrences)
          .find(r => nowTime >= r.fromTime.slice(0, 5) && nowTime < r.toTime.slice(0, 5))
      : null;
    // Online-unassigned copy only applies to the synthetic Unassigned/No Room column and only when there is something to flag.
    const onlineUnassignedTooltip = isUnassigned && col.onlineUnassignedCount > 0
      ? (col.allSelfService
          ? `Please allocate the customer to a dedicated ${locationLabel.toLowerCase()}`
          : `${col.onlineUnassignedCount} new online booking${col.onlineUnassignedCount > 1 ? 's' : ''} — please assign to a ${staffWord()} and allocate the ${locationLabel.toLowerCase()}`)
      : null;
    const hdrShift = col.type === 'therapist' && viewMode === 'day' ? shiftHeaderInfo(shiftOf(col.id, currentDate), { isToday: currentDate === todayStr, nowMin: hhmmToMinutes(nowTime), attendance: attendanceByTherapist?.[col.id], branchClosed: isClosedByBlocks(blockOccurrences, currentDate) }) : null;
    const trDesc = col.type === 'therapist' ? describeColumnTransfer(col, { day: currentDate, use24h, labels: { branch: (locationLabel || 'branch').toLowerCase() } }) : null;
    // The one status line under the name: transfer, else "back at", else the shift. Desktop and phone share this (phone only gets a larger size).
    const statusLine = (phone, dotOnly = false) => (trDesc ? (
      <TransferHeaderLine desc={trDesc} onOpen={() => onEditTransfer?.(col)} phone={phone} />
    ) : activeBlock ? (
      <span className={`font-body ${phone ? `${phoneDay ? 'text-[10.5px]' : 'text-[11px]'} max-w-full` : 'text-[10px]'} leading-tight text-text-tertiary truncate`}>
        back at {formatClockTime(activeBlock.toTime, use24h)}
      </span>
    ) : hdrShift && (dotOnly ? (
      // Row header (day view): a clipped "Not ch…" reads like a second menu, so only the status dot stays; the words are in its tooltip.
      <Tooltip label={hdrShift.text} className="contents"><i className="inline-block w-2 h-2 rounded-full shrink-0" style={{ background: STATUS_DOT_COLOR[hdrShift.dot] }} aria-label={hdrShift.text} /></Tooltip>
    ) : (
      <span
        data-shift-line={hdrShift.tone}
        className={`font-data ${phone ? `${phoneDay ? 'text-[10.5px]' : 'text-[11px]'} max-w-full` : 'text-[10px]'} leading-tight truncate text-text-tertiary`}
        style={{ color: hdrShift.tone === 'leave' ? SHADE_STYLES.leave.color : hdrShift.tone === 'alert' ? '#B45309' : hdrShift.tone === 'shift' ? undefined : SHADE_STYLES.off.color }}
      >
        <i className="inline-block w-1.5 h-1.5 rounded-full mr-1 align-middle" style={{ background: STATUS_DOT_COLOR[hdrShift.dot] }} />
        {hdrShift.text}
      </span>
    )));
    const initials = col.name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
    return (
      <div
        key={col.id}
        data-col-header
        className={`relative flex-1 ${isPhone ? 'border-r border-border last:border-r-0' : (col.type === 'unassigned' || col.id === regularColumns[regularColumns.length - 1]?.id ? '' : 'border-r border-[#ececef]')} ${phoneDay ? 'h-[76px]' : stackedHeader ? 'h-[46px]' : 'h-10'} flex items-center justify-center px-2 ${stackedHeader && isUnassigned && columnMode !== 'room' && assignCount > 0 ? 'bg-warning/10' : ''}`}
        style={{ minWidth: minColWidth, ...(snapCols && !(isUnassigned && pinUnassigned) ? { scrollSnapAlign: 'start', scrollSnapStop: phoneDay ? 'always' : undefined } : null) }}
        onMouseEnter={(e) => showHeaderTooltip(e, onlineUnassignedTooltip || [col.name, hdrShift?.full, trDesc?.sentence].filter(Boolean).join(' · '))}
        onMouseLeave={hideHeaderTooltip}
        onClick={staffDayActions && col.type === 'therapist' && viewMode === 'day' ? (e) => {
          if (Date.now() - lastHeaderDragRef.current < 300) return;
          const r = e.currentTarget.getBoundingClientRect();
          hideHeaderTooltip();
          setStaffMenu({ col, x: r.left, y: r.bottom + 2, subtitle: hdrShift?.full || hdrShift?.text || null });
        } : phoneDay && col.type === 'therapist' ? (e) => {
          // Touch: a tap shows the same full-sentence tooltip desktop shows on hover; it clears itself after a few seconds.
          showHeaderTooltip(e, [col.name, hdrShift?.full, trDesc?.sentence].filter(Boolean).join(' · '));
          clearTimeout(headerTipTimer.current);
          headerTipTimer.current = setTimeout(hideHeaderTooltip, 4000);
        } : undefined}
      >
        {stackedHeader ? (
          <Tooltip label={phoneDay ? col.name : undefined} className="contents"><div className={`flex items-center justify-center min-w-0 w-full overflow-hidden ${rowHeader ? 'gap-1.5' : 'flex-col gap-[2px]'} ${isUnassigned && onToggleFreezeUnassigned && !phoneDay ? 'pe-5' : ''} ${isUnassigned && col.onlineUnassignedCount > 0 ? 'ps-5' : ''}`}>
            {isUnassigned && col.onlineUnassignedCount > 0 && (
              <Tooltip label={onlineUnassignedTooltip} className="contents"><span
                className="absolute left-1.5 top-1.5 min-w-[16px] h-4 px-1 bg-warning text-white rounded-full text-[10px] font-medium flex items-center justify-center"
                aria-label={onlineUnassignedTooltip}
              >
                {col.onlineUnassignedCount}
              </span></Tooltip>
            )}
            {isUnassigned && onToggleFreezeUnassigned && !phoneDay && (
              <Tooltip label={freezeUnassigned ? 'Unpin column' : 'Pin column'} className="contents"><Button variant="ghost" size="xs" iconOnly iconName={freezeUnassigned ? 'Pin' : 'PinOff'} aria-label={freezeUnassigned ? 'Unpin column' : 'Pin column'}
                data-no-drag-create
                onClick={(e) => { e.stopPropagation(); onToggleFreezeUnassigned(); }}
                className="absolute right-1.5 top-1.5"
              /></Tooltip>
            )}
            {isUnassigned && columnMode !== 'room' ? (
              <>
                <span className={`flex items-center ${rowHeader ? 'gap-1' : 'gap-1.5'} min-w-0 font-body text-[13px] leading-tight ${assignCount > 0 ? 'font-semibold text-warning' : 'italic text-text-tertiary'}`}>
                  {assignCount > 0 && !rowHeader && <Icon name="AlertTriangle" size={13} className="shrink-0" />}
                  <span className="truncate">{col.name}</span>
                  {assignCount > 0 && <span className="shrink-0 min-w-[18px] h-[18px] px-1.5 rounded-full bg-warning text-white text-[11px] font-bold flex items-center justify-center">{assignCount}</span>}
                </span>
                {assignCount > 0 && onOpenAssignList && (
                  <Button
                    variant="secondary"
                    size={rowHeader ? 'xs' : 'small'}
                    data-no-drag-create
                    onClick={(e) => { e.stopPropagation(); onOpenAssignList(); }}
                    className={`shrink-0 ${rowHeader ? '' : 'mt-0.5'}`}
                  >
                    Assign ›
                  </Button>
                )}
              </>
            ) : (
              <>
                <span className="relative flex items-center shrink-0">
                  <span className={`${phoneDay ? 'w-7 h-7' : rowHeader ? 'w-5 h-5 text-[8.5px]!' : 'w-[30px] h-[30px]'} rounded-full text-white flex items-center justify-center text-[11px] font-semibold`} style={{ background: isUnassigned ? '#9CA3AF' : avatarColor(col.id) }}>
                    {col.type === 'therapist' ? (photos[col.id] ? <img src={photos[col.id]} alt="" className="size-full rounded-full object-cover" /> : initials) : <Icon name={col.icon} size={14} />}
                  </span>
                  {col.type === 'therapist' && !rowHeader && (
                    <Tooltip label={col.attendance === 'Absent' ? 'Absent' : col.attendance === 'Leave' ? 'On leave' : 'Present'} className="contents"><span
                      className={`absolute -right-px -top-px w-[9px] h-[9px] rounded-full border-2 border-white ${col.attendance ? 'bg-gray-300' : 'bg-success'}`}
                    /></Tooltip>
                  )}
                </span>
                <span className={`flex items-center justify-center gap-0.5 min-w-0 ${phoneDay ? 'max-w-[94%]' : rowHeader ? 'max-w-[68%]' : 'max-w-full'}`}>
                  <span className={`font-body ${phoneDay || rowHeader ? 'text-[12px]' : 'text-[13px]'} font-medium leading-tight text-text-primary truncate`}>
                    {col.type === 'therapist' && phoneDay ? shortName(col.name) : col.name}
                  </span>
                  {/* Affordance: the ⋮ beside this name opens the staff menu (manager/admin, day view). */}
                  {staffDayActions && col.type === 'therapist' && viewMode === 'day' && (
                    <Icon name="MoreVertical" size={14} className="shrink-0 text-text-tertiary" />
                  )}
                </span>
                {rowHeader ? (
                  <>
                    {col.type === 'therapist' && (
                      <Tooltip label={col.attendance === 'Absent' ? 'Absent' : col.attendance === 'Leave' ? 'On leave' : 'Present'} className="contents"><span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${col.attendance ? 'bg-gray-300' : 'bg-success'}`}
                      /></Tooltip>
                    )}
                    <span className="shrink-0 text-[13px] text-[#8a8a90]">· {((bookingsByDayAndCol[currentDate] || {})[col.id] || []).length}</span>
                    {/* The routine shift is in the hover tooltip; only an exception (transfer, away, leave, off) stays on the row. */}
                    {col.type === 'therapist' && (trDesc || activeBlock || (hdrShift && hdrShift.tone !== 'shift')) && <span className="flex min-w-0 items-center truncate">{statusLine(false, true)}</span>}
                  </>
                ) : col.type === 'therapist' && statusLine(true)}
              </>
            )}
          </div></Tooltip>
        ) : (
        <div className="flex items-center gap-2 overflow-hidden min-w-0">
          <span className="w-6 h-6 rounded-full bg-gray-100 text-gray-700 flex items-center justify-center shrink-0 text-[10px] font-medium">
            {col.type === 'therapist' ? (photos[col.id] ? <img src={photos[col.id]} alt="" className="size-full rounded-full object-cover" /> : initials) : <Icon name={isUnassigned ? 'AlertCircle' : col.icon} size={12} />}
          </span>
          <span className="min-w-0 flex flex-col">
            <span
              className={`font-body text-[13px] font-medium truncate block leading-tight ${isUnassigned ? 'text-text-secondary italic' : 'text-text-primary'}`}
            >
              {col.name}
            </span>
            {statusLine(false)}
            {isUnassigned && columnMode !== 'room' && onOpenAssignList && assignCount > 0 && (
              <Button
                variant="ghost"
                size="xs"
                data-no-drag-create
                onClick={(e) => { e.stopPropagation(); onOpenAssignList(); }}
                className="self-start"
              >
                Assign ›
              </Button>
            )}
          </span>
          {isUnassigned && col.onlineUnassignedCount > 0 && (
            <Tooltip label={onlineUnassignedTooltip} className="contents"><span
              className="shrink-0 min-w-[16px] h-4 px-1 bg-warning text-white rounded-full text-[10px] font-medium flex items-center justify-center"
              aria-label={onlineUnassignedTooltip}
            >
              {col.onlineUnassignedCount}
            </span></Tooltip>
          )}
          {col.type === 'therapist' && (
            <Tooltip label={col.attendance === 'Absent' ? 'Absent' : col.attendance === 'Leave' ? 'On leave' : 'Present'} className="contents"><span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${col.attendance ? 'bg-gray-300' : 'bg-success'}`}
            /></Tooltip>
          )}
          {isUnassigned && onToggleFreezeUnassigned && (
            <Tooltip label={freezeUnassigned ? 'Unpin column' : 'Pin column'} className="contents"><Button variant="ghost" size="xs" iconOnly iconName={freezeUnassigned ? 'Pin' : 'PinOff'} aria-label={freezeUnassigned ? 'Unpin column' : 'Pin column'}
              onClick={(e) => { e.stopPropagation(); onToggleFreezeUnassigned(); }}
            /></Tooltip>
          )}
        </div>
        )}
      </div>
    );
  };

  // ── Shared renderers ──────────────────────────────────────
  // Identity changes whenever card positions can have changed; SharedBookingLines re-measures on it (plus its ResizeObserver).
  const sharedLayoutKey = useMemo(() => ({}), [bookingsByDayAndCol, columns, viewMode, currentDate, eHH]); // eslint-disable-line react-hooks/exhaustive-deps

  const renderTimeLabels = () => {
    const showNow = days.includes(todayStr) && nowTop >= 0 && nowTop <= totalHeight;
    return (
      <div className={`shrink-0 border-r border-[#ececef] relative bg-white ${PIN_L} z-header`} style={{ width: TIME_COL_WIDTH }}>
        {hours.map((hour) => {
          const top = (hour - openHour) * eHH + TOP_PAD;
          if (showNow && Math.abs(top - nowTop) < 14) return null; // the now pill replaces the hour label it would collide with
          return (
            <div key={hour} className="absolute w-full" style={{ top }}>
              <span className="absolute -top-2 right-2 text-right font-body text-[11px] text-[#8a8a90]">
                {formatHourLabel(hour, use24h)}
              </span>
            </div>
          );
        })}
        {showNow && (
          <div className="absolute w-full pointer-events-none" style={{ top: nowTop }}>
            <span className="absolute right-[5px] top-[-8.5px] h-[17px] px-[5px] rounded-full bg-[#e5322d] shadow-[0_1px_2px_rgba(229,50,45,.3)] flex items-center justify-center font-body text-[10px] font-semibold leading-none text-white" aria-label={`Now ${nowLabel}`}>
              {nowLabel.replace(/\s?[ap]m$/i, '') /* the time column is narrow: "6:13", as the mockup's "12:21" */}
            </span>
          </div>
        )}
      </div>
    );
  };

  // Light sub-hour lines, purely visual ("Calendar interval" setting) — position math below is hour-based and unaffected.
  const subLineFractions = intervalMinutes >= 60 ? [] : intervalMinutes <= 15 ? [0.25, 0.5, 0.75] : [0.5];

  // Hatched shading over the hours outside business hours; only non-empty when showFullDay renders those hours. Visual only.
  const renderClosedHoursShading = () => {
    const beforeHeight = Math.max(0, businessStartHour - openHour) * eHH;
    const afterTop = (Math.max(businessEndHour, openHour) - openHour) * eHH + TOP_PAD;
    const afterHeight = Math.max(0, closeHour - businessEndHour) * eHH;
    const stripeStyle = { background: SHADE_STYLES.off.background };   // plain off-hours grey; stripes are for blocks only
    return (
      <>
        {beforeHeight > 0 && <div className="absolute left-0 right-0 pointer-events-none" style={{ top: TOP_PAD, height: beforeHeight, ...stripeStyle }} />}
        {afterHeight > 0 && <div className="absolute left-0 right-0 pointer-events-none" style={{ top: afterTop, height: afterHeight, ...stripeStyle }} />}
      </>
    );
  };

  // Hour + sub-hour hairlines — rendered once per container, spans all columns
  const renderGridLines = () => (
    <>
      {hours.map((hour) => {
        const top = (hour - openHour) * eHH + TOP_PAD;
        return (
          <React.Fragment key={`lines-${hour}`}>
            <div className="absolute left-0 right-0 border-t border-[#f1f1f3]" style={{ top }} />
            {subLineFractions.map((frac) => (
              <div key={frac} className="absolute left-0 right-0 border-t border-[#f1f1f3]/50" style={{ top: top + eHH * frac }} />
            ))}
          </React.Fragment>
        );
      })}
    </>
  );

  const renderNowIndicator = (day, showDot = false) => {
    if (day !== todayStr || nowTop < 0 || nowTop > totalHeight) return null;
    return (
      <div className="absolute left-0 right-0 z-10 pointer-events-none" style={{ top: nowTop }}>
        <div className="h-0.5 -mt-px bg-[#e5322d]" />
        {showDot && isPhone && <span className="absolute left-[-3px] top-[-2px] w-1.5 h-1.5 rounded-full bg-[#e5322d]" />}
      </div>
    );
  };

  // The "+ Book · time" hover hint was removed: a slot only opens a booking when clicked (or drag-created).
  const HOVER_SNAP_MIN = CAL_STEP_MIN; // ZNLY-407: 5 minutes, the same step as the move-drag (useCalendarDnd) and the +5/-5 buttons
  const dragCreateRef = useRef(null); // drag-to-create session (see handleGridPointerDown)

  const handleBookingResize = useCallback((booking, pixelDelta, direction) => {
    if (!onBookingResize) return;
    // Convert pixel delta to minutes (eHH px = 60 min at current zoom)
    const deltaMinutes = Math.round((pixelDelta / eHH) * 60 / 5) * 5; // snap to 5-min
    if (deltaMinutes === 0) return;
    onBookingResize(booking, deltaMinutes, direction);
  }, [onBookingResize, eHH]);

  // ── Drag-to-create ────────────────────────────────────────
  // Press on empty column space and drag vertically: a live dashed ghost (snapped to 5 min) is drawn straight into the
  // column's DOM (no React state, so no re-render per move). On release `onDragCreate` opens quick-create there.
  // < 5px of movement stays a plain click (existing menu / retarget behaviour). Mouse only; Esc cancels.
  const handleGridPointerDown = (e) => {
    if (!onDragCreate || activeDragId || e.button !== 0 || e.pointerType !== 'mouse' || dragCreateRef.current) return;
    const t = e.target;
    if (!t.closest) return;
    const colEl = t.closest('[data-cal-column]');
    if (!colEl || t.closest('[data-booking-card],[data-block-overlay],button,a,input,textarea,select,[data-no-drag-create]')) return;
    dragCreateRef.current = { colEl, startY: e.clientY, dragging: false };
    const st = dragCreateRef.current;

    const toMinutes = (clientY) => { const t = timeFromPointerY({ pointerY: clientY, gridTop: colEl.getBoundingClientRect().top + TOP_PAD, hourHeight: eHH, openHour, step: HOVER_SNAP_MIN }); return t.hour * 60 + t.minute; };
    const range = (clientY) => {
      const lo = openHour * 60;
      const hi = closeHour * 60;
      const a = toMinutes(st.startY); // nearest 5 min, like the hover label and the move drop
      const b = toMinutes(clientY);
      let s0 = clientY >= st.startY ? a : b;
      let e0 = (clientY >= st.startY ? b : a) + HOVER_SNAP_MIN;
      s0 = Math.max(lo, Math.min(s0, hi - HOVER_SNAP_MIN));
      e0 = Math.max(s0 + HOVER_SNAP_MIN, Math.min(e0, hi));
      return { s0, e0 };
    };
    const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    const day = colEl.dataset.day;
    const colId = colEl.dataset.colId;
    const colType = colEl.dataset.colType;

    const paint = (clientY) => {
      const { s0, e0 } = range(clientY);
      st.range = { s0, e0 };
      if (!st.ghost) {
        st.ghost = document.createElement('div');
        st.ghost.setAttribute('data-drag-create-ghost', 'true');
        st.ghost.className = 'absolute inset-x-0.5 rounded-spa pointer-events-none px-2 py-1 overflow-hidden border-[1.5px] border-dashed';
        st.ghost.style.zIndex = '7';
        colEl.appendChild(st.ghost);
      }
      const overlap = findBlockOverlap(overlapOccurrences || [], {
        date: day, startTime: hhmm(s0), durationMinutes: e0 - s0,
        therapistId: colType === 'therapist' ? colId : null, roomId: colType === 'room' ? colId : null,
      });
      const color = overlap ? '#C0392B' : '#2D5A27';
      const g = st.ghost;
      g.style.top = `${TOP_PAD + ((s0 - openHour * 60) / 60) * eHH}px`;
      g.style.height = `${Math.max(((e0 - s0) / 60) * eHH, 16)}px`;
      g.style.borderColor = color;
      g.style.backgroundColor = overlap ? 'rgba(192,57,43,0.06)' : 'rgba(45,90,39,0.06)';
      g.style.color = color;
      g.innerHTML = '';
      const label = document.createElement('span');
      label.className = 'font-body text-[11px] leading-tight truncate block';
      label.textContent = formatBlockRange(hhmm(s0), hhmm(e0));
      g.appendChild(label);
    };

    const cleanup = () => {
      document.removeEventListener('pointermove', onMove, true);
      document.removeEventListener('pointerup', onUp, true);
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointercancel', onCancel, true);
      if (st.ghost) st.ghost.remove();
      document.body.style.userSelect = st.prevUserSelect ?? '';
      dragCreateRef.current = null;
    };
    const swallowNextClick = () => {
      const stop = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
      document.addEventListener('click', stop, true);
      setTimeout(() => document.removeEventListener('click', stop, true), 0);
    };
    function onMove(ev) {
      if (!st.dragging) {
        if (Math.abs(ev.clientY - st.startY) < 5) return;
        st.dragging = true;
        st.prevUserSelect = document.body.style.userSelect;
        document.body.style.userSelect = 'none';
        window.getSelection?.()?.removeAllRanges?.();
      }
      paint(ev.clientY);
    }
    function onUp() {
      const dragged = st.dragging;
      const r = st.range;
      cleanup();
      if (!dragged || !r) return; // a click: normal handlers run
      swallowNextClick();
      onDragCreate({
        day, colId, colName: colEl.dataset.colName, colType,
        hour: Math.floor(r.s0 / 60), minute: r.s0 % 60, dragMinutes: r.e0 - r.s0,
      });
    }
    function onCancel() { const d = st.dragging; cleanup(); if (d) swallowNextClick(); }
    function onKey(ev) {
      if (ev.key !== 'Escape') return;
      ev.preventDefault(); ev.stopPropagation();
      const d = st.dragging;
      cleanup();
      // The button is still down: swallow the click its release will generate.
      if (d) document.addEventListener('pointerup', swallowNextClick, { once: true, capture: true });
    }
    document.addEventListener('pointermove', onMove, true);
    document.addEventListener('pointerup', onUp, true);
    document.addEventListener('pointercancel', onCancel, true);
    document.addEventListener('keydown', onKey, true);
  };

  // ── Availability shading (ZNLY-100) ─────────────────────────
  // Rows come from therapist_shifts_for_range; nothing here works out a shift. The 4-Day / Week columns are days with every
  // therapist's bookings merged, so there is no per-therapist time axis to shade there: Day view only.
  const shiftOf = (thId, day) => (thId ? shiftsByTherapist?.[thId]?.[day] || null : null);
  // Why an existing booking now breaks the availability rule (null when it doesn't): { text: 'in a block', note: 'In a block 11:00–12:00 · booking kept' }.
  const outsideOf = (col, day, booking) => {
    const row = shiftOf(viewMode === 'day' ? shadeTherapistId(col) : null, day);
    if (!row || !booking.startTime || !booking.endTime) return null;
    const verdict = slotVerdict(row, hhmmToMinutes(booking.startTime), hhmmToMinutes(booking.endTime));
    return verdict ? { text: outsideReasonText(verdict), note: outsideNote(verdict, fmtHHMM) } : null;
  };
  const shadeTherapistId = (col) => (viewMode === 'day' && col.type === 'therapist' ? col.id : null);
  const minToTop = (min) => (min - openHour * 60) / 60 * eHH + TOP_PAD;
  const fmtHHMM = (t) => formatClockTime(t, use24h);
  const openSlot = (info) => {
    const start = info.hour * 60 + info.minute;
    const v = info.colType === 'therapist' ? slotVerdict(shiftOf(info.colId, info.day), start, start + 30, { therapistName: info.colName }) : null;
    onEmptySlotClick?.({ ...info, reason: v?.message || null, reasonOverridable: v ? v.overridable : null });
  };

  const handleColumnClick = (e, day, col) => {
    if (activeDragId || !onEmptySlotClick) return;
    const gridTop = e.currentTarget.getBoundingClientRect().top + TOP_PAD;
    const { hour, minute } = timeFromPointerY({ pointerY: e.clientY, gridTop, hourHeight: eHH, openHour, step: HOVER_SNAP_MIN });
    if (e.clientY < gridTop || hour >= closeHour) return;
    openSlot({ day, colId: col.id, colName: col.name, colType: col.type, hour, minute, clientX: e.clientX, clientY: e.clientY });
  };

  // Checked-out overlay: therapist has already clocked out for this specific day,
  // so the rest of that day's column is blocked. pointer-events-none so clicks
  // still reach the column's own onClick, separately blocked in
  // onEmptySlotClick/handleDragEnd. Sits below the booking cards (rendered
  // after) so cards stay visible.
  // Plain grey = off shift, amber stripes = break, purple stripes = leave, grey stripes + label = at another branch.
  // Blocks keep their own interactive layer (renderManualBlocks). Pointer-events stay on so the title tooltip works;
  // clicks bubble to the column, so an empty-slot click on shaded time still reaches the menu (which explains why).
  const renderShadeOverlays = (col, day) => {
    const thId = shadeTherapistId(col);
    const row = shiftOf(thId, day);
    const name = (therapists.find((t) => t.id === thId) || {}).name;
    const lo = openHour * 60;
    const hi = closeHour * 60;
    const rpcSegs = row ? buildShadeSegments(row, fmtHHMM) : [];
    // An applied transfer moves branch_id, so the availability RPC no longer shades the branch they left: draw that window in the
    // same 'branch' look, unless the RPC already did (upcoming transfer).
    const transferSegs = thId ? dedupeAgainst(
      transferShadeSegments(col, day, { openMin: lo, closeMin: hi, fmt: fmtHHMM }),
      rpcSegs.filter((x) => x.kind === 'branch'),
    ).map((x) => ({ ...x, kind: 'branch', code: 'OTHER_BRANCH' })) : [];
    if (!rpcSegs.length && !transferSegs.length) return null;
    // ZNLY-113: a visitor's column is shaded outside their window here: "Not at <this branch>" before it, "Back at <home>" after it.
    const winStart = col.transferredIn ? toKathmanduParts(col.transferStartAt) : null;
    const visitorLabel = (seg) => {
      if (!winStart || seg.kind !== 'branch') return seg;
      const startMin = (Number(winStart.time.slice(0, 2)) * 60) + Number(winStart.time.slice(3, 5));
      const sameDay = winStart.date === day;
      const before = sameDay && seg.startMin < startMin;
      return { ...seg, label: before ? `Not at ${col.transferToBranch || `this ${wordBranch()}`}` : `Back at ${col.transferFromBranch || col.fromBranch || 'home'}` };
    };
    return [...rpcSegs, ...transferSegs].map(visitorLabel).map((seg, i) => {
      const s0 = Math.max(seg.startMin, lo);
      const e0 = Math.min(seg.endMin, hi);
      if (e0 <= s0) return null;
      const height = (e0 - s0) / 60 * eHH;
      const look = SHADE_STYLES[seg.kind];
      const tip = seg.label || (row && slotVerdict(row, seg.startMin, seg.endMin, { therapistName: name })?.message) || undefined;
      return (
        <Tooltip key={`shade-${seg.kind}-${seg.startMin}-${i}`} label={selectedBookingId || draftGhost || movePickedKey != null || activeDragId ? undefined : tip} className="contents"><div
          data-shade={seg.kind}
          onClick={seg.kind === 'branch' && onEditTransfer && (col.transferredOut || col.transferredIn || col.scheduledTransfer)
            ? (e) => { e.stopPropagation(); onEditTransfer(col); }
            : undefined}
          className={`absolute inset-x-0 overflow-hidden${seg.kind === 'branch' && onEditTransfer && (col.transferredOut || col.transferredIn || col.scheduledTransfer) ? ' cursor-pointer' : ''}`}
          style={{ top: minToTop(s0), height, background: look.background }}
        >
          {seg.label && height >= 28 && (
            <span className="absolute left-2 top-1 font-body text-[11px] leading-tight truncate pr-2" style={{ color: look.color, maxWidth: '100%' }}>{seg.label}</span>
          )}
        </div></Tooltip>
      );
    });
  };

  const renderCheckoutOverlay = (col, day) => {
    const range = getCheckoutBlockRange(col, day);
    if (!range) return null;
    const blockTop = timeToTop(range.fromTime);
    const blockHeight = Math.max(timeToHeight(range.fromTime, range.toTime), 20);
    return (
      <div
        className="absolute inset-x-0 pointer-events-none flex items-start justify-center pt-1.5 overflow-hidden"
        style={{
          top: blockTop,
          height: blockHeight,
          backgroundColor: 'rgba(100,116,139,0.35)',
        }}
      >
        <span className="text-[9px] font-caption font-caption-semibold text-white uppercase tracking-wider bg-slate-600 border border-slate-700/60 px-1.5 py-0.5 rounded-spa shadow-spa-resting">
          Checked out
        </span>
      </div>
    );
  };

  // Booking cards for a column with overlap handling: overlapping bookings are clustered side by side, with a
  // "+N" overflow badge past MAX_VISIBLE_OVERLAP and a hover "+" to add a booking at the cluster's start.
  const renderClusteredCards = (col, day, colBookings, v) => {
    const clusters = clusterOverlapping(colBookings, (cardMinPx / eHH) * 60); // cardMinPx = the shortest a card is drawn
    const ghostStarts = draftServices(day).filter((x) => draftColOf(x, col.id) === col.id).map((x) => x.startTime.slice(0, 5)).sort();
    return clusters.map(cluster => {
      // Phone: at most 2 lanes; a 3rd+ overlapping booking collapses into a "+N" tile that opens the list (ZNLY-299).
      const phoneLanes = phoneDay ? assignPhoneLanes(cluster, (24 / eHH) * 60) : null;
      // Desktop: bookings that do not overlap in time share a lane (a 10-min card sits under the one before it, full lane width) instead of
      // each taking its own column, so a card gets the widest slot it can and its start–end time is not cut. Needs more than 3 lanes: the old
      // one-column-per-card + "+N" layout.
      const deskLanes = !phoneDay && !(isPhone && isMultiDay) && cluster.length > 1 ? assignPhoneLanes(cluster, fitMulti ? (cardMinPx / eHH) * 60 : 0, showAll ? 50 : MAX_VISIBLE_OVERLAP) : null;
      const laneCount = deskLanes && deskLanes.hidden.length === 0 ? Math.max(...deskLanes.placed.map((x) => x.lane)) + 1 : 0;
      const useLanes = laneCount > 0;
      // Phone Week / 4-Day: overlapping bookings stack one under the other at full column width (start–end and name always whole); each card
      // starts at its own time or just under the one above, so a later card can sit a little below its real time.
      const stackPhone = isPhone && isMultiDay && cluster.length > 1;
      const stackAt = {};
      if (stackPhone) {
        let y = 0;
        [...cluster].sort((x, z) => (x.startTime < z.startTime ? -1 : x.startTime > z.startTime ? 1 : 0)).forEach((b) => {
          const top = Math.max(timeToTop(b.startTime) - timeToTop(cluster[0].startTime), y);
          const h = Math.max(timeToHeight(b.startTime, b.endTime, cardMinPx) - CARD_GAP, STACK_CARD_PX - CARD_GAP);
          stackAt[b.id] = { top, h };
          y = top + h + CARD_GAP;
        });
      }
      const layout = phoneLanes || useLanes || stackPhone ? { cards: [], badge: null } : getOverlapLayout(cluster.length);
      const clusterTop = timeToTop(cluster[0].startTime);
      // Phone "+N" tile (ZNLY-487): sits just under the last drawn card, never on one; the cluster grows by its height.
      const tileTop = phoneLanes && phoneLanes.hidden.length
        ? Math.max(...phoneLanes.placed.map(({ booking }) => timeToTop(booking.startTime) - timeToTop(cluster[0].startTime) + timeToHeight(booking.startTime, booking.endTime, cardMinPx))) + 2
        : 0;
      const clusterHeight = stackPhone ? Math.max(...Object.values(stackAt).map((x) => x.top + x.h + CARD_GAP)) : Math.max(
        timeToHeight(cluster[0].startTime, clusterEndTime(cluster), cardMinPx),
        layout.badge ? BADGE_MIN_HEIGHT : 0,
        tileTop ? tileTop + 28 : 0
      );
      const cardsToDraw = phoneLanes ? phoneLanes.placed : useLanes ? deskLanes.placed : cluster.slice(0, stackPhone ? cluster.length : MAX_VISIBLE_OVERLAP).map((booking, idx) => ({ booking, idx }));
      const laneW = `calc((100% - ${OVERLAP_PADDING * 2 + 2}px) / ${PHONE_MAX_LANES})`;
      const deskLaneW = `calc((100% - ${OVERLAP_PADDING * 2}px - ${(laneCount - 1) * 2}px) / ${laneCount || 1})`;
      const clusterKey = `${day}|${col.id}|cluster-${cluster[0].id}${cluster[0]._comboIndex != null ? `-c${cluster[0]._comboIndex}` : ''}`;
      return (
        <div
          key={`cluster-${cluster[0].id}${cluster[0]._comboIndex != null ? `-c${cluster[0]._comboIndex}` : ''}`}
          // the cluster holding the open list rises above later columns, clusters, the now line and the hover label, but stays
          // under the sticky column header (z-sidebar) and pinned columns (z-header): z-sticky-filter sits between them (ZNLY-712)
          className={`group absolute inset-x-0 isolate ${openOverflowKey === clusterKey ? 'z-sticky-filter' : ''}`}
          style={{ top: clusterTop, height: clusterHeight }}
        >
          {cardsToDraw.map(({ booking, idx, lane }) => {
            const cardKey = (booking._colTherapistId || booking._colRoomId) ? `${booking.id}__${booking._colTherapistId || booking._colRoomId}${booking._comboIndex != null ? `__c${booking._comboIndex}` : ''}` : booking.id;
            const pos = phoneLanes
              ? (phoneLanes.lanes > 1 ? { left: `calc(${OVERLAP_PADDING}px + ${lane} * (${laneW} + 2px))`, width: laneW } : null)
              : useLanes ? { left: `calc(${OVERLAP_PADDING}px + ${lane} * (${deskLaneW} + 2px))`, width: deskLaneW }
              : layout.cards[idx];
            // A card that shares its lane with a later one stops just above it (never under it), at least LANE_MIN_PX tall.
            const nextInLane = useLanes ? deskLanes.placed.find((x) => x.lane === lane && x.booking.startTime > booking.startTime) : null;
            const laneCap = nextInLane ? Math.max(timeToTop(nextInLane.booking.startTime) - timeToTop(booking.startTime) - CARD_GAP, fitMulti ? cardMinPx - CARD_GAP : LANE_MIN_PX) : Infinity;
            // A ghost card that starts at / after this booking's end counts as the next card too: the short card stops above it, as it will once saved.
            const ghostNext = ghostStarts.find((t) => t >= String(booking.endTime).slice(0, 5));
            const ghostCap = ghostNext ? Math.max(timeToTop(ghostNext) - timeToTop(booking.startTime) - CARD_GAP, LANE_MIN_PX) : Infinity;
            const drawnH = Math.min(timeToHeight(booking.startTime, booking.endTime, cardMinPx) - CARD_GAP, laneCap, ghostCap);
            return (
              <CalendarBookingCard
                isPanelSelected={!!selectedBookingId && (booking.bookingId || booking.id) === selectedBookingId}
                isLinkedActive={!!(booking.isShared || booking.isRoomShared) && !!activeSharedId && booking.bookingId === activeSharedId}
                onSharedActivate={activateShared}
                onSharedDeactivate={deactivateShared}
                onClientActivate={activateClient}
                onClientDeactivate={deactivateClient}
                sameClient={multiServiceBookings ? highlightLevel(clientIndex, activeBooking, booking) : isSameClient(clientIndex, activeCustomerId, booking)}
                key={cardKey}
                booking={(() => {
                  const info = visitDayInfo(dayIndex, booking);
                  const o = outsideOf(col, day, booking);
                  const visit = visitById.get(booking.bookingId);
                  return o || info || visit ? { ...booking, ...(o ? { availabilityNote: o.note } : {}), ...(info ? { _clientDay: info } : {}), ...(visit ? { _visit: visit } : {}) } : booking;
                })()}
                columnMode={columnMode}
                phone={phoneDay}
                stackTime={fitMulti || stackPhone || (!isPhone && !!pos && drawnH < SHORT_BELOW)}
                narrow={!!phoneLanes && phoneLanes.lanes > 1}
                chipWidth={phoneLanes && phoneLanes.lanes > 1 ? (minColWidth - OVERLAP_PADDING * 2 - 2) / PHONE_MAX_LANES : minColWidth - OVERLAP_PADDING * 2}
                hideSensitive={hideSensitive}
                use24h={use24h}
                outsideHours={outsideOf(col, day, booking)?.text || null}
                style={{
                  top: stackPhone ? stackAt[booking.id].top : timeToTop(booking.startTime) - clusterTop,
                  height: stackPhone ? stackAt[booking.id].h : drawnH, // ZNLY-487: back-to-back cards stay visibly apart; the card's tier is chosen from this drawn height
                  ...(pos ? { left: pos.left, width: pos.width, right: 'auto' } : {}),
                }}
                onClick={onBookingClick}
                extendEnabled={canExtend}
                onExtend={onExtendBooking}
                pxPerMin={eHH / 60}
                {...(v.cardInteractions ? {
                  onResize: handleBookingResize,
                  isSelected: selectedCardIds.has(cardKey),
                  onSelect: handleCardSelect,
                } : {})}
              />
            );
          })}
          {phoneLanes && phoneLanes.hidden.length > 0 && (() => {
            return (
              <Button
                variant="secondary"
                size="small"
                data-overflow-tile="true"
                aria-label={`${phoneLanes.hidden.length} more booking${phoneLanes.hidden.length === 1 ? '' : 's'}, open the list`}
                className="absolute z-4 min-w-[30px]"
                style={{ top: tileTop, right: 6 }}
                onClick={(e) => { e.stopPropagation(); if (!activeDragId) setOverflowSheet(phoneLanes.hidden); }}
              >
                +{phoneLanes.hidden.length}
              </Button>
            );
          })()}
          {layout.badge && (() => {
            const hidden = cluster.slice(MAX_VISIBLE_OVERLAP);
            const hiddenTopRaw = hidden.length ? timeToTop(earliestStartTime(hidden)) - clusterTop : 0;
            const hiddenHeight = hidden.length
              ? Math.max(timeToHeight(earliestStartTime(hidden), clusterEndTime(hidden)), BADGE_MIN_HEIGHT)
              : clusterHeight;
            // Clamp upward so the BADGE_MIN_HEIGHT floor can never push the box past the
            // cluster's own bottom edge — shift the top up instead of letting it overflow.
            const hiddenTop = Math.max(0, Math.min(hiddenTopRaw, clusterHeight - hiddenHeight));
            return (
            <OverflowBadge
              key={`badge-${cluster[0].id}${cluster[0]._comboIndex != null ? `-c${cluster[0]._comboIndex}` : ''}`}
              count={layout.badge.count}
              bookings={hidden}
              use24h={use24h}
              hideSensitive={hideSensitive}
              onBookingClick={onBookingClick}
              onAdd={onEmptySlotClick ? () => {
                if (activeDragId) return;
                // Target the hidden segment's own start time, matching where this button
                // now visually sits (see earliestStartTime/hiddenTop above) — not the
                // cluster's overall start. Falls back to cluster[0] only if hidden is
                // somehow empty (shouldn't happen: layout.badge is only ever truthy when
                // cluster.length > MAX_VISIBLE_OVERLAP, so hidden always has ≥1 item).
                const anchorTime = hidden.length ? earliestStartTime(hidden) : cluster[0].startTime;
                const [h, m] = anchorTime.split(':').map(Number);
                openSlot({ day, colId: col.id, colName: col.name, colType: col.type, hour: h, minute: m });
              } : null}
              style={{
                top: hiddenTop,
                height: hiddenHeight,
                left: layout.badge.left,
                width: layout.badge.width,
                right: 'auto',
              }}
              onOpenChange={(open) => setOpenOverflowKey(k => (open ? clusterKey : (k === clusterKey ? null : k)))}
              expandedStyle={{
                ...overflowListBox({ rows: hidden.length, clusterTop, clusterHeight, gridHeight: totalHeight }),
                left: OVERLAP_PADDING,
                width: `calc(100% - ${OVERLAP_PADDING * 2}px)`,
                right: 'auto',
              }}
            />
            );
          })()}
          {!layout.badge && !phoneDay && !!onEmptySlotClick && (
            <Tooltip label="Add booking at this time" className="contents"><Button variant="ghost" size="xs" iconOnly iconName="Plus" aria-label="Add booking at this time"
              className="absolute top-0.5 right-0.5 opacity-0 group-hover:opacity-100 -z-10"
              onClick={(e) => {
                e.stopPropagation();
                if (activeDragId) return;
                const [h, m] = cluster[0].startTime.split(':').map(Number);
                openSlot({ day, colId: col.id, colName: col.name, colType: col.type, hour: h, minute: m, clientX: e.clientX, clientY: e.clientY });
              }}
            /></Tooltip>
          )}
        </div>
      );
    });
  };

  // The inside of a grid column, shared by the Day-view therapist/room columns, the pinned Unassigned column and the
  // 4-Day day columns. `v` is one of COLUMN_BODY (the per-view differences, see the table above the component);
  // the column frame (classes, sticky/pinned style, click handler) stays with each caller.
  const renderColumnBody = (col, day, colBookings, v, nowDot = false) => (
    <>
      {v.gridLines && renderClosedHoursShading()}
      {v.gridLines && renderGridLines()}
      {v.nowLine === 'before-droppable' && renderNowIndicator(day, nowDot)}
      {/* Single droppable zone for the entire column (sibling to booking cards) */}
      <DroppableColumn
        id={`drop-col-${day}-${col.id}`}
        data={{ day, colId: col.id, openHour, totalHeight }}
        height={totalHeight}
        isActive={!!activeDragId}
      />
      {v.nowLine === 'after-droppable' && renderNowIndicator(day, nowDot)}
      {v.shading && renderShadeOverlays(col, day)}
      {v.checkoutOverlay && renderCheckoutOverlay(col, day)}
      {renderManualBlocks(col, day)}
      {renderDraftGhost(col.id, day, col.type)}
      {renderMoveGhost(col.id, day)}
      {renderClusteredCards(col, day, colBookings, v)}
    </>
  );

  const renderColumn = (col, day) => (
    <div
      key={col.id}
      className="flex-1 relative border-r border-[#ececef] last:border-r-0 cursor-pointer"
      style={{ minWidth: minColWidth, height: totalHeight, ...(!isMultiDay ? { scrollSnapAlign: 'start' } : null) }}
      data-cal-column="true"
      data-day={day} data-col-id={col.id} data-col-type={col.type} data-col-name={col.name}
      onClick={(e) => handleColumnClick(e, day, col)}
    >
      {renderColumnBody(col, day, (bookingsByDayAndCol[day] || {})[col.id] || [], COLUMN_BODY.column)}
    </div>
  );


  // Stats for the synthetic "Unassigned"/"No Room" column's header badge + tooltip: only bookings that came from the public online
  // flow (isOnline), not e.g. a staff-created walk-in deliberately left unassigned. Single-day view only (the only place this
  // column's header renders). allSelfService: every counted booking is for a service that needs no therapist, so the copy asks
  // for a room only.
  const unassignedOnlineStats = useMemo(() => {
    const online = ((bookingsByDayAndCol[currentDate] || {}).unassigned || []).filter(b => b.isOnline);
    return { count: online.length, allSelfService: online.length > 0 && online.every(b => b.requiresTherapist === false) };
  }, [bookingsByDayAndCol, currentDate]);

  // ── Phone extras: Unassigned bar + empty / closed day card (ZNLY-299) ──
  // The bar counts the open bookings of the shown day that have no one (or, in the rooms view, no room) assigned.
  const phoneUnassigned = useMemo(() => {
    if (!phoneDay || hideUnassigned) return [];
    const seen = new Set();
    return ((bookingsByDayAndCol[currentDate] || {}).unassigned || [])
      .filter((b) => !['Completed', 'Cancelled', 'No Show'].includes(b.status) && !seen.has(b.bookingId) && seen.add(b.bookingId))
      .sort((a, b) => String(a.startTime).localeCompare(String(b.startTime)));
  }, [phoneDay, hideUnassigned, bookingsByDayAndCol, currentDate]);
  const barCount = columnMode === 'room' || assignCount == null ? phoneUnassigned.length : assignCount;
  const dayHasBookings = useMemo(
    () => Object.values(bookingsByDayAndCol[currentDate] || {}).some((arr) => arr.length > 0),
    [bookingsByDayAndCol, currentDate],
  );
  const closedBlock = useMemo(
    () => (blockOccurrences || []).find((o) => o.date === currentDate && !o.therapistId && !o.roomId
      && String(o.startTime).slice(0, 5) === '00:00' && ['00:00', '24:00'].includes(String(o.endTime).slice(0, 5))) || null,
    [blockOccurrences, currentDate],
  );
  const dayLabel = new Date(`${currentDate}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  const phoneDayNote = !phoneDay ? null : closedBlock
    ? { title: `Closed${closedBlock.description ? ` · ${closedBlock.description}` : ''}`, sub: 'Staff can still book after a warning.' }
    : !dayHasBookings && !loadFailed && !loading ? { title: `No bookings on ${dayLabel}`, sub: 'Tap any free slot, or use + to add a booking.' } : null;
  useEffect(() => { if (phoneDay) updateMoreRight(); }, [phoneDay, updateMoreRight, columns.length, viewportW]);

  // ── Single-day view ───────────────────────────────────────
  const columnsMinWidth = columns.length * minColWidth - (columns.some(c => c.type === 'unassigned') ? minColWidth - unassignedW : 0);
  const unassignedCol = useMemo(() => {
    const base = columns.find(c => c.type === 'unassigned');
    return base ? { ...base, onlineUnassignedCount: unassignedOnlineStats.count, allSelfService: unassignedOnlineStats.allSelfService } : base;
  }, [columns, unassignedOnlineStats]);
  const regularColumns = columns.filter(c => c.type !== 'unassigned');
  const regularMinWidth = regularColumns.length * minColWidth;
  const canSortHeaders = movePickedKey == null && ((columnMode === 'therapist' && !!onTherapistReorder)
    || (columnMode === 'room' && !!onRoomReorder)); // not while a card move is pending
  const regularColumnIds = useMemo(() => regularColumns.map(c => c.id), [regularColumns]);

  const handleHeaderDragStart = useCallback(() => {
    setIsHeaderDragging(true);
    setHeaderTooltip(null);
  }, []);

  const handleHeaderDragEnd = useCallback((event) => {
    setIsHeaderDragging(false);
    lastHeaderDragRef.current = Date.now();
    const { active, over } = event;
    const reorderFn = columnMode === 'room' ? onRoomReorder : onTherapistReorder;
    if (!over || active.id === over.id || !reorderFn) return;
    const oldIndex = regularColumns.findIndex(c => c.id === active.id);
    const newIndex = regularColumns.findIndex(c => c.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;
    const reordered = arrayMove(regularColumns, oldIndex, newIndex);
    reorderFn(reordered.map(c => c.id));
  }, [regularColumns, columnMode, onTherapistReorder, onRoomReorder]);

  // Desktop (mockup 2A): the staff row on the page, then one white board (the grid stays boxed, user 2026-12-10; only the page frame around it is gone).
  const tray = isPhone ? '' : 'mt-3 h-[calc(100%-0.75rem)]!'; // user 2026-12-08: no grey outer tray, only the white board
// The board wraps the staff row and the hour labels too (user 2026-12-08: outside it they read as separate). It is the scroller itself.
  const board = isPhone ? '' : 'bg-white rounded-t-2xl border border-b-0 border-[#e9e9ec] shadow-[0_-1px_2px_rgba(0,0,0,.05)]';
  const renderDayView = () => (
    <div className={`flex flex-col h-full overflow-hidden isolate ${tray}`}>
      {phoneDay && barCount > 0 && onOpenUnassigned && (
        <button
          type="button"
          data-unassigned-bar="true"
          onClick={() => onOpenUnassigned(columnMode === 'room' ? phoneUnassigned[0] : undefined)}
          className="shrink-0 flex items-center gap-2 px-3 py-1.5 min-h-[36px] border-b border-border bg-warning/10 text-left font-body text-[12px] text-warning"
        >
          <span className="min-w-[18px] h-[18px] px-1.5 rounded-full bg-warning text-white text-[11px] font-semibold flex items-center justify-center">{barCount}</span>
          <span className="truncate">Unassigned booking{barCount === 1 ? '' : 's'} {currentDate === todayStr ? 'today' : `on ${dayLabel}`}{columnMode === 'room' ? ` · no ${locationLabel.toLowerCase()}` : ''}</span>
          <span className="ml-auto font-semibold shrink-0">Assign ›</span>
        </button>
      )}
      {/* Fixed header — outside scroll container */}

      {/* Scrollable grid body */}
      <div
        ref={scrollRef}
        data-sticky-left={TIME_COL_WIDTH + (!isMultiDay && pinUnassigned ? unassignedW : 0)}
        className={`flex-1 overflow-x-scroll calendar-grid-scroll ${nested ? 'cal-nested overflow-y-hidden' : 'overflow-y-auto'} ${board}`}
        style={{ ...(snapCols ? { scrollSnapType: cardActive ? 'none' : (phoneDay ? 'x mandatory' : 'x proximity') } : fitCols ? { scrollSnapType: 'x mandatory' } : null), ...(!isMultiDay ? { scrollPaddingLeft: TIME_COL_WIDTH + (pinUnassigned ? unassignedW : 0), scrollPaddingTop: headerH } : null) }}
        onScroll={(e) => {
          const scrolled = e.target.scrollLeft > 0;
          if (scrolled !== gridScrolledRef.current) { gridScrolledRef.current = scrolled; setGridScrolled(scrolled); }
          if (phoneDay) updateMoreRight();
        }}
      >
      <NestWrap {...(nested ? { className: 'cal-nest-wrap', style: { minWidth: TIME_COL_WIDTH + columnsMinWidth } } : null)}>
      <div
        data-cal-header
        className={`sticky top-0 z-sidebar shrink-0 ${isPhone ? 'bg-background border-b border-border' : 'bg-white border-b border-[#ececef]'}`}
        style={{ width: '100%', minWidth: TIME_COL_WIDTH + columnsMinWidth }}
      >
        <div className="flex relative" style={{ width: '100%', minWidth: TIME_COL_WIDTH + columnsMinWidth }}>
          {draftSpacer > 0 && <div aria-hidden="true" data-draft-spacer="true" style={{ position: 'absolute', top: 0, left: `calc(100% + ${draftSpacer}px)`, width: 1, height: 1 }} />}
          <div className={`shrink-0 px-2 ${phoneDay ? 'h-[76px] border-r border-border bg-background' : 'h-[46px] bg-white'} flex items-center sticky left-0 z-header`} style={{ width: TIME_COL_WIDTH }}>
            {isPhone && <Icon name="Clock" size={14} className="text-text-secondary" />}
          </div>
          {unassignedCol && (
            <div
              className={`shrink-0 border-r border-[#ececef] bg-surface ${
                pinUnassigned ? 'sticky z-header' : ''
              }`}
              style={pinUnassigned
                ? { left: TIME_COL_WIDTH, width: unassignedW, boxShadow: gridScrolled ? PINNED_SHADOW : undefined }
                : { minWidth: minColWidth }
              }
            >
              {renderColumnHeader(unassignedCol)}
            </div>
          )}
          {canSortHeaders ? (
            <DndContext sensors={headerSensors} collisionDetection={closestCenter} onDragStart={handleHeaderDragStart} onDragEnd={handleHeaderDragEnd}>
              <SortableContext items={regularColumnIds} strategy={horizontalListSortingStrategy}>
                <div className="flex flex-1" style={{ minWidth: regularMinWidth }}>
                  {regularColumns.map(col => (
                    <SortableColumnHeader key={col.id} id={col.id} minWidth={minColWidth}>
                      {renderColumnHeader(col)}
                    </SortableColumnHeader>
                  ))}
                </div>
              </SortableContext>
            </DndContext>
          ) : (
            <div className="flex flex-1" style={{ minWidth: regularMinWidth }}>
              {regularColumns.map(col => renderColumnHeader(col))}
            </div>
          )}
        </div>
      </div>
        <NestV {...(nested ? { ref: vRef, className: 'cal-vscroll' } : null)}>
        <div
          ref={gridBodyRef}
          className="flex relative"
          style={{ height: totalHeight, width: '100%', minWidth: TIME_COL_WIDTH + columnsMinWidth }}
          data-open-hour={openHour}
          data-hour-height={eHH}
          onPointerDown={handleGridPointerDown}
        >
          {draftSpacer > 0 && <div aria-hidden="true" data-draft-spacer="true" style={{ position: 'absolute', top: 0, left: `calc(100% + ${draftSpacer}px)`, width: 1, height: 1 }} />}
          <SharedBookingLines containerRef={gridBodyRef} activeId={activeSharedId} hiddenId={draggingSharedId} layoutKey={sharedLayoutKey} />
          {renderTimeLabels()}
          {unassignedCol && (
            <div
              className={`shrink-0 relative border-r border-[#ececef] bg-surface overflow-hidden cursor-pointer ${
                pinUnassigned ? `${nested ? 'cal-xpin' : 'sticky'} z-header` : ''
              }`}
              style={pinUnassigned
                ? { ...(nested ? null : { left: TIME_COL_WIDTH }), width: unassignedW, height: totalHeight, boxShadow: gridScrolled ? PINNED_SHADOW : undefined }
                : { minWidth: minColWidth, height: totalHeight }
              }
              data-cal-column="true"
              data-day={currentDate} data-col-id={unassignedCol.id} data-col-type={unassignedCol.type} data-col-name={unassignedCol.name}
              onClick={(e) => handleColumnClick(e, currentDate, unassignedCol)}
            >
              {renderColumnBody(unassignedCol, currentDate, (bookingsByDayAndCol[currentDate] || {})[unassignedCol.id] || [], COLUMN_BODY.unassigned, true)}
            </div>
          )}
          <div className="flex flex-1 relative overflow-hidden" style={{ minWidth: regularMinWidth }}>
            {renderClosedHoursShading()}
            {renderGridLines()}
            {renderNowIndicator(currentDate, !unassignedCol)}
            {regularColumns.map(col => renderColumn(col, currentDate))}
          </div>
          {phoneDay && moreRight && (
            <div aria-hidden="true" data-more-right="true" className={`${nested ? 'cal-xpin-r' : 'sticky right-0'} shrink-0 pointer-events-none z-5`}
              style={{ width: 14, marginLeft: -14, height: totalHeight, background: 'linear-gradient(90deg, rgba(255,255,255,0), rgba(0,0,0,0.07))' }} />
          )}
        </div>
        {phoneDayNote && (
          <div className={`${PIN_L} pointer-events-none flex justify-center items-start px-3 z-5`} style={{ width: bodyW || viewportW, top: 96, marginTop: -totalHeight + 96, height: 0 }}>
            <div data-day-note="true" className="pointer-events-none max-w-[300px] text-center rounded-spa-lg border border-border bg-surface shadow-spa-resting px-4 py-3 font-body" style={{ marginLeft: TIME_COL_WIDTH }}>
              <div className="text-[13px] font-semibold text-text-primary">{phoneDayNote.title}</div>
              <div className="text-[12px] text-text-secondary mt-0.5">{phoneDayNote.sub}</div>
            </div>
          </div>
        )}
        </NestV>
        </NestWrap>
      </div>
      <BottomSheet isOpen={!!overflowSheet} title={`${overflowSheet ? overflowSheet.length : 0} more booking${overflowSheet && overflowSheet.length === 1 ? '' : 's'}`} onClose={() => setOverflowSheet(null)}>
        <div className="divide-y divide-border">
          {(overflowSheet || []).map((b) => (
            <button key={`${b.id}-${b._comboIndex ?? ''}`} type="button" className="w-full text-left py-3 px-4 min-h-[56px]"
              onClick={() => { setOverflowSheet(null); onBookingClick?.(b); }}>
              <div className="font-data text-[12px] text-text-secondary">{formatClockRange(b.startTime, b.endTime, use24h)}</div>
              <div className="font-body text-[14px] font-semibold text-text-primary truncate">{hideSensitive ? '•••••' : coupleName(b.customerName || 'Guest', b.companionName)}</div>
              <div className="font-body text-[12px] text-text-secondary truncate">{b.serviceName}</div>
            </button>
          ))}
        </div>
      </BottomSheet>
    </div>
  );

  // ── Multi-day (4-day) view ────────────────────────────────
  const daysMinWidth = days.reduce((sum, d) => sum + dayWidth(d), 0);

  const renderMultiDayView = () => (
    <div className={`flex flex-col h-full overflow-hidden isolate ${tray}`}>
      {/* Fixed header — outside scroll container */}

      {/* Scrollable grid body */}
      <div
        ref={scrollRef}
        data-sticky-left={TIME_COL_WIDTH + (!isMultiDay && pinUnassigned ? unassignedW : 0)}
        className={`flex-1 overflow-x-scroll calendar-grid-scroll ${nested ? 'cal-nested overflow-y-hidden' : 'overflow-y-auto'} ${board}`}
        style={isPhone ? { scrollSnapType: 'x mandatory', scrollPaddingLeft: TIME_COL_WIDTH } : undefined} // phone: a day always lands whole next to the hours, never half under them
        onScroll={(e) => {
          const scrolled = e.target.scrollLeft > 0;
          if (scrolled !== gridScrolledRef.current) { gridScrolledRef.current = scrolled; setGridScrolled(scrolled); }
        }}
      >
      <NestWrap {...(nested ? { className: 'cal-nest-wrap', style: { minWidth: TIME_COL_WIDTH + daysMinWidth } } : null)}>
      <div
        data-cal-header
        className={`sticky top-0 z-sidebar shrink-0 ${isPhone ? 'bg-background border-b border-border' : 'bg-white border-b border-[#ececef]'}`}
        style={{ width: '100%', minWidth: TIME_COL_WIDTH + daysMinWidth }}
      >
        <div className="flex relative" style={{ width: '100%', minWidth: TIME_COL_WIDTH + daysMinWidth }}>
          {draftSpacer > 0 && <div aria-hidden="true" data-draft-spacer="true" style={{ position: 'absolute', top: 0, left: `calc(100% + ${draftSpacer}px)`, width: 1, height: 1 }} />}
          <div className={`shrink-0 sticky left-0 ${isPhone ? 'border-r border-border bg-background' : 'bg-white'}`} style={{ width: TIME_COL_WIDTH }} />
          <div className="flex flex-1" style={{ minWidth: daysMinWidth }}>
            {days.map(day => {
              const isCurrentDay = day === todayStr;
              return (
                <div
                  key={day}
                  className={`flex-1 text-center ${isPhone ? `py-1.5 border-r border-border last:border-r-0 ${isCurrentDay ? 'bg-primary/5' : ''}` : 'h-[46px] flex items-center justify-center gap-1 text-[13px] text-[#8a8a90]'}`}
                  style={{ minWidth: dayWidth(day), ...(isPhone ? { scrollSnapAlign: 'start' } : null) }}
                >
                  {isPhone ? (
                    <span className={`font-heading text-xs font-semibold ${isCurrentDay ? 'text-primary' : 'text-text-secondary'}`}>
                      {formatShortDate(day)}
                    </span>
                  ) : (
                    /* Mockup 2E/2J: "Tue 8 · 7", today's date in a green circle, then that day's booking count. */
                    <>
                      <span>{new Date(day + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short' })}</span>
                      <span className={isCurrentDay ? 'min-w-[22px] h-[22px] px-1 rounded-full bg-[#309d4b] text-white font-semibold flex items-center justify-center' : 'font-semibold text-text-primary'}>{Number(day.slice(8))}</span>
                      <span>· {Object.values(bookingsByDayAndCol[day] || {}).reduce((n, arr) => n + arr.length, 0)}</span>
                    </>
                  )}
                  {(() => {
                    // One person on show: mark the days their transfer touches (the full sentence is in the tooltip).
                    const only = therapists.length === 1 ? therapists[0] : null;
                    const desc = only ? describeTransferOnDay(columns.find((c) => c.id === only.id) || only, day, { use24h, labels: { branch: (locationLabel || 'branch').toLowerCase() } }) : null;
                    return desc ? (
                      <Tooltip label={desc.sentence} className="contents"><Button variant="ghost" size="xs" iconOnly iconName="ArrowRightLeft" iconSize={11} data-transfer-day-icon={desc.state} aria-label={desc.sentence}
                        onClick={(e) => { e.stopPropagation(); onEditTransfer?.(only); }}
                        className="ml-1 align-middle" /></Tooltip>
                    ) : null;
                  })()}
                </div>
              );
            })}
          </div>
        </div>
      </div>
        <NestV {...(nested ? { ref: vRef, className: 'cal-vscroll' } : null)}>
        <div
          ref={gridBodyRef}
          className="flex relative"
          style={{ height: totalHeight, width: '100%', minWidth: TIME_COL_WIDTH + daysMinWidth }}
          data-open-hour={openHour}
          data-hour-height={eHH}
          onPointerDown={handleGridPointerDown}
        >
          {draftSpacer > 0 && <div aria-hidden="true" data-draft-spacer="true" style={{ position: 'absolute', top: 0, left: `calc(100% + ${draftSpacer}px)`, width: 1, height: 1 }} />}
          {renderTimeLabels()}
          <div className="flex flex-1 relative" style={{ minWidth: daysMinWidth }}>
            {renderClosedHoursShading()}
            {renderGridLines()}
            {days.map((day, di) => {
              const isCurrentDay = day === todayStr;
              const dayBookings = [];
              const dayMap = bookingsByDayAndCol[day] || {};
              Object.values(dayMap).forEach(arr => dayBookings.push(...arr));
              const dayCol = { id: 'all', type: 'day', name: formatShortDate(day) };

              return (
                <div
                  key={day}
                  className={`flex-1 relative cursor-pointer ${di < days.length - 1 ? `border-r ${isPhone ? 'border-border' : 'border-[#ececef]'}` : ''} ${isCurrentDay && isPhone ? 'bg-primary/2' : ''}`}
                  style={{ minWidth: dayWidth(day), ...(isPhone ? { scrollSnapAlign: 'start' } : null) }}
                  data-cal-column="true"
                  data-day={day} data-col-id={dayCol.id} data-col-type={dayCol.type} data-col-name={dayCol.name}
                  onClick={(e) => handleColumnClick(e, day, dayCol)}
                >
                  {renderColumnBody(dayCol, day, dayBookings, COLUMN_BODY.multiDay, di === 0)}
                </div>
              );
            })}
          </div>
        </div>
        </NestV>
        </NestWrap>
      </div>
    </div>
  );

  return (
    <>
      {isMultiDay ? renderMultiDayView() : renderDayView()}
      <BookingHoverLayer cardProps={hoverCard} />
      {headerTooltip && <HeaderTooltip tip={headerTooltip} />}
      {staffDayActions && (
        <StaffDayMenu
          menu={staffMenu}
          phone={isPhone}
          dayText={staffDayText(currentDate)}
          onClose={() => setStaffMenu(null)}
          onChangeHours={staffDayActions.changeHours}
          onUsualHours={staffDayActions.usualHours}
          onProfile={staffDayActions.profile}
        />
      )}
    </>
  );
};

export default CalendarGrid;
