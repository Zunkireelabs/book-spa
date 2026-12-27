import React, { useState } from 'react';
import HeaderSlot from 'components/ui/HeaderSlot';
import Icon from 'components/AppIcon';
import { localizeBranch } from 'utils/industryTerms';
import CustomSelect from 'components/ui/CustomSelect';
import { REPORT_PERIODS, getReportRange } from 'utils/reportPeriod';
import Button from 'components/ui/Button';
import { LinkButton } from 'components/base/buttons/link-button';
import { Tabs, TabList, Tab } from 'components/base/tabs/tabs';


// The shared frame every report uses (ZNLY-159, approved mockup scene B): breadcrumb, title, subtitle, period picker with "vs previous N",
// Favourite, Export (CSV of the visible table + Print), headline tiles with the previous value and ▲/▼, a tabs slot, the ✦ insights and a
// collapsed "How we count". The ✦ list (InsightList) is exported here and each report places it where its layout wants it. The branch filter is the header branch switcher, so there is no second branch picker here.

const TONE = {
  good: 'bg-primary/10 text-primary',
  bad: 'bg-error/10 text-error',
  flat: 'bg-black/5 text-text-secondary',
};

export const DeltaChip = ({ delta }) => (delta
  ? <span className={`inline-block whitespace-nowrap rounded-full px-1.5 text-caption-1-medium ${TONE[delta.tone]}`}>{delta.text}</span>
  : null);

// The one number card on every report, the same card as the Customers strip (listKit LifecycleStrip): colour chip, label, big figure, small print, 150px.
// tile: { key, label, value, prevText, delta, lead, color, sub }. `prevText` = the small print ("vs 4,30,600"), `sub` = the white pill beside the figure.
export const Tile = ({ tile }) => (
  <div className="min-h-[150px] min-w-0 rounded-2xl bg-background-secondary-default p-4" data-report-tile={tile.key}>
    <span className="flex size-8 items-center justify-center rounded-lg bg-white"><i className="size-3 rounded-[3px]" style={{ background: tile.color || (tile.lead ? 'var(--color-primary)' : 'var(--color-text-tertiary)') }} /></span>
    <div className="mt-3 text-body-2-medium text-text-secondary">{tile.label}</div>
    <div className="mt-0.5 flex flex-wrap items-center gap-x-2">
      <b className="text-title-1-semibold tabular-nums text-text-primary">{tile.value}</b>
      <DeltaChip delta={tile.delta} />
      {tile.sub && <span className="rounded-md bg-white px-1.5 py-0.5 text-caption-1-medium tabular-nums text-text-secondary">{tile.sub}</span>}
    </div>
    <div className="mt-1 min-h-[16px] text-caption-2-regular text-text-tertiary">{tile.prevText}</div>
  </div>
);

export const TileGrid = ({ tiles }) => (
  <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">{tiles.map((t) => <Tile key={t.key} tile={t} />)}</div>
);

// One control reading "Last 30 days · vs previous 30" (the mockup's pick). Custom range adds two date inputs beside it.
export const PeriodPicker = ({ periodId, range, onPeriod, onCustom }) => {
  const options = REPORT_PERIODS.map((p) => ({
    value: p.id,
    label: p.id === 'custom' ? `Custom range${periodId === 'custom' ? ` · ${range.vsLabel}` : ''}` : `${p.label} · ${getReportRange(p.id).vsLabel}`,
  }));
  const dateCls = 'h-9 px-2 rounded-spa border border-border bg-surface text-xs text-text-primary';
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="w-fit max-w-full"><CustomSelect compact value={periodId} onChange={onPeriod} options={options} /></div>
      {periodId === 'custom' && (
        <>
          <input type="date" aria-label="From" value={range.from} max={range.to} onChange={(e) => e.target.value && onCustom({ from: e.target.value, to: range.to })} className={dateCls} />
          <span className="text-xs text-text-tertiary">to</span>
          <input type="date" aria-label="To" value={range.to} min={range.from} onChange={(e) => e.target.value && onCustom({ from: range.from, to: e.target.value })} className={dateCls} />
        </>
      )}
    </div>
  );
};

