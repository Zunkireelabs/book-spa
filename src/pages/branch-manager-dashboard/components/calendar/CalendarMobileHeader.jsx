import { CardIconList, CardIconsSummaryRow } from './CardIconLegend';
import React, { useRef, useState } from 'react';
import { SearchField } from 'components/base/search-field/search-field';
import AppIcon from '../../../../components/AppIcon';
import {
  RiPlayListAddLine, RiEqualizerLine, RiAddLine, RiCalendarLine, RiCalendarCheckLine, RiCalendarEventLine, RiLayoutGridLine,
  RiForbidLine, RiFilter3Line, RiInformationLine, RiLockLine, RiPrinterLine, RiSettings3Line, RiUserLine, RiUserUnfollowLine,
  RiTeamLine, RiCheckLine, RiArrowDownSLine, RiZoomInLine, RiZoomOutLine,
} from '@remixicon/react';

// Same icon family as the sidebar and the desktop toolbar (Remix line). Names not listed fall back to the app icon set.
const REMIX = {
  Calendar: RiCalendarLine, CalendarRange: RiCalendarEventLine, CalendarDays: RiCalendarCheckLine, LayoutGrid: RiLayoutGridLine,
  Ban: RiForbidLine, Filter: RiFilter3Line, Info: RiInformationLine, ListOrdered: RiPlayListAddLine, Lock: RiLockLine,
  Printer: RiPrinterLine, Settings: RiSettings3Line, User: RiUserLine, UserX: RiUserUnfollowLine, Users: RiTeamLine,
  Check: RiCheckLine, ChevronDown: RiArrowDownSLine, ZoomIn: RiZoomInLine, ZoomOut: RiZoomOutLine,
};
function Icon({ name, size = 16, ...props }) {
  const R = REMIX[name];
  return R ? <R size={size <= 14 ? 16 : 20} {...props} /> : <AppIcon name={name} size={size} {...props} />;
}
import BottomSheet, { SheetSection, SheetRow } from '../../../../components/ui/BottomSheet';
import CalendarDatePicker from './CalendarDatePicker';
import { horizontalSwipe } from '../../../../utils/gestures';
import { staffInitials, toggleStaff, isLastTicked, isTeamFilterActive } from './calendarFilter';
import Tooltip from 'components/ui/Tooltip';
import { avatarColor } from './phoneCalendarLayout';
import Button from 'components/ui/Button';
import { Switch as BoardSwitch } from 'components/base/switch/switch';
import { Checkbox } from 'components/base/checkbox/checkbox';
import { SegmentedControl, SegmentedControlItem } from 'components/base/segmented-control/segmented-control';

// Phone (< md) calendar header: ONE 52px row (date title, Today, Waitlist, Views, +) and the bottom sheets that hold every
// other control the desktop toolbar shows. Rendered by CalendarToolbar inside `md:hidden`; same props, same handlers.

const VIEW_TILES = [
  { key: 'day', label: 'Day', icon: 'Calendar' },
  { key: '4day', label: '4 day', icon: 'CalendarRange' },
  { key: 'week', label: 'Week', icon: 'CalendarDays' },
  { key: 'month', label: 'Month', icon: 'LayoutGrid' },
];

