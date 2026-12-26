import React from 'react';
import Button from 'components/ui/Button';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { usePlatformAuth } from 'contexts/PlatformAuthContext';
import { tabItemClass, tabLabelClass, tabUnderlineClass } from 'components/base/tabs/tabs';

const PlatformNav = () => {
  const { user, signOut } = usePlatformAuth();
  const navigate = useNavigate();
  const handleLogout = async () => { await signOut(); navigate('/platform/login', { replace: true }); };

  return (
    <header className="z-header bg-surface border-b border-border px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-y-2">
      <Link to="/platform/dashboard" className="font-heading font-heading-semibold text-primary">
        Zenly · Platform
      </Link>
      <nav className="flex items-center gap-1">
        {[['/platform/dashboard', 'Revenue'], ['/platform/chats', 'Chats'], ['/platform/notices', 'Notices']].map(([to, label]) => (
          <NavLink key={to} to={to} end className={tabItemClass}>
            {({ isActive }) => (<><span className={tabLabelClass(isActive)}>{label}</span>{isActive && <span aria-hidden className={tabUnderlineClass} />}</>)}
          </NavLink>
        ))}
      </nav>
      <div className="flex items-center gap-4">
        <span className="text-body-regular text-text-secondary max-sm:hidden">{user?.email}</span>
        <Button variant="ghost" size="sm" onClick={handleLogout}>Log out</Button>
      </div>
    </header>
  );
};

export default PlatformNav;
