import React, { useState, useRef, useCallback, useLayoutEffect } from 'react';
import { useBodyScrollLock } from './BottomSheet';
import { useGuardedNavigate } from '../../contexts/DirtyGuardContext';
import Icon from '../AppIcon';
import { useAuth } from 'contexts/AuthContext';
import { useLock } from 'contexts/LockContext';
import { useMenuNav } from './useMenuNav';
import { useCanOpenView } from 'hooks/useAccess';
import { pinHint } from './pinHint';
import Tooltip from 'components/ui/Tooltip';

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
    <span className={`${big ? 'w-9 h-9 text-sm bg-accent-500 text-white' : 'w-8 h-8 text-xs bg-primary/10 text-primary'} rounded-full overflow-hidden flex items-center justify-center shrink-0 font-body font-body-medium`}>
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
  const navigate = useGuardedNavigate();
  const [open, setOpen] = useState(false);
  const menuRef = useRef(null);
  const triggerRef = useRef(null);
  const close = useCallback(() => setOpen(false), []);
  useBodyScrollLock(open);
  useMenuNav({ open, onClose: close, menuRef, triggerRef });
  // fixed, so the sidebar's overflow clip never cuts the menu; bottom-aligned with the card, 12px to its right
  useLayoutEffect(() => {
    if (!open || !card || !triggerRef.current) return;
    const r = triggerRef.current.getBoundingClientRect();
    setPos({ left: r.right + 12, bottom: window.innerHeight - r.bottom });
  }, [open, card, collapsed]);

  const role = profile?.role;
  const name = profile?.full_name || 'Account';
  const email = profile?.email || '';
  const org = profile?.organizations?.name;
  const roleLine = [ROLE_LABELS[role] || 'Staff', org].filter(Boolean).join(' · ');

  // "Settings" opens the first Setup page the role can see (Setup is manager/admin/admin_viewer only).
  // Branch-scoped Setup pages are hidden in the Overall view, where only the Audit Log is available.
  const canOpenView = useCanOpenView();
  const canSettings = (role === 'manager' || role === 'admin' || role === 'admin_viewer') && canOpenView('settings'); // ZNLY-411: not when the owner took Settings away
  // One entry point: ?view=settings is the home on a phone and the first menu page on desktop (SettingsLayout decides).
  const settingsView = 'settings';

  const run = (fn) => () => {
    setOpen(false);
    fn();
  };
  const openSettings = () => navigate(`/${profile?.organizations?.slug}/dashboard?view=${settingsView}`);

  const row = 'w-full h-9 flex items-center gap-3 px-2.5 rounded-spa text-left text-sm font-body text-text-primary hover:bg-black/4 focus:bg-black/4 focus:outline-hidden';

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
          ? `flex items-center gap-2 text-left transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-accent-500 ${collapsed ? 'rounded-full' : 'w-full rounded-2xl bg-black/[0.045] p-2 hover:bg-black/[0.07]'}`
          : `rounded-full ring-2 ring-offset-0 focus:outline-hidden focus-visible:ring-primary ${open ? 'ring-primary' : 'ring-transparent'}`}
      >
        <Avatar name={name} src={profile?.avatar_url} big={card} />
        {card && !collapsed && (
          <>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-text-primary">{name}</span>
              {email && <span className="block truncate text-[13px] text-text-secondary">{email}</span>}
            </span>
            <Icon name="ChevronsUpDown" size={16} className="shrink-0 text-text-tertiary" />
          </>
        )}
      </button>
      {open && (
        <div
          ref={menuRef}
          role="menu"
          aria-label="Account"
          style={card ? (pos ? { left: pos.left, bottom: pos.bottom } : { visibility: 'hidden' }) : undefined}
          className={`${card ? 'fixed max-h-[calc(100dvh-24px)]' : 'absolute right-0 top-[calc(50%+32px)] [--panel-top:4.5rem] [--panel-gap:1rem] panel-fit panel-fit-nav'} overflow-y-auto overscroll-contain w-64 bg-surface border border-border rounded-xl shadow-spa-elevated z-dropdown p-1.5`}
        >
          <div className="p-3 mb-1 rounded-spa-lg bg-background">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-text-primary truncate">{name}</p>
              {email && <p className="text-[13px] text-text-secondary truncate">{email}</p>}
              <Tooltip label={roleLine} className="contents"><p className="text-xs text-text-tertiary truncate">{roleLine}</p></Tooltip>
            </div>
          </div>
          {canSettings && (
            <button type="button" role="menuitem" className={row} onClick={run(openSettings)}>
              <Icon name="Settings" size={16} className="text-text-tertiary" />
              <span className="flex-1">Settings</span>
            </button>
          )}
          <div className="my-1.5 h-px bg-border" />
          <Tooltip label={canLock ? undefined : pinHint(role, true)} className="contents"><button type="button" role="menuitem" className={`${row} ${canLock ? '' : 'opacity-60 cursor-not-allowed'}`} aria-label="Lock screen" aria-disabled={!canLock} onClick={canLock ? run(() => lock()) : undefined} data-lock-item data-lock-off={canLock ? undefined : 'true'}>
            <Icon name="Lock" size={16} className="text-text-tertiary" />
            <span className="flex-1">Lock screen{canLock ? '' : <span className="block text-[11px] font-normal text-text-tertiary">{pinHint(role)}</span>}</span>
          </button></Tooltip>
          <button type="button" role="menuitem" className={row} onClick={run(() => signOut())}>
            <Icon name="LogOut" size={16} className="text-text-tertiary" />
            <span className="flex-1">Sign out</span>
          </button>
        </div>
      )}
    </div>
  );
};

export default ProfileMenu;
