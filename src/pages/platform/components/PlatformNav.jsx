import React from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { usePlatformAuth } from 'contexts/PlatformAuthContext';

const PlatformNav = () => {
  const { user, signOut } = usePlatformAuth();
  const navigate = useNavigate();
  const handleLogout = async () => { await signOut(); navigate('/platform/login', { replace: true }); };

  return (
    <header className="z-header bg-surface border-b border-border px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-y-2">
      <Link to="/platform/dashboard" className="font-heading font-heading-semibold text-primary">
        Zenly · Platform
      </Link>
      <nav className="flex items-center gap-5 font-body text-sm">
        {[['/platform/dashboard', 'Revenue'], ['/platform/notices', 'Notices']].map(([to, label]) => (
          <NavLink key={to} to={to} end className={({ isActive }) => (isActive ? 'text-primary font-medium border-b-2 border-primary py-1' : 'text-text-secondary hover:text-text-primary py-1')}>{label}</NavLink>
        ))}
      </nav>
      <div className="flex items-center gap-4">
        <span className="font-body text-sm text-text-secondary max-sm:hidden">{user?.email}</span>
        <button onClick={handleLogout}
          className="font-body text-sm text-error hover:underline">Log out</button>
      </div>
    </header>
  );
};

export default PlatformNav;
