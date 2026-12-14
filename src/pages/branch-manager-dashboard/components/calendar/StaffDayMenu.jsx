import React, { useEffect } from 'react';
import { DropdownItem } from 'components/base/dropdown/dropdown';
import Icon from '../../../../components/AppIcon';
import BottomSheet, { SheetRow } from '../../../../components/ui/BottomSheet';

// Menu opened from a staff column header (day view, manager/admin): change this day's hours, usual weekly hours, profile.
// Phone: a bottom sheet. Desktop: a small popover under the header.
const StaffDayMenu = ({ menu, phone, dayText, onClose, onChangeHours, onUsualHours, onProfile }) => {
  useEffect(() => {
    if (!menu || phone) return undefined;
    const onDown = (e) => { if (!e.target.closest?.('[data-staff-day-menu]')) onClose(); };
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [menu, phone, onClose]);
  if (!menu) return null;
  const go = (fn) => () => { onClose(); fn(menu.col); };
  const rows = [
    ['Clock', `Change hours for ${dayText}`, onChangeHours],
    ['CalendarDays', 'Usual weekly hours', onUsualHours],
    ['User', 'View profile', onProfile],
  ];
  if (phone) {
    return (
      <BottomSheet isOpen title={menu.col.name} onClose={onClose}>
        {menu.subtitle && <p className="px-4 pb-2 text-[13px] text-text-tertiary">{dayText} · {menu.subtitle}</p>}
        <div className="px-4 pb-3">{rows.map(([icon, label, fn]) => <SheetRow key={label} icon={icon} label={label} onClick={go(fn)} />)}</div>
      </BottomSheet>
    );
  }
  return (
    <div
      data-staff-day-menu
      role="menu"
      className="fixed z-popover bg-background-primary-default border border-border-button-default rounded-[14px] shadow-dropdown p-1 font-body text-[13px] font-medium"
      style={{ left: Math.max(8, Math.min(menu.x, window.innerWidth - 240)), top: menu.y }}
    >
      {rows.map(([icon, label, fn]) => (
        <DropdownItem key={label} onSelect={go(fn)}>
          <Icon name={icon} size={16} className="text-foreground-icon-secondary shrink-0" /><span className="whitespace-nowrap">{label}</span>
        </DropdownItem>
      ))}
    </div>
  );
};

export default StaffDayMenu;
