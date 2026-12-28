import React from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { viewerAccess } from '../../services/dataMasking';
import Button from '../../components/ui/Button';
import Icon from '../../components/AppIcon';
import { ButtonGroup, ButtonGroupItem } from 'components/base/buttons/button-group';
import { Menu, MENU_ROW } from '../../components/ui/ListToolbarKit';
import { useMediaQuery } from '../../components/ui/BottomSheet';
import { MEMBERSHIP_ENABLED, VOUCHER_ENABLED } from '../../lib/featureFlags';

const glyph = (name) => ({ className }) => <Icon name={name} size={18} className={className} />;
// Under 380px these two drop their icon, so the icon-only More is not cut off (ZNLY-566).
const narrowHidden = (Glyph) => ({ className = '' }) => <Glyph className={`${className} max-[379px]:hidden`} />;
const SearchIcon = narrowHidden(glyph('Search'));
const CollectIcon = narrowHidden(glyph('HandCoins'));
const MoreIcon = glyph('MoreHorizontal');

/** The front-desk buttons, same order everywhere (Front desk, Branch view): Check booking · Collect payment · Walk-in, membership, voucher (in "More" below 1280px) · New booking. */
const DeskButtons = ({ onNew, onWalkIn, onGo, extras = false }) => {
  const { profile } = useAuth();
  const money = viewerAccess(profile).canViewPrices; // ZNLY-235: no money buttons for a no-prices login
  const wide = useMediaQuery('(min-width: 1280px)');
  // One primary, the two everyday lookups beside it; the rest shows in the row on a wide desktop, else in "More" (six buttons clipped on a phone). On a phone: "Collect" and an icon-only More, so the row fits 360px.
  const more = [
    { icon: 'DoorOpen', label: 'Walk-in', run: onWalkIn },
    ...(extras && money && MEMBERSHIP_ENABLED ? [{ icon: 'CreditCard', label: 'New membership', run: () => onGo('new-membership') }] : []),
    ...(extras && money && VOUCHER_ENABLED ? [{ icon: 'Ticket', label: 'New voucher', run: () => onGo('new-voucher') }] : []),
  ];
  return (
    <div className="flex flex-wrap items-center gap-2 max-sm:flex-nowrap">
      <ButtonGroup size="small" aria-label="Front desk lookups">
        <ButtonGroupItem size="small" leadingIcon={SearchIcon} onClick={() => onGo('check-booking')}>Check<span className="max-sm:hidden">&nbsp;booking</span></ButtonGroupItem>
        {money && <ButtonGroupItem size="small" leadingIcon={CollectIcon} onClick={() => onGo('collect-payment')}>Collect<span className="max-sm:hidden">&nbsp;payment</span></ButtonGroupItem>}
        {wide ? more.map((m) => (
          <ButtonGroupItem key={m.label} size="small" leadingIcon={glyph(m.icon)} onClick={m.run}>{m.label}</ButtonGroupItem>
        )) : (
          <Menu title="More" trigger={(open, toggle) => (
            <ButtonGroupItem size="small" onClick={toggle} aria-haspopup="menu" aria-expanded={open} aria-label="More" leadingIcon={MoreIcon}><span className="max-sm:hidden">More</span></ButtonGroupItem>)}>
            {(close) => more.map((m) => (
              <Button key={m.label} variant="ghost" size="sm" fullWidth iconName={m.icon} role="menuitem" className="justify-start" onClick={() => { m.run(); close(); }}>{m.label}</Button>
            ))}
          </Menu>
        )}
      </ButtonGroup>
      <Button size="sm" variant="primary" iconName="Plus" className="ml-auto" onClick={onNew}>New booking</Button>
    </div>
  );
};

export default DeskButtons;
