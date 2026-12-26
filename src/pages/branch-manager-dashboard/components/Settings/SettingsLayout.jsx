import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from 'contexts/AuthContext';
import { useBranch } from 'contexts/BranchContext';
import { useIndustry } from 'hooks/useIndustry';
import AreaLayout, { AreaPage } from '../Area/AreaLayout';
import { SETTINGS_CATEGORIES, SETTINGS_GROUPS, getSettingByView, canOpenSetting, getVisibleSettings } from './settingsRegistry';
import { localizeBranch } from '../../../../utils/industryTerms';
import { useMediaQuery } from '../../../../components/ui/BottomSheet';
import SettingsHome from './SettingsHome';
import { Tabs, TabList, Tab } from 'components/base/tabs/tabs';
import { SearchField } from 'components/base/search-field/search-field';

const LAST_KEY = 'zennly.settings.last';
const readLast = () => { try { return sessionStorage.getItem(LAST_KEY); } catch { return null; } };

// Settings area: a menu of grouped pages beside the open page (docs/mockups/settings-menu.tsx).
// `?view=settings` (and the retired `infrastructure`) land on the first visible page for the role / branch on desktop (lg+);
// below lg they show the Settings home list instead (ZNLY-295), so every page can be reached on a phone.
const SettingsLayout = ({ view, renderSetting }) => {
  const [, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { profile } = useAuth();
  const { isOverall, loading: branchLoading, branchName } = useBranch();
  const belowLg = useMediaQuery('(max-width: 1023.98px)'); // read synchronously on first render: no flash of the wrong layout
  const { locationLabelPlural, enableRooms } = useIndustry();
  const role = profile?.role;

  const withLabels = (s) => (s.location ? { ...s, title: locationLabelPlural || s.title } : s);
  const visible = useMemo(
    () => getVisibleSettings({ role, isOverall, enableRooms }).map(withLabels),
    [role, isOverall, enableRooms, locationLabelPlural] // eslint-disable-line react-hooks/exhaustive-deps
  );
  const cats = SETTINGS_CATEGORIES.map((c) => ({ ...c, items: visible.filter((s) => s.category === c.id) })).filter((c) => c.items.length);

  // Only the pages this login can open; a group with none of them is not listed.
  const groups = SETTINGS_GROUPS.map((g) => ({ ...g, pages: g.views.map((v) => visible.find((s) => s.view === v)).filter(Boolean) })).filter((g) => g.pages.length);
  const group = groups.find((g) => g.pages.some((s) => s.view === view));
  const titleOf = (g) => (g.id === 'g-locations' && g.pages.length === 1 ? g.pages[0].title : g.title);

  const landing = view === 'settings' || view === 'infrastructure';
  const first = visible[0];
  useEffect(() => {
    // Wait for the branch to resolve so a reload in Overall doesn't land on a page Overall hides.
    if (landing && first && !branchLoading && !belowLg) navigate(`?view=${first.view}`, { replace: true });
  }, [landing, first?.view, branchLoading, belowLg]); // eslint-disable-line react-hooks/exhaustive-deps

  // Where you were: the last page opened, kept for this tab so the home can mark it. Opening another page replaces it.
  const [wasView, setWasView] = useState(readLast);
  useEffect(() => {
    if (landing || !getSettingByView(view)) return;
    try { sessionStorage.setItem(LAST_KEY, view); } catch { /* ignore */ }
    setWasView(view);
  }, [view, landing]);

  const item = landing ? null : getSettingByView(view);
  const shown = item && withLabels(item);
  const allowed = canOpenSetting(item, role, isOverall);

  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const open = (v) => { setQ(''); setParams({ view: v }); };
  const entries = needle
    ? visible.filter((s) => `${s.title} ${s.keywords || ''}`.toLowerCase().includes(needle)).map((s) => ({ id: s.view, icon: s.icon, title: s.title, view: s.view }))
    : groups.map((g) => ({ id: g.id, icon: g.icon, title: titleOf(g), view: g === group ? view : g.pages[0].view }));

  if (landing && belowLg) return <SettingsHome cats={cats} branchName={branchName} wasView={wasView} onOpen={open} />;

  const search = (
    <>
      <SearchField aria-label="Find a setting" placeholder="Find a setting" size="small" value={q} onChange={setQ} className="mb-3" />
      {entries.length === 0 && <p className="px-2 py-3 text-body-regular text-text-secondary">Nothing matches &quot;{q}&quot;.</p>}
    </>
  );

  return (
    <AreaLayout title="Settings" menuStorageKey="zennly.settings.menu" menuTop={search} categories={[{ id: 'all', label: '', items: entries }]} activeView={view} onNavigate={open}>
      {({ reopen }) => shown && (
        <AreaPage
          title={group ? titleOf(group) : shown.title}
          description={shown.view === 'services' ? undefined : localizeBranch(shown.description)}
          backLabel="Settings"
          onBack={() => setParams({ view: 'settings' })}
          reopen={reopen}
          tabs={group?.pages.length > 1 ? (
            <Tabs selectedKey={view} onSelectionChange={(v) => setParams({ view: v })} aria-label={group.title} className="-ml-2.5 mt-2">
              <TabList>{group.pages.map((s) => <Tab key={s.view} id={s.view}>{s.tab || s.title}</Tab>)}</TabList>
            </Tabs>
          ) : null}
        >
          <div className="flex w-full flex-col gap-4">
            {allowed ? renderSetting(shown.view) : (
              <p className="py-12 text-center text-body-regular text-text-secondary">This page isn&apos;t available here.</p>
            )}
          </div>
        </AreaPage>
      )}
    </AreaLayout>
  );
};

export default SettingsLayout;