export function formatPhoneTitle(dateStr, viewMode) {
  const d = new Date(dateStr + 'T00:00:00');
  if (viewMode === 'month') return d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  if (viewMode === '4day' || viewMode === 'week') {
    const end = new Date(d);
    end.setDate(end.getDate() + (viewMode === 'week' ? 6 : 3));
    return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} – ${end.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`;
  }
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '');
}

// Never ellipsizes: day view is a two-line stack (weekday small above, "19 Nov" below); ranges wrap to two lines.
const PhoneTitle = ({ dateStr, viewMode }) => {
  const d = new Date(dateStr + 'T00:00:00');
  if (viewMode === 'day') {
    return (
      <span className="flex flex-col leading-tight whitespace-nowrap">
        <span className="text-caption-1-regular text-text-tertiary">{d.toLocaleDateString('en-GB', { weekday: 'long' })}</span>
        <span>{d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
      </span>
    );
  }
  return <span className="leading-tight text-[15px] whitespace-normal">{formatPhoneTitle(dateStr, viewMode)}</span>;
};

const Switch = ({ checked, onChange, label }) => (
  <BoardSwitch aria-label={label} isSelected={!!checked} onChange={() => onChange()} />
);

const Segmented = ({ options, value, onChange, full }) => (
  <SegmentedControl className={full ? 'flex w-full' : ''} selectedKeys={[value]} onSelectionChange={(k) => { const v = [...k][0]; if (v != null) onChange(v); }}>
    {options.map((o) => <SegmentedControlItem key={o.key} id={o.key} className={`min-h-[36px] ${full ? 'flex-1' : ''}`}>{o.label}</SegmentedControlItem>)}
  </SegmentedControl>
);

const CalendarMobileHeader = ({
  staffLabel, locationLabel, enableRooms, columnMode, onGroupByChange, awayList,
  currentDate, setCurrentDate, viewMode, setViewMode, goToday, goPrev, goNext, setTipOpen,
  showServiceOnly, setShowServiceOnly, selectedPositions, setSelectedPositions, calendarPositionOptions,
  ownOnly = false, staffOptions = [], teamUniverse = [], hiddenStaffIds = [], setHiddenStaffIds = () => {}, staffLabelPlural = 'Team', filterLabel = 'All',
  onNewBooking, onOpenWaitlist, waitlistCount = 0, branchId,
  userRole, onPrint, onEditRoster, onBlockWholeCalendar, onCalendarSettings, onClosedDates,
  zoomScale, onZoomChange, minZoom, maxZoom, use24h, setUse24h, hideSensitive, setHideSensitive,
}) => {
  const [sheet, setSheet] = useState(null); // 'views' | 'date' | null
  const [sub, setSub] = useState(null); // 'filters' | 'away' | 'tips' | 'icons' | null (nested over 'views')
  const ZOOM_STEP = 0.2;
  const [teamQuery, setTeamQuery] = useState('');
  const shownStaff = staffOptions.filter((p) => p.name.toLowerCase().includes(teamQuery.trim().toLowerCase()));

  // Swipe on the date row changes the day (step follows the view).
  const swipe = useRef(null);
  const onDown = (e) => { swipe.current = { x: e.clientX, y: e.clientY }; };
  const onUp = (e) => {
    const s = swipe.current; swipe.current = null;
    if (!s) return;
    const dir = horizontalSwipe(e.clientX - s.x, e.clientY - s.y);
    if (dir === 'left') goNext(); else if (dir === 'right') goPrev();
  };

  const closeAll = () => { setSub(null); setSheet(null); };
  const tool = (fn) => () => { closeAll(); fn?.(); };

  return (
    <div className="md:hidden flex items-center gap-1.5 h-[60px] px-3 bg-surface shrink-0">
      <button
        type="button"
        onClick={() => setSheet('date')}
        onPointerDown={onDown}
        onPointerUp={onUp}
        onPointerCancel={() => { swipe.current = null; }}
        style={{ touchAction: 'none' }} /* header never scrolls; 'none' keeps every pointermove (pan-y got a pointercancel in headless touch) */
        aria-haspopup="dialog"
        aria-label={`${formatPhoneTitle(currentDate, viewMode)}, choose date`}
        className="flex-1 min-w-0 h-11 flex items-center gap-1 px-1 text-left text-headline-medium text-text-primary"
      >
        <PhoneTitle dateStr={currentDate} viewMode={viewMode} />
        <Icon name="ChevronDown" size={14} className="text-text-secondary shrink-0" />
      </button>
      <Button variant="secondary" onClick={goToday} className="h-11!">Today</Button>
      {onOpenWaitlist && (
        <span className="relative shrink-0">
          <Button variant="secondary" iconOnly icon={<RiPlayListAddLine size={20} />} onClick={onOpenWaitlist} aria-label={`Waitlist${waitlistCount ? `, ${waitlistCount}` : ''}`} className="size-11!" />
          {waitlistCount > 0 && <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-accent-500 text-white text-caption-1-medium flex items-center justify-center pointer-events-none">{waitlistCount}</span>}
        </span>
      )}
      {setUse24h && (
        <Button variant="secondary" iconOnly icon={<RiEqualizerLine size={20} />} onClick={() => setSheet('views')} aria-label="Calendar views and options" aria-haspopup="dialog" className="size-11!" />
      )}
      {onNewBooking && (
        <Button variant="primary" onClick={onNewBooking} aria-label="New booking">
          <RiAddLine size={20} />
        </Button>
      )}

      {/* Date picker */}
      <BottomSheet isOpen={sheet === 'date'} title="Go to date" handleOnly onClose={() => setSheet(null)}>
        {sheet === 'date' && <CalendarDatePicker phone selectedDate={currentDate} branchId={branchId} onGo={(d) => { setCurrentDate(d); setSheet(null); }} onCancel={() => setSheet(null)} />}
      </BottomSheet>

      {/* Calendar views */}
      <BottomSheet isOpen={sheet === 'views'} title="Calendar views" onClose={closeAll}>
        <SheetSection title="View">
          <SegmentedControl className="flex w-full" selectedKeys={[viewMode]} onSelectionChange={(k) => { const v = [...k][0]; if (v != null) setViewMode(v); }}>
            {VIEW_TILES.map((v) => (
              <SegmentedControlItem key={v.key} id={v.key} className="flex-1 min-h-[60px] flex-col gap-1">
                <Icon name={v.icon} size={16} />{v.label}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
        </SheetSection>
        <SheetSection title="Group by">
          {enableRooms ? (
            <Segmented full value={columnMode} onChange={onGroupByChange} options={[{ key: 'therapist', label: staffLabel }, { key: 'room', label: locationLabel }]} />
          ) : <SheetRow icon={REMIX.User} label={staffLabel} />}
        </SheetSection>
        <SheetSection title="Show">
          {columnMode === 'therapist' && !ownOnly && (
            <SheetRow icon={REMIX.Filter} label="Filters" value={filterLabel} onClick={() => setSub('filters')} />
          )}
          {onOpenWaitlist && <SheetRow icon={REMIX.ListOrdered} label="Waitlist" value={waitlistCount || null} onClick={() => { closeAll(); onOpenWaitlist(); }} />}
          {awayList.length > 0 && columnMode === 'therapist' && <SheetRow icon={REMIX.UserX} label="Away today" value={awayList.length} onClick={() => setSub('away')} />}
        </SheetSection>
        <SheetSection title="Display">
          {viewMode !== 'month' && (
            <SheetRow label="Zoom" trailing={(
              <div className="flex items-center border border-border-button-default rounded-2lg bg-background-primary-default overflow-hidden">
                <Button variant="ghost" size="md" iconOnly iconName="ZoomOut" onClick={() => onZoomChange(zoomScale - ZOOM_STEP)} disabled={zoomScale <= minZoom} aria-label="Zoom out" />
                <span className="px-2 min-w-[48px] text-center text-body-2-medium font-data text-text-secondary border-x border-border-button-default">{Math.round(zoomScale * 100)}%</span>
                <Button variant="ghost" size="md" iconOnly iconName="ZoomIn" onClick={() => onZoomChange(zoomScale + ZOOM_STEP)} disabled={zoomScale >= maxZoom} aria-label="Zoom in" />
              </div>
            )} />
          )}
          <SheetRow label="Time format" trailing={<Segmented value={use24h ? '24h' : '12h'} onChange={(v) => setUse24h(v === '24h')} options={[{ key: '12h', label: '12h' }, { key: '24h', label: '24h' }]} />} />
          <SheetRow label="Hide client names and prices" trailing={<Switch checked={hideSensitive} onChange={() => setHideSensitive((v) => !v)} label="Hide client names and prices" />} />
        </SheetSection>
        {viewMode !== 'month' && (
          <SheetSection>
            <CardIconsSummaryRow variant="phone" onClick={() => setSub('icons')} />
          </SheetSection>
        )}
        <SheetSection title="Tools">
          <SheetRow icon={REMIX.Printer} label="Print this calendar view" onClick={tool(onPrint)} />
          {['manager', 'admin'].includes(userRole) && onEditRoster && <SheetRow icon={REMIX.Users} label={`Edit ${(staffLabel || 'staff').toLowerCase()} roster`} onClick={tool(onEditRoster)} />}
          {!!onBlockWholeCalendar && <SheetRow icon={REMIX.Ban} label="Block time (whole calendar)" onClick={tool(onBlockWholeCalendar)} />}
          {userRole === 'admin' && <SheetRow icon={REMIX.Settings} label="Calendar settings" onClick={tool(onCalendarSettings)} />}
          {userRole === 'admin' && <SheetRow icon={REMIX.Lock} label="Closed dates" onClick={tool(onClosedDates)} />}
        </SheetSection>
        <SheetSection>
          <SheetRow icon={REMIX.Info} label="Tips and legend" onClick={() => setSub('tips')} />
        </SheetSection>
      </BottomSheet>

      {/* Nested: Filters */}
      <BottomSheet isOpen={sheet === 'views' && sub === 'filters'} title="Filters" onBack={() => setSub(null)} onClose={() => setSub(null)}
        footer={<Button variant="primary" fullWidth onClick={() => setSub(null)}>Done</Button>}>
        <SheetSection>
          <SheetRow label="Service staff only" trailing={<Switch checked={showServiceOnly} onChange={() => setShowServiceOnly(!showServiceOnly)} label="Service staff only" />} />
        </SheetSection>
        {staffOptions.length > 0 && (
          <SheetSection title={staffLabelPlural}>
            {staffOptions.length > 8 && (
              <div className="mb-1">
                <SearchField value={teamQuery} onChange={setTeamQuery} placeholder={`Search ${staffLabelPlural.toLowerCase()}`} aria-label="Search team" />
              </div>
            )}
            {shownStaff.map((p) => {
              const on = !hiddenStaffIds.includes(p.id);
              const locked = isLastTicked(hiddenStaffIds, p.id, teamUniverse);
              return (
                <Tooltip key={p.id} label={locked ? 'At least one stays on' : undefined} className="contents"><Checkbox isSelected={on} isDisabled={locked}
                  onChange={() => setHiddenStaffIds((prev) => toggleStaff(prev, p.id, teamUniverse))}
                  className="w-full min-h-touch py-1.5">
                  <span className="flex items-center gap-3 min-w-0">
                    <span className="w-7 h-7 rounded-full text-white flex items-center justify-center text-[10px] font-semibold shrink-0" style={{ background: avatarColor(p.id) }}>{staffInitials(p.name)}</span>
                    <span className="text-body-regular text-text-primary truncate">{p.name}</span>
                  </span>
                </Checkbox></Tooltip>
              );
            })}
          </SheetSection>
        )}
        {calendarPositionOptions.length > 0 && (
          <SheetSection title="Position">
            {calendarPositionOptions.map((pos) => {
              const on = selectedPositions.includes(pos);
              return (
                <Checkbox key={pos} isSelected={on}
                  onChange={() => setSelectedPositions((prev) => (on ? prev.filter((p) => p !== pos) : [...prev, pos]))}
                  className="w-full min-h-touch py-1.5">
                  <span className="text-body-regular text-text-primary">{pos}</span>
                </Checkbox>
              );
            })}
          </SheetSection>
        )}
        {(selectedPositions.length > 0 || isTeamFilterActive({ hiddenStaffIds, universe: teamUniverse })) && (
          <SheetSection>
            <SheetRow label="Select all" onClick={() => { setSelectedPositions([]); setHiddenStaffIds([]); }} trailing={<span />} className="text-primary" />
          </SheetSection>
        )}
      </BottomSheet>

      {/* Nested: Away today */}
      <BottomSheet isOpen={sheet === 'views' && sub === 'icons'} title="Card icons" onBack={() => setSub(null)} onClose={() => setSub(null)}>
        <SheetSection><CardIconList variant="phone" /></SheetSection>
      </BottomSheet>

      <BottomSheet isOpen={sheet === 'views' && sub === 'away'} title="Away today" onBack={() => setSub(null)} onClose={() => setSub(null)}>
        <SheetSection>
          {awayList.map((a) => (
            <div key={a.id} className="min-h-touch flex items-center gap-3 py-1.5">
              <span className={`w-2 h-2 rounded-full shrink-0 ${a.status === 'Absent' ? 'bg-error' : 'bg-warning'}`} />
              <span className="flex-1 text-body-regular text-text-primary truncate">{a.name}</span>
              <span className="text-body-2-medium text-text-tertiary">{a.status === 'Absent' ? 'Absent' : 'On leave'}</span>
            </div>
          ))}
        </SheetSection>
      </BottomSheet>

      {/* Nested: Tips and legend */}
      <BottomSheet isOpen={sheet === 'views' && sub === 'tips'} title="Tips and legend" onBack={() => setSub(null)} onClose={() => setSub(null)}>
        <SheetSection title="Gestures">
          <ul className="text-body-regular text-text-secondary space-y-2">
            <li>Swipe left or right on the date at the top to change day (or 4 days, week, month).</li>
            <li>Pinch the grid to zoom the time scale.</li>
            <li>Scroll sideways to see more {(staffLabel || 'staff').toLowerCase()}; the Unassigned strip stays pinned on the left.</li>
            <li>Drag a booking to reschedule it (Pending, or before its start time; not paid, in progress or closed). Drag on an empty column to start a new booking.</li>
          </ul>
        </SheetSection>
      </BottomSheet>
    </div>
  );
};

export default CalendarMobileHeader;
