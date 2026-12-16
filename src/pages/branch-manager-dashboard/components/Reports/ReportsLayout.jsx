import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Button from 'components/ui/Button';
import { Tabs, TabList, Tab } from 'components/base/tabs/tabs';
import { useSearchParams } from 'react-router-dom';
import Icon from 'components/AppIcon';
import { SearchBox } from '../Area/listKit';
import { useAuth } from 'contexts/AuthContext';
import { useBranch } from 'contexts/BranchContext';
import { useIndustry } from 'hooks/useIndustry';
import { DEFAULT_REPORT_PERIOD, REPORT_PERIODS } from 'utils/reportPeriod';
import AreaLayout, { AreaPage, menuRow } from '../Area/AreaLayout';
import { START_HERE, fillLabels, getReportByView, getReportTabs, canOpenReport, getVisibleReports, getVisibleGroups, migrateFavourites } from './reportRegistry';
import BusinessHealthReport from './BusinessHealthReport';
import MoneyOwedReport from './MoneyOwedReport';
import TherapistPerformanceReport from './TherapistPerformanceReport';
import { useBusinessHealth } from './useBusinessHealth';
import { DeltaChip, PeriodPicker } from './ReportFrame';
import { buildTiles, num, isEmptyPeriod, hasPreviousData } from './businessHealthView';
import { wordBranch, wordBranches } from '../../../../utils/industryTerms';
import Tooltip from 'components/ui/Tooltip';
import HeaderSlot from 'components/ui/HeaderSlot';

const MENU_KEY = 'zennly.reports.menu';
const favKey = (userId) => `zennly.reports.favs.${userId || 'anon'}`;

const readJSON = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const writeJSON = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ } };

const Star = ({ on, onToggle, label, className = '' }) => (
  <Tooltip label={on ? 'Remove from favourites' : 'Add to favourites'} className="contents"><Button
    variant="ghost"
    size="sm"
    iconOnly
    icon={<Icon name="Star" size={16} fill={on ? 'currentColor' : 'none'} />}
    onClick={(e) => { e.stopPropagation(); onToggle(); }}
    aria-pressed={on}
    aria-label={on ? `Remove ${label} from favourites` : `Add ${label} to favourites`}
    className={`${on ? 'text-warning' : ''} ${className}`}
  /></Tooltip>
);

// Sparkline of Sales by day for the Start here card (this period solid, previous dashed).
const Spark = ({ cur = [], prev = [], className = '' }) => {
  const max = Math.max(1, ...cur.map((d) => Number(d.sales)), ...prev.map((d) => Number(d.sales)));
  const pts = (a) => a.map((d, i) => `${a.length < 2 ? 150 : (i / (a.length - 1)) * 300},${30 - (Number(d.sales) / max) * 26}`).join(' ');
  return (
    <svg className={className} viewBox="0 0 300 34" preserveAspectRatio="none" aria-hidden="true">
      <polyline fill="none" className="stroke-text-tertiary" strokeWidth="1.5" strokeDasharray="3 3" points={pts(prev)} vectorEffect="non-scaling-stroke" />
      <polyline fill="none" className="stroke-accent-600" strokeWidth="2" points={pts(cur)} vectorEffect="non-scaling-stroke" />
    </svg>
  );
};

