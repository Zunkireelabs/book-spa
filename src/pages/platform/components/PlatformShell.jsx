import React, { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { RiDashboardLine, RiStore2Line, RiMegaphoneLine, RiCalculatorLine, RiReceiptLine, RiBankCardLine, RiPriceTag3Line, RiSettings3Line, RiLogoutBoxRLine, RiMenuLine } from '@remixicon/react';
import { AppSidebar } from 'components/application/dashboard/dashboard-sidebar';
import { Breadcrumb, BreadcrumbItem } from 'components/base/breadcrumb/breadcrumb';
import { Button } from 'components/base/buttons/button';
import { Chip } from 'components/base/badges/chip';
import BrandMark from 'components/ui/BrandMark';
import { usePlatformAuth } from 'contexts/PlatformAuthContext';

const NAV = [
  { key: 'overview', label: 'Overview', icon: RiDashboardLine, href: '/platform/dashboard' },
  { key: 'businesses', label: 'Businesses', icon: RiStore2Line, href: '/platform/businesses' },
  { key: 'commission', label: 'Sales and commission', icon: RiCalculatorLine, href: '/platform/billing?screen=commission' },
  { key: 'charges', label: 'Charges', icon: RiReceiptLine, href: '/platform/billing?screen=charges' },
  { key: 'payments', label: 'Payments', icon: RiBankCardLine, href: '/platform/billing?screen=payments' },
  { key: 'plans', label: 'Plans', icon: RiPriceTag3Line, href: '/platform/billing?screen=plans' },
  { key: 'settings', label: 'Billing settings', icon: RiSettings3Line, href: '/platform/billing?screen=settings' },
  { key: 'notices', label: 'Notices', icon: RiMegaphoneLine, href: '/platform/notices' },
];

// `crumbs` = [label, path?] pairs; the last one is the current page.
export default function PlatformShell({ title, crumbs = [[title]], actions, children }) {
  const { user, signOut } = usePlatformAuth();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const [menu, setMenu] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const logout = async () => { await signOut(); navigate('/platform/login', { replace: true }); };
  const sidebar = {
    items: NAV,
    selected: pathname.startsWith('/platform/dashboard/') ? 'businesses' : NAV.find((n) => n.href === pathname || n.href === pathname + search.split('&')[0])?.key,
    brand: ({ collapsed: c }) => (c ? null : <div className="flex items-center gap-2"><BrandMark className="ml-1 h-6 w-auto" /><Chip color="neutral">Platform</Chip></div>),
    footer: ({ collapsed: c }) => (
      <div className="flex w-full flex-col gap-1">
        {!c && <p className="truncate px-2 text-caption-1-medium text-text-tertiary">{user?.email}</p>}
        <Button variant="ghost" size="small" className="w-full justify-start" iconOnly={c} leadingIcon={RiLogoutBoxRLine} aria-label="Log out" onClick={logout}>{c ? null : 'Log out'}</Button>
      </div>
    ),
  };
  return (
    <div className="flex min-h-dvh gap-3 bg-background-secondary-default p-3">
      <div className="sticky top-3 hidden h-[calc(100dvh-24px)] lg:block">
        <AppSidebar {...sidebar} className="h-full" collapsed={collapsed} onCollapsedChange={setCollapsed} />
      </div>
      {menu && (
        <div className="fixed inset-0 z-modal lg:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setMenu(false)} />
          <div className="absolute inset-y-3 left-3" onClick={(e) => e.target.closest('a') && setMenu(false)}>
            <AppSidebar {...sidebar} className="h-full" mobile onClose={() => setMenu(false)} />
          </div>
        </div>
      )}
      <main className="min-w-0 flex-1 space-y-4 rounded-2xl bg-background-primary-default p-4 lg:p-6">
        <div className="flex items-center gap-2">
          <Button className="lg:hidden" variant="ghost" size="small" iconOnly leadingIcon={RiMenuLine} aria-label="Menu" onClick={() => setMenu(true)} />
          <Breadcrumb>
            {crumbs.map(([label, to], i) => <BreadcrumbItem key={label} current={i === crumbs.length - 1} onClick={to ? () => navigate(to) : undefined}>{label}</BreadcrumbItem>)}
          </Breadcrumb>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-title-2-medium text-text-primary">{title}</h1>{actions}</div>
        {children}
      </main>
    </div>
  );
}
