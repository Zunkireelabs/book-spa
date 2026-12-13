import { CardIconList, CardIconsSummaryRow } from './CardIconLegend';
import React, { useState, useRef, useEffect, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import Button from 'components/ui/Button';
import AppIcon from '../../../../components/AppIcon';
import {
  RiPlayListAddLine, RiArrowDownSLine, RiMore2Fill, RiFilter3Line, RiCheckLine, RiArrowLeftSLine, RiArrowRightSLine,
  RiPrinterLine, RiTeamLine, RiForbidLine, RiSettings3Line, RiLockLine, RiZoomInLine, RiZoomOutLine, RiInformationLine,
  RiUserUnfollowLine, RiAddLine,
} from '@remixicon/react';
import { DropdownItem } from 'components/base/dropdown/dropdown';
import { Switch } from 'components/base/switch/switch';
import { SegmentedControl, SegmentedControlItem } from 'components/base/segmented-control/segmented-control';

// Same icon family as the sidebar (Remix line, 20px; small ones 16px). Names not listed fall back to the app icon set.
const REMIX = {
  ListPlus: RiPlayListAddLine, ChevronDown: RiArrowDownSLine, MoreVertical: RiMore2Fill, Filter: RiFilter3Line, Check: RiCheckLine,
  ChevronLeft: RiArrowLeftSLine, ChevronRight: RiArrowRightSLine, Printer: RiPrinterLine, Users: RiTeamLine, Ban: RiForbidLine,
  Settings: RiSettings3Line, Lock: RiLockLine, ZoomIn: RiZoomInLine, ZoomOut: RiZoomOutLine, Info: RiInformationLine,
  UserX: RiUserUnfollowLine, Plus: RiAddLine,
};
function Icon({ name, size = 16, ...props }) {
  const R = REMIX[name];
  return R ? <R size={size <= 14 ? 16 : 20} {...props} /> : <AppIcon name={name} size={size} {...props} />;
}
import { SearchField } from 'components/base/search-field/search-field';
import CalendarDatePicker from './CalendarDatePicker';
import CalendarMobileHeader from './CalendarMobileHeader';
import { teamFilterLabel, isTeamFilterActive, teamAllLabel, staffInitials, toggleStaff, isLastTicked } from './calendarFilter';
import Tooltip from 'components/ui/Tooltip';
import { useAIAssistant } from 'contexts/AIAssistantContext';
import { avatarColor } from './phoneCalendarLayout';

function formatDateTitle(dateStr, viewMode) {
  const d = new Date(dateStr + 'T00:00:00');
  if (viewMode === 'month') return d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  if (viewMode === '4day' || viewMode === 'week') {
    const end = new Date(d);
    end.setDate(end.getDate() + (viewMode === 'week' ? 6 : 3));
    const startStr = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    const endStr = end.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    return `${startStr} – ${endStr}`;
  }
  return d.toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).replace(',', '');
}

const STEP_NOUN = { day: 'day', '4day': '4 days', week: 'week', month: 'month' };

const VIEW_MODE_OPTIONS = [
  { key: 'day', label: 'Day', hint: 'D' },
  { key: '4day', label: '4 Day', hint: 'F' },
  { key: 'week', label: 'Week' },
  { key: 'month', label: 'Month' },
];