// Reports area: an internal menu (lg+), a home (Start here + one card per report), and each report in its frame.
// `renderReport(view)` returns the (unchanged) legacy panel for a registry view; Business health is built on ReportFrame and renders itself.
const ReportsLayout = ({ view, renderReport }) => {
  const [params, setParams] = useSearchParams();
  const { profile } = useAuth();
  const { branchName, isOverall } = useBranch();
  const { staffLabel, staffLabelPlural } = useIndustry();
  const role = profile?.role;
  const userId = profile?.id;
  const labels = useMemo(() => ({ staffLabel, staffLabelPlural }), [staffLabel, staffLabelPlural]);
  const L = useCallback((text) => fillLabels(text, labels), [labels]);

  const [favs, setFavs] = useState(() => migrateFavourites(readJSON(favKey(userId), [])));
  useEffect(() => { setFavs(migrateFavourites(readJSON(favKey(userId), []))); }, [userId]);
  const toggleFav = useCallback((id) => {
    setFavs((prev) => { const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]; writeJSON(favKey(userId), next); return next; });
  }, [userId]);

  const [query, setQuery] = useState('');
  const visible = useMemo(() => getVisibleReports(role), [role]);
  const groups = useMemo(() => getVisibleGroups(role), [role]);
  const favCount = visible.filter((r) => favs.includes(r.id)).length;
  const tab = params.get('tab');
  const periodParam = params.get('period');
  const periodId = REPORT_PERIODS.some((p) => p.id === periodParam) ? periodParam : DEFAULT_REPORT_PERIOD;
  const customFrom = params.get('from');
  const customTo = params.get('to');
  const custom = useMemo(() => (customFrom && customTo ? { from: customFrom, to: customTo } : null), [customFrom, customTo]);
  const periodExtra = periodParam ? { period: periodParam, ...(periodParam === 'custom' && custom ? custom : {}) } : {};
  const go = (v, extra = {}) => setParams({ view: v, ...periodExtra, ...extra });
  const setPeriod = (p) => setParams({ view, ...(tab ? { tab } : {}), period: p, ...(p === 'custom' ? { from: health.range.from, to: health.range.to } : {}) });
  const setCustom = (c) => setParams({ view, ...(tab ? { tab } : {}), period: 'custom', from: c.from, to: c.to });
  const openHome = () => go('all-reports');

  const report = view === 'all-reports' ? null : getReportByView(view);
  const scope = isOverall ? `all ${wordBranches()}` : (branchName || `this ${wordBranch()}`);
  const menuGroups = groups.map((g) => ({ ...g, items: g.items.map((r) => ({ ...r, title: L(r.title) })) }));
  const needsHealth = !report && visible.some((r) => r.id === 'business-health');
  const health = useBusinessHealth(periodId, needsHealth, custom);

  const menuTop = (
    <>
      <Button variant="ghost" size="sm" iconName="LayoutList" className={menuRow(view === 'all-reports' && tab !== 'favourites')} onClick={openHome}>
        <span className="flex w-full items-center gap-2"><span className="flex-1 text-left">All reports</span><span className="text-caption-2-regular text-text-tertiary tabular-nums">{visible.length}</span></span>
      </Button>
      <Button variant="ghost" size="sm" iconName="Star" className={`${menuRow(view === 'all-reports' && tab === 'favourites')} mt-0.5`} onClick={() => go('all-reports', { tab: 'favourites' })}>
        <span className="flex w-full items-center gap-2"><span className="flex-1 text-left">Favourites</span><span className="text-caption-2-regular text-text-tertiary tabular-nums">{favCount}</span></span>
      </Button>
      <div className="h-px bg-border my-3" />
    </>
  );

  // ── Home ──
  const PeriodPick = (
    <div className="ml-auto"><PeriodPicker periodId={periodId} range={health.range} onPeriod={setPeriod} onCustom={setCustom} /></div>
  );

  const healthNumbers = (() => {
    const d = health.data;
    if (!d?.current || isEmptyPeriod(d)) return null;
    const t = Object.fromEntries(buildTiles(d).map((x) => [x.key, x]));
    return { d, t };
  })();

  // What customers still owe right now, from the same call as Business health (no new query). Null until it has loaded.
  const owed = health.data?.current?.owed || null;

  const StartHere = ({ r }) => {
    const isHealth = r.id === 'business-health';
    return (
      <div role="button" tabIndex={0} onClick={() => go(r.view)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(r.view); } }}
        className="bg-background-secondary-default rounded-2xl p-4 min-h-[148px] flex flex-col gap-1.5 cursor-pointer hover:bg-background-secondary-hover focus:outline-hidden focus-visible:ring-2 focus-visible:ring-border-focus-ring">
        {/* Same header as the report cards below, same 148px minimum: every card on this page is one size. */}
        <div className="flex items-center gap-2 text-body-medium text-text-primary">
          <span className="size-8 rounded-lg bg-white text-text-secondary flex items-center justify-center shrink-0"><Icon name={r.icon} size={16} /></span>
          <span className="truncate">{L(r.title)}</span>
          <Icon name="ChevronRight" size={14} className="ml-auto text-text-tertiary" />
        </div>
        {isHealth && healthNumbers ? (
          <>
            {/* Value + caption on the left, the sparkline in the free space beside them, the four small stats on one tight row: all inside the 148px card. */}
            <div className="flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2"><span className="tabular-nums text-title-2-medium text-text-primary">NPR {healthNumbers.t.sales.value}</span><DeltaChip delta={healthNumbers.t.sales.delta} /></div>
                <div className="text-caption-1-regular text-text-tertiary">Sales (earned)</div>
              </div>
              <Spark cur={healthNumbers.d.by_day?.current} prev={healthNumbers.d.by_day?.previous} className="h-[30px] w-[38%] shrink-0" />
            </div>
            <div className="grid grid-cols-4 gap-2 mt-auto pt-1.5 border-t border-separator-border">
              {[['Bookings', 'bookings'], ['Avg ticket', 'avg_ticket'], ['Busy', 'busy'], ['Return', 'return_rate']].map(([label, k]) => (
                <div key={k} className="text-caption-1-regular text-text-tertiary whitespace-nowrap leading-tight">{label}
                  <b className="block font-data tabular-nums text-body-medium text-text-primary">{healthNumbers.t[k].value}</b>
                </div>
              ))}
            </div>
          </>
        ) : r.id === 'money-owed' && owed ? (
          <>
            <div className="tabular-nums text-title-2-medium text-text-primary">NPR {num(owed.amount)}</div>
            <div className="text-caption-1-regular text-text-tertiary">{owed.count} booking{owed.count === 1 ? '' : 's'} · Completed, not fully paid</div>
          </>
        ) : (
          <div className="text-caption-1-regular text-text-tertiary">
            {isHealth && health.loading ? 'Loading…' : isHealth && health.data && isEmptyPeriod(health.data) ? 'Nothing recorded for this period yet.' : L(r.subtitle)}
          </div>
        )}
      </div>
    );
  };

  const renderHome = (reopen) => {
    const q = query.trim().toLowerCase();
    const base = tab === 'favourites' ? visible.filter((r) => favs.includes(r.id)) : visible;
    const matches = q ? base.filter((r) => `${L(r.title)} ${L(r.subtitle)} ${r.keywords || ''}`.toLowerCase().includes(q)) : base;
    const shown = groups.map((g) => ({ ...g, items: matches.filter((r) => r.group === g.id) })).filter((g) => g.items.length);
    const startHere = !q && tab !== 'favourites' ? START_HERE.map((id) => visible.find((r) => r.id === id)).filter(Boolean) : [];
    return (
      <>
        <div className="pt-4 lg:pt-1 pb-4 shrink-0">
          <HeaderSlot>
            <div className="flex items-center gap-2 flex-wrap">
              {reopen}
              <h1 className="text-title-2-medium text-text-primary">{tab === 'favourites' ? 'Favourites' : 'Reports'}</h1>
              <span className="px-2 py-0.5 rounded-full bg-black/5 text-caption-2-medium text-text-secondary tabular-nums">{base.length}</span>
              <span className="hidden xl:block truncate text-body-regular text-text-secondary">{tab === 'favourites' ? 'Your starred reports.' : `How ${isOverall ? 'the business is' : `${scope} is`} doing, and where to look next.`}</span>
              {needsHealth && <div className="ml-auto">{PeriodPick}</div>}
            </div>
          </HeaderSlot>
          <p className="mt-1 text-body-2-regular text-text-secondary xl:hidden">{tab === 'favourites' ? 'Your starred reports.' : `How ${isOverall ? 'the business is' : `${scope} is`} doing, and where to look next.`}</p>
          <SearchBox value={query} onChange={setQuery} placeholder="Search reports" className="mt-4 w-full max-w-md" />
        </div>
        <div className="content-scroll flex-1 min-h-0 overflow-y-auto py-5">
          {matches.length === 0 ? (
            <p className="py-12 text-center text-sm text-text-secondary">{q ? `No reports match “${query.trim()}”.` : 'Star a report to pin it here.'}</p>
          ) : (
            <>
              {startHere.length > 0 && (
                <section className="mb-6">
                  <div className="mb-2 flex items-baseline gap-2"><b className="text-body-medium text-text-primary">Start here</b><span className="text-caption-1-regular text-text-tertiary">The reports owners open most</span></div>
                  <div className="grid gap-3 md:grid-cols-3">{startHere.map((r) => <StartHere key={r.id} r={r} />)}</div>
                </section>
              )}
              {shown.map((g) => (
                <section key={g.id} className="mb-6">
                  <div className="mb-2 flex items-baseline gap-2"><b className="text-body-medium text-text-primary">{g.label}</b><span className="text-caption-1-regular text-text-tertiary">{g.items.length} report{g.items.length > 1 ? 's' : ''}</span></div>
                  <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
                    {g.items.map((r) => (
                      <div key={r.id} role="button" tabIndex={0} onClick={() => go(r.view)}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(r.view); } }}
                        className="bg-background-secondary-default rounded-2xl p-4 min-h-[148px] flex flex-col gap-1.5 cursor-pointer hover:bg-background-secondary-hover focus:outline-hidden focus-visible:ring-2 focus-visible:ring-border-focus-ring">
                        <div className="flex items-center gap-2 text-body-medium text-text-primary">
                          <span className="size-8 rounded-lg bg-white text-text-secondary flex items-center justify-center shrink-0"><Icon name={r.icon} size={16} /></span>
                          <span className="truncate">{L(r.title)}</span>
                          <Star on={favs.includes(r.id)} onToggle={() => toggleFav(r.id)} label={L(r.title)} className="ml-auto" />
                        </div>
                        <div className="text-caption-1-regular text-text-tertiary">{L(r.subtitle)}</div>
                        {r.id === 'business-health' && healthNumbers && (
                          <div className="mt-auto pt-1.5 flex items-baseline gap-1.5"><b className="font-data tabular-nums text-body-medium text-text-primary">NPR {healthNumbers.t.sales.value}</b><small className="text-caption-1-regular text-text-tertiary">sales</small></div>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              ))}
            </>
          )}
        </div>
      </>
    );
  };

  // ── A report ──
  const renderReportPage = (reopen) => {
    const allowed = canOpenReport(report, role, view);
    if (report.status === 'live') {
      if (!allowed) return <p className="py-12 text-center text-sm text-text-secondary">This report isn't available for your role.</p>;
      const common = { reopen, onBack: openHome, onHome: openHome, onOpenView: (v, extra) => go(v, extra), isFavourite: favs.includes(report.id), onToggleFav: () => toggleFav(report.id) };
      if (report.id === 'money-owed') return <MoneyOwedReport {...common} />;
      if (report.id === 'staff-performance') return <TherapistPerformanceReport periodId={periodId} onPeriod={setPeriod} custom={custom} onCustom={setCustom} {...common} />;
      return <BusinessHealthReport periodId={periodId} onPeriod={setPeriod} custom={custom} onCustom={setCustom} {...common} />;
    }
    const tabs = getReportTabs(report, role);
    return (
      <AreaPage
        title={L(report.title)}
        description={L(report.subtitle)}
        titleExtra={<Star on={favs.includes(report.id)} onToggle={() => toggleFav(report.id)} label={L(report.title)} />}
        backLabel="Reports"
        onBack={openHome}
        reopen={reopen}
        tabs={tabs.length > 1 ? (
          <Tabs selectedKey={view} onSelectionChange={(k) => go(String(k))} aria-label="Report views" className="-ml-2.5 mt-2 -mb-3">
            <TabList>
              {tabs.map((t) => <Tab key={t.view} id={t.view}>{t.label}</Tab>)}
            </TabList>
          </Tabs>
        ) : null}
      >
        {allowed ? renderReport(view) : (
          <p className="py-12 text-center text-sm text-text-secondary">This report isn't available for your role.</p>
        )}
      </AreaPage>
    );
  };

  return (
    <AreaLayout title="Reports" menuStorageKey={MENU_KEY} menuTop={menuTop} categories={menuGroups} activeView={report ? report.view : view} onNavigate={(v) => go(v)}>
      {({ reopen }) => (report ? renderReportPage(reopen) : renderHome(reopen))}
    </AreaLayout>
  );
};

export default ReportsLayout;
