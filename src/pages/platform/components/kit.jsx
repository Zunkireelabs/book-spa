// The look shared by the platform admin pages (and the dev-only mockup they came from).
import React from 'react';
import { StatCards } from 'components/application/dashboard/stat-cards';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';
import { Divider } from 'components/base/divider/divider';

export const stat = (icon, label, value, delta, deltaColor = 'neutral') => ({ icon, label, value, delta, deltaColor });
// 2x2 when the content area is narrow, four across when there is room.
export const Stats = ({ stats }) => <div className="@container"><StatCards stats={stats} columns={2} className="max-sm:grid-cols-1 @3xl:grid-cols-4 [&_section]:border [&_section]:border-separator-border [&_section]:bg-transparent" /></div>;
export const Two = ({ a, b }) => <div className="whitespace-nowrap"><div className="text-body-medium text-text-primary">{a}</div><div className="text-caption-1-medium text-text-tertiary">{b}</div></div>;
export const Bold = ({ children }) => <span className="text-headline-medium text-text-primary">{children}</span>;
// num = indexes of money/number columns: right aligned, never wrapped.
export const Grid = ({ label, cols, rows, onRow, num = [], empty = 'Nothing here yet.' }) => {
  const fit = (v, i) => (num.includes(i) ? <div className="whitespace-nowrap text-right tabular-nums">{v}</div> : v);
  if (!rows.length) return <p className="py-6 text-center text-body-regular text-text-secondary">{empty}</p>;
  return (
    <Table aria-label={label} size="sm" className="[&_th]:h-[34px] [&_th]:text-caption-1-medium [&_th]:text-text-tertiary [&_th]:whitespace-nowrap" onRowAction={onRow}>
      <TableHeader>{cols.map((c, i) => <TableColumn key={c || 'act'} id={c || 'act'} isRowHeader={i === 0}>{fit(c, i)}</TableColumn>)}</TableHeader>
      <TableBody>{rows.map((r, i) => <TableRow key={i} id={String(i)} className={onRow ? 'cursor-pointer hover:bg-background-secondary-hover' : undefined}>{r.map((v, j) => <TableCell key={j}>{fit(v, j)}</TableCell>)}</TableRow>)}</TableBody>
    </Table>
  );
};
export const Section = ({ title, note, action, danger, flush, children }) => (
  <section className={`rounded-2xl border ${danger ? 'border-status-rose-text/30' : 'border-separator-border'} bg-background-primary-default`}>
    <div className="flex flex-wrap items-center justify-between gap-2 p-4">
      <div>
        <h2 className={`text-headline-medium ${danger ? 'text-status-rose-text' : 'text-text-primary'}`}>{title}</h2>
        {note && <p className="text-body-regular text-text-secondary">{note}</p>}
      </div>
      {action}
    </div>
    {flush ? <div className="px-1 pb-1">{children}</div> : <><Divider /><div className="space-y-3 p-4">{children}</div></>}
  </section>
);
