import Button from 'components/ui/Button';
import React, { useState, useRef, useCallback, useLayoutEffect } from 'react';
import { useBodyScrollLock } from './BottomSheet';
import Icon from '../AppIcon';
import { useAuth } from 'contexts/AuthContext';
import { useLock } from 'contexts/LockContext';
import { useMenuNav } from './useMenuNav';
import { pinHint } from './pinHint';
import Tooltip from 'components/ui/Tooltip';
import { MENU_CARD } from './ListToolbarKit';

const ROLE_LABELS = {
  admin: 'Admin',
  admin_viewer: 'Admin (view only)',
  manager: 'Manager',
  staff: 'Staff',
};

const getInitials = (name = '') => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
};

const Avatar = ({ name, src, big = false }) => {
  const [broken, setBroken] = useState(false);
  return (
    <span className={`${big ? 'w-8 h-8 text-xs font-semibold text-white bg-linear-to-b from-[#3aa857] to-[#26803d] shadow-[inset_0_1px_0_rgba(255,255,255,.25)]' : 'w-8 h-8 text-xs bg-primary/10 text-primary'} rounded-full overflow-hidden flex items-center justify-center shrink-0 font-body font-body-medium`}>
      {src && !broken ? (
        <img src={src} alt="" className="w-full h-full object-cover" onError={() => setBroken(true)} />
      ) : (
        getInitials(name)
      )}
    </span>
  );
};

// variant 'card': the sidebar's bottom card (BoardUI team card: avatar, name, email, chevron); its menu opens beside the sidebar.
const ProfileMenu = ({ variant = 'avatar', collapsed = false }) => {
  const card = variant === 'card';
  const [pos, setPos] = useState(null);
  const { profile, signOut } = useAuth();
  const { lock, hasPin } = useLock();
  const canLock = hasPin === true;
  const [open, setOpen] = useState(false);
  const menuRef = useRef(null);
  const triggerRef = useRef(null);
  const close = useCallback(() => setOpen(false), []);
  useBodyScrollLock(open);
  useMenuNav({ open, onClose: close, menuRef, triggerRef });
  // fixed, so the sidebar's overflow clip never cuts the menu; bottom-aligned with the card, 12px to its right.
  // No room on the right (the phone drawer, mockup 3G): it opens upward from the card instead, 8px above it.
  useLayoutEffect(() => {
    if (!open || !card || !triggerRef.current) return;
    const r = triggerRef.current.getBoundingClientRect();
    const MENU_W = 256; // w-64
    setPos(r.right + 12 + MENU_W <= window.innerWidth
      ? { left: r.right + 12, bottom: window.innerHeight - r.bottom }
      : { left: r.left, bottom: window.innerHeight - r.top + 8 });
  }, [open, card, collapsed]);

  const role = profile?.role;
  const name = profile?.full_name || 'Account';
  const email = profile?.email || '';
  const org = profile?.organizations?.name;
  const roleLine = [ROLE_LABELS[role] || 'Staff', org].filter(Boolean).join(' · ');

  const run = (fn) => () => {
    setOpen(false);
    fn();
  };


  return (
    <div className={card ? 'relative flex w-full' : 'relative flex shrink-0'} {...(card ? {} : { 'data-profile-anchor': true })}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Account menu"
        className={card
          ? `flex items-center gap-2 text-left transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-accent-500 ${collapsed ? 'rounded-full' : `w-full gap-2.5 rounded-xl py-2 pl-2 pr-3 bg-separator-border shadow-[inset_0_0_0_1px_rgba(0,0,0,.07)] hover:bg-[#e6e6e6]`}`
          : `rounded-full ring-2 ring-offset-0 focus:outline-hidden focus-visible:ring-primary ${open ? 'ring-primary' : 'ring-transparent'}`}
      >
        <Avatar name={name} src={profile?.avatar_url} big={card} />
        {card && !collapsed && (
          <>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-body-2-medium text-text-primary">{name}</span>
              <Tooltip label={roleLine} className="contents"><span className="block truncate text-caption-1-regular text-text-tertiary">{email || roleLine}</span></Tooltip>
            </span>
            <Icon name={open ? 'ChevronUp' : 'ChevronDown'} size={16} className="shrink-0 text-text-tertiary" />
          </>
        )}
      </button>
      {open && (
        <div
          ref={menuRef}
          role="menu"
          aria-label="Account"
          style={card ? (pos ? { left: pos.left, bottom: pos.bottom } : { visibility: 'hidden' }) : undefined}
          className={`${card ? 'fixed max-h-[calc(100dvh-24px)]' : 'absolute right-0 top-[calc(50%+32px)] [--panel-top:4.5rem] [--panel-gap:1rem] panel-fit panel-fit-nav'} overflow-y-auto overscroll-contain w-64 z-dropdown ${MENU_CARD}`}
        >
          {/* BoardUI team menu: avatar header (name, email), a full-width line, then plain rows. */}
          <div className="flex items-center gap-2.5 px-3 py-1.5">
            <Avatar name={name} src={profile?.avatar_url} big />
            <div className="min-w-0">
              <p className="text-body-medium text-text-primary truncate">{name}</p>
              <Tooltip label={roleLine} className="contents"><p className="text-caption-1-regular text-text-tertiary truncate">{email || roleLine}</p></Tooltip>
            </div>
          </div>
          <div className="my-1.5 h-px bg-separator-border" />
          <Tooltip label={canLock ? undefined : pinHint(role, true)} className="contents"><Button variant="ghost" size="sm" role="menuitem" className={`w-full justify-start ${canLock ? '' : 'cursor-not-allowed'}`} aria-label="Lock screen" aria-disabled={!canLock} onClick={canLock ? run(() => lock()) : undefined} data-lock-item data-lock-off={canLock ? undefined : 'true'}>
            <Icon name="Lock" size={18} className="text-text-tertiary" />
            <span className="flex-1 text-left">Lock screen</span>
          </Button></Tooltip>
          {!canLock && <p className="px-3 pb-1.5 text-caption-2-regular text-text-tertiary">{pinHint(role, true)}</p>}
          <Button variant="ghost" size="sm" role="menuitem" className="w-full justify-start" onClick={run(() => signOut())}>
            <Icon name="LogOut" size={18} className="text-text-tertiary" />
            <span className="flex-1 text-left">Sign out</span>
          </Button>
        </div>
      )}
    </div>
  );
};

export default ProfileMenu;
