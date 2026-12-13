import React from 'react';
import { DropdownItem } from 'components/base/dropdown/dropdown';
import { Switch } from 'components/base/switch/switch';
import Tooltip from '../../../../components/ui/Tooltip';
import Icon from '../../../../components/AppIcon';
import { CARD_ICONS } from '../../../../services/calendarCardLayout';
import CardIcon from './CardIcon';
import { useCardIconPrefs, setCardIconEnabled } from './cardIconPrefs';

// ZNLY-271: "Card icons" — a single summary row in the menu/sheet, and a one-line-per-icon list on its own panel.
const SAMPLE = { pay: { key: 'pay', state: 'paid' }, note: { key: 'note' }, alert: { key: 'alert' }, first: { key: 'first' }, online: { key: 'online' }, pkg: { key: 'pkg' }, group: { key: 'group', count: 3 }, lock: { key: 'lock' }, visit: { key: 'visit', pos: 1, size: 2 } };
// The calendar adds one icon of its own to the layout's list: the same-visit marker.
const LEGEND = [...CARD_ICONS, { key: 'visit', label: 'Same visit', desc: 'One of several services booked together (1/2 = the first of two); hover a card to see the whole visit' }];

export function useCardIconsOnCount() {
  const prefs = useCardIconPrefs();
  return LEGEND.filter(i => prefs[i.key] !== false).length;
}

// "Card icons ›  8 on": desktop = menu item, phone = sheet row.
export function CardIconsSummaryRow({ variant = 'desktop', onClick }) {
  const on = useCardIconsOnCount();
  const phone = variant === 'phone';
  return (
    <DropdownItem onSelect={onClick} className={phone ? 'min-h-touch py-1.5' : 'min-h-[36px]'}>
      <span className={`flex-1 text-text-primary ${phone ? 'text-[15px]' : ''}`}>Card icons</span>
      <span className={`text-text-tertiary ${phone ? 'text-[13px]' : 'text-caption-1-medium'}`}>{on} on</span>
      <Icon name="ChevronRight" size={phone ? 16 : 14} className="text-text-tertiary" />
    </DropdownItem>
  );
}

export function CardIconList({ variant = 'desktop' }) {
  const prefs = useCardIconPrefs();
  const phone = variant === 'phone';
  return (
    <div>
      {LEGEND.map(({ key, label, desc }) => {
        const on = prefs[key] !== false;
        return (
          <Tooltip key={key} label={desc} className="flex w-full">
          <div className={`w-full flex items-center gap-2.5 ${phone ? 'min-h-touch' : 'min-h-[36px] px-2.5'}`}>
            <span className={`w-6 flex items-center justify-center text-text-secondary shrink-0 ${on ? '' : 'opacity-50'}`}>
              <CardIcon icon={SAMPLE[key]} uid={`lg-${variant}-${key}`} />
            </span>
            <span className={`min-w-0 flex-1 ${on ? '' : 'opacity-60'}`}>
              <span className={`block text-text-primary leading-tight ${phone ? 'text-[15px]' : 'text-body-medium'}`}>{label}</span>
              {key === 'pay' && (
                <span className="flex items-center gap-1 text-caption-1-medium text-text-tertiary leading-tight mt-0.5">
                  <CardIcon icon={{ key: 'pay', state: 'paid' }} uid={`lg-${variant}-p1`} /> Paid ·
                  <CardIcon icon={{ key: 'pay', state: 'partial' }} uid={`lg-${variant}-p2`} /> part ·
                  <CardIcon icon={{ key: 'pay', state: 'unpaid' }} uid={`lg-${variant}-p3`} /> unpaid
                </span>
              )}
            </span>
            <Switch size={phone ? 'md' : 'sm'} aria-label={`Show ${label} icon`} isSelected={on} onChange={(v) => setCardIconEnabled(key, v)} />
          </div>
          </Tooltip>
        );
      })}
    </div>
  );
}