// Desktop (>= md) toolbar. LEFT: Today, prev/next, date title (picker + jump chips), team filter (shows its current value).
// RIGHT: view dropdown, a ⋮ menu (Group by, Tools, Display, Away today, Tips), New booking. The phone header is CalendarMobileHeader.
// Popover state is local; the shortcuts tip state lives in the caller because the "?" shortcut toggles it (anchored under the ⋮ button).
const CalendarToolbar = ({
  staffLabel, staffLabelPlural, locationLabel, enableRooms,
  columnMode, setColumnMode, awayList,
  currentDate, setCurrentDate, viewMode, setViewMode, goToday, goPrev, goNext,
  tipOpen, setTipOpen,
  showServiceOnly, setShowServiceOnly, selectedPositions, setSelectedPositions, calendarPositionOptions,
  onNewBooking, onOpenWaitlist, waitlistOpen = false, waitlistCount = 0, branchId,
  userRole, onPrint, onEditRoster, onBlockWholeCalendar, onCalendarSettings, onClosedDates,
  zoomScale, onZoomChange, minZoom, maxZoom, use24h, setUse24h, hideSensitive, setHideSensitive,
  ownOnly = false, onGroupByChange, staffOptions = [], teamUniverse = [], hiddenStaffIds = [], setHiddenStaffIds = () => {},
}) => {
  const ZOOM_STEP = 0.2;
  const { isOpen: chatOpen } = useAIAssistant(); // the docked chat takes 400px, so New booking shortens to "New"
  const [open, setOpen] = useState(null); // 'date' | 'filter' | 'view' | 'menu' | null
  const [awayExpanded, setAwayExpanded] = useState(false);
  // The toolbar sits in the page header row (BoardUI: title + actions + bell on one line); inline if the header has no slot.
  const [slot, setSlot] = useState(null);
  useLayoutEffect(() => { setSlot(document.getElementById('app-header-slot')); }, []);
  const [iconsView, setIconsView] = useState(false); // ⋮ menu sub-view: 'Card icons'
  const refs = { date: useRef(null), filter: useRef(null), view: useRef(null), menu: useRef(null) };
  const toggle = (k) => setOpen((p) => (p === k ? null : k));
  const close = () => setOpen(null);
  useEffect(() => { if (open !== 'menu') setIconsView(false); }, [open]);


  // Close popovers on outside click / Esc (the tip popover is controlled by the caller).
  useEffect(() => {
    if (!open && !tipOpen) return undefined;
    const onDown = (e) => {
      const inside = (r) => r.current && r.current.contains(e.target);
      if (open && !inside(refs[open])) close();
      if (tipOpen && !inside(refs.menu)) setTipOpen(false);
    };
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault(); // claimed: the panel / rebook handlers must not also act on this Esc
      close();
      setTipOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open, tipOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  const teamAll = teamAllLabel(staffLabel, staffLabelPlural);
  const filterLabel = teamFilterLabel({ hiddenStaffIds, selectedPositions, universe: teamUniverse, allLabel: teamAll, plural: (staffLabelPlural || 'staff').toLowerCase() }) + (showServiceOnly ? '' : ' · incl. non-service');
  const filterActive = isTeamFilterActive({ hiddenStaffIds, selectedPositions, universe: teamUniverse });
  const [teamQuery, setTeamQuery] = useState('');
  const shownStaff = staffOptions.filter((p) => p.name.toLowerCase().includes(teamQuery.trim().toLowerCase()));
  const clearFilter = () => { setSelectedPositions([]); setHiddenStaffIds([]); };

  // BoardUI look (mockup 2A/2F/2G/2H): raised white buttons, 12px radius; menus with 34px rows and small uppercase headings.
  const on = (k) => (open === k ? 'bg-background-primary-hover!' : '');
  const menu = 'bg-background-primary-default rounded-[14px] border border-border-button-default p-1 text-body-medium text-text-primary shadow-dropdown z-dropdown';
  const item = 'w-full min-h-[34px] flex items-center gap-2 text-left px-2 py-1.5 rounded-2lg text-body-medium text-text-primary hover:bg-dropdown-item-hover-background spa-transition-fast';
  const heading = 'px-2.5 pt-2 pb-1 text-caption-1-semibold uppercase tracking-[.06em] text-text-tertiary';
  const hr = <div className="h-px bg-separator-border my-1.5 mx-1" />;
  const box = 'w-4 h-4 rounded-sm border-border-checkbox-default text-accent-500 focus:ring-border-focus-ring';
  const kbd = 'ml-auto px-1.5 py-px rounded-sm bg-kbd-background text-caption-1-semibold text-kbd-foreground';
  const menuItem = (icon, label, onClick, value) => (
    <DropdownItem onSelect={() => { close(); onClick?.(); }}>
      <Icon name={icon} size={16} className="text-foreground-icon-secondary" />
      <span>{label}</span>
      {value != null && <span className="ml-auto text-caption-1-medium text-text-tertiary">{value}</span>}
    </DropdownItem>
  );
  const seg = (options, value, onChange) => (
    <SegmentedControl selectedKeys={[value]} onSelectionChange={(k) => { const v = [...k][0]; if (v != null) onChange(v); }}>
      {options.map((o) => <SegmentedControlItem key={o.key} id={o.key}>{o.label}</SegmentedControlItem>)}
    </SegmentedControl>
  );
  const roleManagerUp = ['manager', 'admin'].includes(userRole);

  const bar = (
    <div className={`max-md:hidden flex flex-wrap items-center gap-x-2 gap-y-1.5 ${slot ? 'w-full' : 'px-4 min-h-[60px] bg-surface shrink-0'}`}>
      {/* Left: groups wrap onto a second row when the calendar is narrow (Assistant open) instead of being cropped */}
      <div className="flex items-center gap-2 shrink-0">
        <Tooltip label="Today (T)" className="contents"><Button variant="secondary" onClick={goToday} aria-keyshortcuts="t">Today</Button></Tooltip>
        <Tooltip label={`Previous ${STEP_NOUN[viewMode] || 'day'} (J or ←)`} className="contents"><Button variant="secondary" iconOnly icon={<Icon name="ChevronLeft" />} onClick={goPrev} aria-label="Previous" aria-keyshortcuts="j ArrowLeft" /></Tooltip>
        <Tooltip label={`Next ${STEP_NOUN[viewMode] || 'day'} (K or →)`} className="contents"><Button variant="secondary" iconOnly icon={<Icon name="ChevronRight" />} onClick={goNext} aria-label="Next" aria-keyshortcuts="k ArrowRight" /></Tooltip>
        <div className="relative" ref={refs.date}>
          <Button variant="ghost" onClick={() => toggle('date')} aria-haspopup="dialog" aria-expanded={open === 'date'}
            trailingIcon={<Icon name="ChevronDown" size={14} className={`text-text-secondary spa-transition-fast`} />}
            className={open === 'date' ? 'bg-button-ghost-hover!' : ''}>
            <span className="text-headline-medium">{formatDateTitle(currentDate, viewMode)}</span>
          </Button>
          {open === 'date' && (
            <div className="absolute left-0 top-full mt-1.5 z-dropdown">
              <CalendarDatePicker selectedDate={currentDate} branchId={branchId} onGo={(d) => { setCurrentDate(d); close(); }} onCancel={close} />
            </div>
          )}
        </div>
        {columnMode === 'therapist' && !ownOnly && (
          <div className="relative" ref={refs.filter}>
            <Tooltip label={`Filter ${(staffLabelPlural || 'staff').toLowerCase()}`} className="contents"><Button variant="secondary" onClick={() => toggle('filter')} aria-haspopup="true" aria-expanded={open === 'filter'}
              icon={<Icon name="Filter" />} trailingIcon={<Icon name="ChevronDown" className={`spa-transition-fast`} />}
              className={`${on('filter')} ${filterActive ? 'text-accent-600!' : ''}`}>{filterLabel}</Button></Tooltip>
            {open === 'filter' && (
              <div className={`absolute left-0 top-full mt-1.5 w-64 [--panel-gap:120px] panel-fit panel-fit-nav flex flex-col ${menu}`}>
                <label className={`${item} cursor-pointer shrink-0`}>
                  <input type="checkbox" checked={showServiceOnly} onChange={(e) => setShowServiceOnly(e.target.checked)} className={box} />
                  <span>Show only service staff</span>
                </label>
                {hr}
                <div className="flex-1 min-h-0 overflow-y-auto">
                  {staffOptions.length > 0 && (
                    <>
                      <div className={heading}>{staffLabelPlural}</div>
                      {staffOptions.length > 8 && (
                        <div className="px-1 pb-1.5">
                          <SearchField size="small" value={teamQuery} onChange={setTeamQuery} placeholder={`Search ${(staffLabelPlural || 'staff').toLowerCase()}`} aria-label="Search team" />
                        </div>
                      )}
                      <div>
                        {shownStaff.map((p) => {
                          const ticked = !hiddenStaffIds.includes(p.id);
                          const locked = isLastTicked(hiddenStaffIds, p.id, teamUniverse);
                          return (
                            <Tooltip key={p.id} label={locked ? 'At least one stays on' : undefined} className="contents"><label className={`${item} ${locked ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}>
                              <input type="checkbox" checked={ticked} disabled={locked} onChange={() => setHiddenStaffIds((prev) => toggleStaff(prev, p.id, teamUniverse))} className={box} />
                              <span className="w-[22px] h-[22px] rounded-full text-white flex items-center justify-center text-[9.5px] font-semibold shrink-0" style={{ background: avatarColor(p.id) }}>{staffInitials(p.name)}</span>
                              <span className="truncate">{p.name}</span>
                            </label></Tooltip>
                          );
                        })}
                        {shownStaff.length === 0 && <p className="px-2.5 py-2 text-caption-1-medium text-text-tertiary">No match</p>}
                      </div>
                    </>
                  )}
                  {calendarPositionOptions.length > 0 && (
                    <>
                      {staffOptions.length > 0 && hr}
                      <div className={heading}>Position</div>
                      <div>
                        {calendarPositionOptions.map((pos) => (
                          <label key={pos} className={`${item} cursor-pointer`}>
                            <input type="checkbox" checked={selectedPositions.includes(pos)}
                              onChange={(e) => setSelectedPositions((prev) => (e.target.checked ? [...prev, pos] : prev.filter((p) => p !== pos)))}
                              className={box} />
                            <span>{pos}</span>
                          </label>
                        ))}
                      </div>
                    </>
                  )}
                </div>
                {filterActive && <div className="shrink-0">
                  {hr}
                  <DropdownItem onSelect={clearFilter} className="text-accent-500! font-medium">Select all</DropdownItem>
                </div>}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="flex-1" />

      {/* Right: Waitlist (shows / hides the docked panel at lg+, opens the sheet below), view, ⋮, New booking */}
      <div className="flex items-center gap-1.5 shrink-0">
        {onOpenWaitlist && (
          <Button variant="secondary" onClick={onOpenWaitlist} aria-pressed={waitlistOpen} icon={<Icon name="ListPlus" />} className={waitlistOpen ? 'lg:bg-background-primary-active!' : ''} aria-label={`Waitlist${waitlistCount ? `, ${waitlistCount} waiting` : ''}`}>
            Waitlist
            {waitlistCount > 0 && <span className="ml-1 min-w-[20px] h-5 px-1.5 rounded-full bg-accent-500 text-white text-caption-1-semibold flex items-center justify-center">{waitlistCount}</span>}
          </Button>
        )}
        <Tooltip label="View (D day · F 4-day)" className="contents">
          <SegmentedControl aria-label="Calendar view" selectedKeys={[viewMode]} onSelectionChange={(k) => { const v = [...k][0]; if (v != null) setViewMode(v); }}>
            {VIEW_MODE_OPTIONS.map((v) => <SegmentedControlItem key={v.key} id={v.key}>{v.label}</SegmentedControlItem>)}
          </SegmentedControl>
        </Tooltip>
        {setUse24h && (
          <div className="relative" ref={refs.menu}>
            <Tooltip label="Calendar options" className="contents"><Button variant="secondary" iconOnly icon={<Icon name="MoreVertical" />} onClick={() => toggle('menu')} aria-label="Calendar options" aria-expanded={open === 'menu'} className={on('menu')} /></Tooltip>
            {open === 'menu' && (
              <div className={`absolute right-0 top-full mt-1.5 w-72 [--panel-gap:96px] panel-fit panel-fit-nav overflow-y-auto ${menu}`}>
                {iconsView && (
                  <div>
                    <DropdownItem onSelect={() => setIconsView(false)} className="font-medium mb-1">
                      <Icon name="ChevronLeft" size={15} className="text-text-secondary" /> Card icons
                    </DropdownItem>
                    <CardIconList variant="desktop" />
                  </div>
                )}
                <div className={iconsView ? 'hidden' : ''}>
                {enableRooms && (
                  <>
                    <div className={heading}>Group by</div>
                    <div className="px-2.5 pb-1.5">
                      <SegmentedControl className="flex w-full" selectedKeys={[columnMode]} onSelectionChange={(k) => { const v = [...k][0]; if (v != null) (onGroupByChange || setColumnMode)(v); }}>
                        {[{ key: 'therapist', label: staffLabel }, { key: 'room', label: locationLabel }].map((m) => (
                          <SegmentedControlItem key={m.key} id={m.key} className="flex-1">{m.label}</SegmentedControlItem>
                        ))}
                      </SegmentedControl>
                    </div>
                    {hr}
                  </>
                )}
                <div className={heading}>Tools</div>
                {menuItem('Printer', 'Print this calendar view', onPrint)}
                {roleManagerUp && onEditRoster && menuItem('Users', `Edit ${(staffLabel || 'staff').toLowerCase()} roster`, onEditRoster)}
                {!!onBlockWholeCalendar && menuItem('Ban', 'Block time (whole calendar)', onBlockWholeCalendar)}
                {userRole === 'admin' && menuItem('Settings', 'Calendar settings', onCalendarSettings)}
                {userRole === 'admin' && menuItem('Lock', 'Closed dates', onClosedDates)}
                {hr}
                <div className={heading}>Display</div>
                {viewMode !== 'month' && (
                  <div className="flex items-center justify-between gap-2 px-2.5 min-h-[38px]">
                    <span>Zoom</span>
                    <div className="flex items-center bg-segmented-control-background rounded-lg p-0.5">
                      <Tooltip label="Zoom out" className="contents"><Button variant="ghost" size="xs" iconOnly iconName="ZoomOut" onClick={() => onZoomChange(zoomScale - ZOOM_STEP)} disabled={zoomScale <= minZoom} aria-label="Zoom out" /></Tooltip>
                      <span className="px-2 h-6 flex items-center justify-center text-caption-1-medium bg-segmented-control-selected-background rounded-md shadow-xs min-w-[48px]">{Math.round(zoomScale * 100)}%</span>
                      <Tooltip label="Zoom in" className="contents"><Button variant="ghost" size="xs" iconOnly iconName="ZoomIn" onClick={() => onZoomChange(zoomScale + ZOOM_STEP)} disabled={zoomScale >= maxZoom} aria-label="Zoom in" /></Tooltip>
                    </div>
                  </div>
                )}
                <div className="flex items-center justify-between gap-2 px-2.5 min-h-[38px]">
                  <span>Time format</span>
                  {seg([{ key: '12h', label: '12h' }, { key: '24h', label: '24h' }], use24h ? '24h' : '12h', (v) => setUse24h(v === '24h'))}
                </div>
                <div className="flex items-center justify-between gap-2 px-2.5 min-h-[38px]">
                  <span>Hide client names and prices</span>
                  <Switch size="sm" aria-label="Hide client names and prices" isSelected={!!hideSensitive} onChange={setHideSensitive} />
                </div>
                {viewMode !== 'month' && (
                  <>
                    <CardIconsSummaryRow variant="desktop" onClick={() => setIconsView(true)} />
                  </>
                )}
                {hr}
                {awayList.length > 0 && columnMode === 'therapist' && (
                  <>
                    <DropdownItem onSelect={() => setAwayExpanded((v) => !v)}>
                      <Icon name="UserX" size={16} className="text-foreground-icon-secondary" />
                      <span>Away today</span>
                      <span className="ml-auto text-caption-1-medium text-text-tertiary">{awayList.length}</span>
                      <Icon name="ChevronDown" size={13} className={`text-text-tertiary spa-transition-fast ${awayExpanded ? 'rotate-180' : ''}`} />
                    </DropdownItem>
                    {awayExpanded && (
                      <div className="px-2.5 pb-2 space-y-1">
                        {awayList.map((a) => (
                          <div key={a.id} className="flex items-center gap-1.5 text-body-medium text-text-secondary pl-6">
                            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${a.status === 'Absent' ? 'bg-error' : 'bg-warning'}`} />
                            <span className="truncate text-text-primary">{a.name}</span>
                            <span className="ml-auto text-text-tertiary">{a.status === 'Absent' ? 'Absent' : 'On leave'}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                )}
                <DropdownItem onSelect={() => { close(); setTipOpen(true); }}>
                  <Icon name="Info" size={16} className="text-foreground-icon-secondary" />
                  <span>Tips and shortcuts</span>
                  <kbd className={kbd}>?</kbd>
                </DropdownItem>
                </div>
              </div>
            )}
            {tipOpen && (
              <div role="dialog" aria-label="Keyboard shortcuts" className={`absolute right-0 top-full mt-1.5 w-72 ${menu} p-4! text-body-medium! text-text-secondary leading-relaxed text-left`}>
                <p className="text-caption-1-semibold uppercase tracking-[.06em] text-text-tertiary mb-2">Keyboard shortcuts</p>
                <dl className="space-y-1.5">
                  {[
                    ['T', 'Today'],
                    ['J / ←', `Previous ${STEP_NOUN[viewMode] || 'day'}`],
                    ['K / →', `Next ${STEP_NOUN[viewMode] || 'day'}`],
                    ['D', 'Day view'],
                    ['F', '4-Day view'],
                    ['N', 'New booking'],
                    ['Esc', 'Close popover, menu or panel'],
                    ['?', 'Show / hide this list'],
                  ].map(([key, label]) => (
                    <div key={key} className="flex items-center justify-between gap-3">
                      <dt>{label}</dt>
                      <dd><kbd className={kbd.replace('ml-auto ', '')}>{key}</kbd></dd>
                    </div>
                  ))}
                </dl>
                <p className="mt-3 pt-3 border-t border-separator-border text-caption-1-regular text-text-tertiary">
                  Drag a booking to reschedule it (Pending, or before its start time; not paid, in progress or closed). Drag on an empty column to start a new booking.
                </p>
              </div>
            )}
          </div>
        )}
        {onNewBooking && (
          <Tooltip label="New booking (N)" className="contents"><Button onClick={onNewBooking} aria-keyshortcuts="n" aria-label="New booking" icon={<Icon name="Plus" />}>
            <span className="max-[979px]:hidden">{chatOpen ? 'New' : 'New booking'}</span>
          </Button></Tooltip>
        )}
      </div>
    </div>
  );

  return (
    <>
    <CalendarMobileHeader
      staffLabel={staffLabel} locationLabel={locationLabel} enableRooms={enableRooms}
      columnMode={columnMode} onGroupByChange={onGroupByChange || setColumnMode} awayList={awayList}
      currentDate={currentDate} setCurrentDate={setCurrentDate} viewMode={viewMode} setViewMode={setViewMode}
      goToday={goToday} goPrev={goPrev} goNext={goNext} setTipOpen={setTipOpen}
      showServiceOnly={showServiceOnly} setShowServiceOnly={setShowServiceOnly}
      selectedPositions={selectedPositions} setSelectedPositions={setSelectedPositions} calendarPositionOptions={calendarPositionOptions}
      ownOnly={ownOnly} staffOptions={staffOptions} teamUniverse={teamUniverse} hiddenStaffIds={hiddenStaffIds} setHiddenStaffIds={setHiddenStaffIds} staffLabelPlural={staffLabelPlural} filterLabel={filterLabel}
      onNewBooking={onNewBooking} onOpenWaitlist={onOpenWaitlist} waitlistCount={waitlistCount} branchId={branchId}
      userRole={userRole} onPrint={onPrint} onEditRoster={onEditRoster} onBlockWholeCalendar={onBlockWholeCalendar}
      onCalendarSettings={onCalendarSettings} onClosedDates={onClosedDates}
      zoomScale={zoomScale} onZoomChange={onZoomChange} minZoom={minZoom} maxZoom={maxZoom}
      use24h={use24h} setUse24h={setUse24h} hideSensitive={hideSensitive} setHideSensitive={setHideSensitive}
    />
    {slot ? createPortal(bar, slot) : bar}
    </>
  );
};

export default CalendarToolbar;
