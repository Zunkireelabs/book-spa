// Sales and commission charts: where sales flow, the share of each type, money status and a 12 month heat map.
import React from 'react';
import { ResponsiveContainer, Sankey, RadialBarChart, RadialBar, PolarAngleAxis } from 'recharts';
import { Chip } from 'components/base/badges/chip';

const COLORS = ['var(--color-chart-1)', 'var(--color-chart-2)', 'var(--color-chart-3)', 'var(--color-accent-500)'];
const n = (v) => `NPR ${Math.round(v).toLocaleString('en-IN')}`;
const add = (list, f) => list.reduce((s, x) => s + f(x), 0);

export const ChartCard = ({ title, value, chip, children }) => (
  <section className="flex min-w-0 flex-col gap-4 rounded-2xl bg-background-secondary-default p-4">
    <div><h2 className="text-body-medium text-text-secondary">{title}</h2><p className="flex items-center gap-2 text-title-1-medium text-text-primary">{value}{chip && <Chip color="lime">{chip}</Chip>}</p></div>
    {children}
  </section>
);
export const Bars = ({ rows, max = Math.max(...rows.map((r) => r.value), 1) }) => (
  <ul className="flex flex-col gap-3">{rows.map((r) => (
    <li key={r.label}>
      <div className="flex justify-between gap-3 pb-1 text-body-regular"><span className="text-text-primary">{r.label}</span><span className="tabular-nums text-text-secondary">{r.note ?? n(r.value)}</span></div>
      <div className="h-2 rounded-full bg-background-tertiary-default"><div className="h-2 rounded-full bg-accent-500" style={{ width: `${Math.min(100, (r.value / max) * 100)}%` }} /></div>
    </li>))}
  </ul>
);

// by(b, type) = that business's sales of one type in the picked months. heat(b, month) = its sales that month.
export default function SalesCharts({ list, types, by, months, keys, heat, monthName, money }) {
  const total = (b) => add(types, (t) => by(b, t));
  const all = add(list, total);
  const ranked = [...list].sort((x, y) => total(y) - total(x));
  // The four biggest businesses by name, the rest as one band, so the flow stays readable.
  const ends = [...ranked.slice(0, 4).map((b) => [b.name, [b]]), ...(ranked.length > 4 ? [[`${ranked.length - 4} others`, ranked.slice(4)]] : [])];
  const flow = { nodes: [...types, ...ends.map(([name]) => name)].map((name) => ({ name })), links: types.flatMap((t, i) => ends.map(([, group], j) => ({ source: i, target: types.length + j, value: add(group, (b) => by(b, t)) }))).filter((l) => l.value > 0) };
  const rings = types.map((name, i) => ({ name, value: all ? (add(list, (b) => by(b, name)) / all) * 100 : 0, fill: COLORS[i] }));
  const biggest = ranked.slice(0, 6);
  const top = Math.max(1, ...biggest.flatMap((b) => keys.map((m) => heat(b, m))));
  const Node = ({ x, y, width, height, index, payload }) => { const left = index < types.length; return (
    <g><rect x={x} y={y} width={width} height={Math.max(height, 2)} rx={4} fill={left ? COLORS[index] : 'var(--color-text-tertiary)'} />
      <text x={left ? x - 8 : x + width + 8} y={y + height / 2 - 2} textAnchor={left ? 'end' : 'start'} className="fill-text-primary text-caption-1-medium">{payload.name}</text>
      <text x={left ? x - 8 : x + width + 8} y={y + height / 2 + 12} textAnchor={left ? 'end' : 'start'} className="fill-text-tertiary text-caption-1-regular">{n(payload.value)}</text></g>); };
  const Flow = ({ sourceX, targetX, sourceY, targetY, sourceControlX, targetControlX, linkWidth, payload }) => (
    <path d={`M${sourceX},${sourceY}C${sourceControlX},${sourceY} ${targetControlX},${targetY} ${targetX},${targetY}`} fill="none" stroke={COLORS[types.indexOf(payload.source.name)]} strokeWidth={Math.max(linkWidth, 1)} strokeOpacity={0.28} />
  );
  return (
    <>
      <ChartCard title="Sales flow" value={n(all)}>
        {flow.links.length ? <>
          <div className="overflow-x-auto"><div className="h-[340px] min-w-[640px]">
            <ResponsiveContainer width="100%" height="100%"><Sankey key={months.join()} data={flow} node={<Node />} link={<Flow />} nodeWidth={12} nodePadding={22} iterations={0} margin={{ top: 10, bottom: 10, left: 110, right: 130 }} /></ResponsiveContainer>
          </div></div>
          <div className="flex justify-between text-caption-1-medium text-text-tertiary"><span>What was sold</span><span>Which business</span></div>
        </> : <p className="py-6 text-center text-body-regular text-text-secondary">No sales in these dates.</p>}
      </ChartCard>
      <div className="grid gap-3 xl:grid-cols-3">
        <ChartCard title="Sales by type" value={`${Math.round(rings[0].value)}% ${types[0].toLowerCase()}`}>
          <div className="h-[190px]"><ResponsiveContainer width="100%" height="100%"><RadialBarChart data={[...rings].reverse()} innerRadius="40%" outerRadius="100%" startAngle={90} endAngle={-270} barSize={9}><PolarAngleAxis type="number" domain={[0, 100]} tick={false} axisLine={false} /><RadialBar isAnimationActive={false} dataKey="value" cornerRadius={6} background={{ fill: 'var(--color-chart-track)' }} /></RadialBarChart></ResponsiveContainer></div>
          <ul className="grid grid-cols-2 gap-x-4 gap-y-1">{rings.map((r) => <li key={r.name} className="flex items-center gap-2 text-body-regular text-text-secondary"><span className="size-2.5 shrink-0 rounded-sm" style={{ background: r.fill }} />{r.name}<span className="ml-auto tabular-nums text-text-primary">{Math.round(r.value)}%</span></li>)}</ul>
        </ChartCard>
        <ChartCard title="Money status" value={n(money[0].value)}><Bars max={money[0].value || 1} rows={money} /></ChartCard>
        <ChartCard title="Sales by month, last 12 months" value={n(add(list, (b) => add(keys, (m) => heat(b, m))))}>
          <div className="flex flex-col gap-1.5">
            {biggest.map((b) => <div key={b.id} className="flex items-center gap-1"><span className="w-24 shrink-0 truncate text-caption-1-medium text-text-tertiary">{b.name}</span>
              {keys.map((m) => <span key={m} title={`${b.name}, ${monthName(m)}: ${n(heat(b, m))}`} className="h-7 min-w-0 flex-1 rounded-md" style={{ background: `color-mix(in srgb, var(--color-accent-500) ${Math.round(12 + (heat(b, m) / top) * 88)}%, var(--color-background-primary-default))` }} />)}</div>)}
            <div className="flex gap-1"><span className="w-24 shrink-0" />{keys.map((m, i) => <span key={m} className="min-w-0 flex-1 text-center text-caption-2-medium text-text-tertiary">{i % 2 ? '' : monthName(m).slice(0, 3)}</span>)}</div>
          </div>
        </ChartCard>
      </div>
    </>
  );
}