export const InsightList = ({ insights, canOpen, onOpen }) => {
  const [open, setOpen] = useState(null);
  if (!insights?.length) return null;
  return (
    <div className="bg-surface border border-border rounded-spa-lg">
      <div className="flex items-center gap-2 px-4 py-3 border-b border-border">
        <b className="text-sm font-semibold text-text-primary">✦ Worth a look</b>
        <span className="ml-auto text-xs text-text-tertiary">{insights.length} suggestion{insights.length > 1 ? 's' : ''} · ranked</span>
      </div>
      {insights.map((i) => (
        <div key={i.rule} className="border-b border-border last:border-b-0">
          <div className="px-4 py-3 flex flex-col sm:flex-row gap-2 sm:gap-3 text-body-2-regular leading-relaxed">
            <span className="text-accent shrink-0">✦</span>
            <div className="flex-1 min-w-0 text-text-secondary">
              <b className="text-text-primary font-semibold">{i.headline}</b>{i.detail}{' '}
              <span className="text-[10.5px] bg-accent/10 text-[#8a6a10] rounded-full px-1.5 font-semibold">Suggestion</span>
            </div>
            <div className="flex gap-1.5 items-start shrink-0 print:hidden">
              <Button variant="secondary" size="sm" onClick={() => setOpen(open === i.rule ? null : i.rule)} aria-expanded={open === i.rule}>Why?</Button>
              {i.onAct && <Button variant="secondary" size="sm" onClick={i.onAct}>{i.actLabel}</Button>}
              {i.view && canOpen(i.view) && (
                <Button variant="secondary" size="sm" onClick={() => onOpen(i.view)}>Open report</Button>
              )}
            </div>
          </div>
          {open === i.rule && (
            <div className="mx-4 mb-3 rounded-spa border border-border bg-background px-3 py-2 text-xs text-text-secondary leading-relaxed">
              {i.why}
              <div className="text-caption-2-regular text-text-tertiary mt-1">{i.source}</div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
};

const HowWeCount = ({ items }) => {
  const [open, setOpen] = useState(false);
  if (!items?.length) return null;
  return (
    <div className="bg-surface border border-border rounded-spa-lg">
      <Button variant="ghost" size="small" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="m-1.5"
        icon={<Icon name={open ? 'ChevronDown' : 'ChevronRight'} />}>
        How we count
      </Button>
      {open && (
        <div className="grid md:grid-cols-2 gap-x-6 gap-y-1 px-4 pb-4 text-xs text-text-secondary leading-relaxed">
          {items.map((d) => <div key={d.term}><b className="text-text-primary font-semibold">{localizeBranch(d.term)}</b>: {localizeBranch(d.text)}</div>)}
        </div>
      )}
    </div>
  );
};

const ReportFrame = ({
  groupLabel, title, subtitle, titleExtra = null, reopen = null, onBack, onHome,
  range, periodId, onPeriod, onCustom, periodSlot = null, previousNote = null, beforeTabs = null, tiles = [], tabs = [], activeTab, onTab,
  definitions = [], onExport, isFavourite, onToggleFav, children,
}) => (
  <div className="content-scroll flex-1 min-h-0 overflow-y-auto">
    <div className="pt-4 lg:pt-3 pb-10 flex flex-col gap-4 max-w-[1400px]">
      <Button variant="ghost" size="xs" onClick={onBack} className="lg:hidden self-start print:hidden" icon={<Icon name="ChevronLeft" />}>
        Reports
      </Button>
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs text-text-tertiary">
            {reopen}
            <LinkButton variant="secondary" size="xs" onClick={onHome} className="lg:hidden print:inline print:no-underline">Reports</LinkButton>
            <span className="lg:hidden print:inline">›</span><span className="lg:hidden print:inline">{groupLabel}</span>
          </div>
          {/* Same header as the other reports: the title joins the breadcrumb, the subtitle sits under it. */}
          <HeaderSlot><div className="flex items-center! gap-2 mt-1 lg:mt-0 min-w-0">
            <h1 data-page-title className="text-title-2-medium text-text-primary">{title}</h1>
            <span className="hidden xl:block truncate text-body-regular text-text-secondary">{subtitle}</span>
            {titleExtra}
          </div></HeaderSlot>
          <p className="text-body-2-regular text-text-secondary mt-0.5 xl:hidden print:block">{subtitle}</p>
          {range && <p className="hidden print:block text-xs text-text-tertiary mt-1">{range.from} to {range.to} ({range.label}, {range.vsLabel})</p>}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2 print:hidden">
          {periodSlot || (range && <PeriodPicker periodId={periodId} range={range} onPeriod={onPeriod} onCustom={onCustom} />)}
          {onToggleFav && (
            <Button variant="secondary" onClick={onToggleFav} aria-pressed={isFavourite} icon={<Icon name="Star" size={14} fill={isFavourite ? 'currentColor' : 'none'} className={isFavourite ? 'text-warning' : ''} />}>Favourite</Button>
          )}
          {onExport && (
            <>
              <Button variant="secondary" iconName="Download" onClick={onExport}>Export CSV</Button>
              <Button variant="secondary" iconName="Printer" onClick={() => window.print()}>Print</Button>
            </>
          )}
        </div>
      </div>

      {tiles.length > 0 && <TileGrid tiles={tiles} />}

      {previousNote && <p className="-mt-2 text-xs text-text-tertiary">{previousNote}</p>}

      {beforeTabs}

      {tabs.length > 1 && (
        <Tabs selectedKey={activeTab} onSelectionChange={(k) => onTab(String(k))} className="-ml-2.5 print:hidden">
          <TabList aria-label="Report sections">
            {tabs.map((t) => <Tab key={t.id} id={t.id}>{t.label}</Tab>)}
          </TabList>
        </Tabs>
      )}

      {children}
      <HowWeCount items={definitions} />
    </div>
  </div>
);

export default ReportFrame;
