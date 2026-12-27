// Pure view-model for the Classes report: the RPC's rows in, totals / tiles / CSV rows out (unit-tested; no React).
import { computeDelta } from 'utils/reportPeriod';
import { num } from './businessHealthView';

// One column per number. `bad`: more of it is worse, so ▲ is red.
export const COLUMNS = [
  { key: 'classes', label: 'Classes taught' },
  { key: 'spots', label: 'Spots offered' },
  { key: 'booked', label: 'Booked' },
  { key: 'came', label: 'Came' },
  { key: 'no_show', label: 'No-shows', bad: true },
  { key: 'late', label: 'Late cancellations', bad: true },
  { key: 'cancelled', label: 'Cancelled classes', bad: true },
];

export const DEFINITIONS = [
  { term: 'Classes taught', text: 'classes closed after attendance, by class date (Nepal time). A class that is still open is not counted until you close it.' },
  { term: '{staff}', text: 'the person on the class. If someone stood in for one date, that date counts for them.' },
  { term: 'Booked', text: 'came + no-shows. A make-up class counts in the class the person attended.' },
  { term: 'Late cancellations', text: 'cancelled after free cancellation ended, in classes that ran. Not part of booked or no-shows.' },
  { term: 'Cancelled classes', text: 'dates shown as cancelled on the calendar. Dates after a weekly class was stopped are not counted.' },
];

export const totalsOf = (rows) => Object.fromEntries(COLUMNS.map(({ key }) => [key, (rows || []).reduce((n, r) => n + Number(r[key]), 0)]));

export function buildTiles(rows, previousRows) {
  const t = totalsOf(rows);
  const p = previousRows?.length ? totalsOf(previousRows) : null; // nothing before: no "vs 0"
  return COLUMNS.filter((c) => c.key !== 'spots').map((c) => ({
    key: c.key, label: c.label, value: num(t[c.key]), lead: c.key === 'classes',
    prevText: p ? `vs ${num(p[c.key])}` : '', delta: p ? computeDelta(t[c.key], p[c.key], { goodWhen: c.bad ? 'down' : 'up' }) : null,
  }));
}

export const exportRows = (rows, staffLabel) => {
  const t = totalsOf(rows);
  return [[staffLabel, ...COLUMNS.map((c) => c.label)], ...rows.map((r) => [r.name, ...COLUMNS.map((c) => r[c.key])]), ['Total', ...COLUMNS.map((c) => t[c.key])]];
};
