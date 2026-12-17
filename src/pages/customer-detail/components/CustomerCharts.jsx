import React, { useMemo, useState } from 'react';
import { Area, AreaChart, Bar, BarChart, Cell, ResponsiveContainer, XAxis } from 'recharts';
import Button from 'components/ui/Button';
import { npr } from './CustomerVisitRow';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const done = (history) => (history || []).filter((h) => h.status === 'Completed');

// Visit activity: a green bar per week over the last 12 weeks (Weekly), per month over the last 12 (Monthly), or per year over 5 (Yearly).
export const VisitActivity = ({ history, today }) => {
  const [range, setRange] = useState('Weekly');
  const bars = useMemo(() => {
    const rows = done(history);
    if (range === 'Weekly') {
      const out = Array.from({ length: 12 }, (_, i) => ({ k: i, label: i === 11 ? 'This wk' : i === 0 ? '12w ago' : '', n: 0 }));
      rows.forEach((h) => { const w = Math.floor((new Date(`${today}T00:00:00Z`) - new Date(`${h.date}T00:00:00Z`)) / 864e5 / 7); if (w >= 0 && w < 12) out[11 - w].n += 1; });
      return out;
    }
    const keyOf = range === 'Monthly' ? (d) => d.slice(0, 7) : (d) => d.slice(0, 4);
    const count = {}; rows.forEach((h) => { const k = keyOf(h.date); count[k] = (count[k] || 0) + 1; });
    if (range === 'Yearly') {
      const y = Number(today.slice(0, 4)); return Array.from({ length: 5 }, (_, i) => { const k = String(y - 4 + i); return { k, label: k, n: count[k] || 0 }; });
    }
    const out = []; let [y, m] = today.split('-').map(Number);
    for (let i = 0; i < 12; i += 1) { const k = `${y}-${String(m).padStart(2, '0')}`; out.unshift({ k, label: MONTHS[m - 1], n: count[k] || 0 }); m -= 1; if (m === 0) { m = 12; y -= 1; } }
    return out;
  }, [history, today, range]);
  return (
    <div>
      <div className="flex items-center justify-between">
        <p className="text-body-regular text-text-secondary">Visit activity</p>
        <div className="flex items-center gap-4 text-body-regular">
          {['Weekly', 'Monthly', 'Yearly'].map((r) => <button key={r} type="button" aria-pressed={r === range} onClick={() => setRange(r)} className={r === range ? 'text-body-medium text-text-primary' : 'text-text-secondary hover:text-text-primary'}>{r}</button>)}
        </div>
      </div>
      <div className="mt-3 h-40" role="img" aria-label={`Visits per ${range === 'Weekly' ? 'week' : range === 'Monthly' ? 'month' : 'year'}`}>
        <ResponsiveContainer width="100%" height="100%"><BarChart data={bars}><XAxis dataKey="label" tickLine={false} axisLine={false} interval={0} /><Bar isAnimationActive={false} dataKey="n" fill="var(--color-primary)" radius={[4, 4, 0, 0]} minPointSize={3} /></BarChart></ResponsiveContainer>
      </div>
    </div>
  );
};

const ChartCard = ({ title, headline, action, edges, children }) => (
  <section className="flex flex-col gap-3 rounded-[20px] border border-separator-border bg-background-primary-default px-3 py-2.5">
    <div className="flex items-start justify-between gap-3">
      <div><p className="text-body-medium text-text-secondary">{title}</p><p className="text-title-1-medium text-text-primary">{headline}</p></div>
      {action}
    </div>
    <div className="h-32">{children}</div>
    <div className="flex justify-between text-caption-1-medium text-text-tertiary"><span>{edges[0]}</span><span>{edges[1]}</span></div>
  </section>
);

// Visits and Spend: one point a day for the month you pick (‹ › move it; the current month runs to today). Spend = what was paid on completed visits.
export const VisitsAndSpend = ({ history, today }) => {
  const [offset, setOffset] = useState(0);
  const { days, label, y, edges } = useMemo(() => {
    let [y, m] = today.split('-').map(Number); const td = Number(today.slice(8, 10)); m -= offset; while (m < 1) { m += 12; y -= 1; }
    const key = `${y}-${String(m).padStart(2, '0')}`;
    const n = offset === 0 ? td : new Date(Date.UTC(y, m, 0)).getUTCDate();
    const rows = done(history).filter((h) => h.date.slice(0, 7) === key);
    const days = Array.from({ length: n }, (_, i) => { const r = rows.filter((h) => Number(h.date.slice(8, 10)) === i + 1); return { d: i + 1, visits: r.length, spend: r.reduce((s, h) => s + (Number(h.paidTotal) || 0), 0) }; });
    return { days, label: MONTHS[m - 1], y, edges: [`${MONTHS[m - 1]} 1`, offset === 0 ? 'Today' : `${MONTHS[m - 1]} ${n}`] };
  }, [history, today, offset]);
  const visits = days.reduce((s, d) => s + d.visits, 0);
  const spend = days.reduce((s, d) => s + d.spend, 0);
  const nav = (
    <div className="flex items-center gap-1.5">
      <Button variant="secondary" size="sm" iconOnly iconName="ChevronLeft" aria-label="Earlier months" onClick={() => setOffset((o) => o + 1)} />
      <span className="px-1.5 text-body-medium whitespace-nowrap min-w-[84px] text-center">{label} {y}</span>
      <Button variant="secondary" size="sm" iconOnly iconName="ChevronRight" aria-label="Later months" disabled={offset === 0} onClick={() => setOffset((o) => Math.max(0, o - 1))} />
    </div>
  );
  return (
    <>
      <ChartCard title="Visits" headline={`${visits} visit${visits === 1 ? '' : 's'} in ${label}`} action={nav} edges={edges}>
        <ResponsiveContainer width="100%" height="100%"><BarChart data={days} margin={{ top: 0, right: 0, bottom: 0, left: 0 }}><Bar isAnimationActive={false} dataKey="visits" radius={[4, 4, 4, 4]} minPointSize={3}>{days.map((d) => <Cell key={d.d} fill={d.visits ? 'var(--color-primary)' : 'var(--color-border)'} fillOpacity={d.visits ? 1 : 0.6} />)}</Bar></BarChart></ResponsiveContainer>
      </ChartCard>
      <ChartCard title="Spend" headline={npr(spend)} edges={edges}>
        <ResponsiveContainer width="100%" height="100%"><AreaChart data={days} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}><defs><linearGradient id="spendFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--color-primary)" stopOpacity={0.18} /><stop offset="100%" stopColor="var(--color-primary)" stopOpacity={0} /></linearGradient></defs><Area isAnimationActive={false} dataKey="spend" type="monotone" stroke="var(--color-primary)" fill="url(#spendFill)" strokeWidth={2} /></AreaChart></ResponsiveContainer>
      </ChartCard>
    </>
  );
};
