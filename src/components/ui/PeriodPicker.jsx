import { useState } from 'react';
import { Select, SelectItem } from 'components/base/select/select';
import { Input } from 'components/base/input/input';
import { PERIOD_PRESETS, getPeriodRange, getTodayISO, nepalLocalDate, toISO } from 'utils/periodPresets';

const PRESETS = [...PERIOD_PRESETS, { id: 'lastmonth', label: 'Last month' }, { id: 'custom', label: 'Custom dates' }];
const lastMonth = () => {
  const t = nepalLocalDate();
  return { startDate: toISO(new Date(t.getFullYear(), t.getMonth() - 1, 1)), endDate: toISO(new Date(t.getFullYear(), t.getMonth(), 0)) };
};
const show = (d) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

export function usePeriod(initial = 'monthly') {
  const [preset, setPreset] = useState(initial);
  const [custom, setCustom] = useState(() => getPeriodRange('monthly'));
  const { startDate: from, endDate: to } = preset === 'custom' ? custom : preset === 'lastmonth' ? lastMonth() : getPeriodRange(preset);
  return { preset, setPreset, from, to, setRange: (startDate, endDate) => setCustom({ startDate, endDate }), includes: (date) => { const d = toISO(new Date(date)); return d >= from && d <= to; } };
}

// The dates on the left, the period list on the right. `children` sit after the list (a page action).
export default function PeriodPicker({ period, children }) {
  const { preset, setPreset, from, to, setRange } = period;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-body-medium text-text-secondary">{from === to ? show(from) : `${show(from)} → ${show(to)}`}</p>
      <div className="flex flex-wrap items-center gap-2">
        {preset === 'custom' && <>
          <Input aria-label="From date" type="date" max={to} value={from} onChange={(v) => v && setRange(v, to)} />
          <Input aria-label="To date" type="date" min={from} max={getTodayISO()} value={to} onChange={(v) => v && setRange(from, v)} />
        </>}
        <Select aria-label="Period" className="w-48" selectedKey={preset} onSelectionChange={setPreset}>
          {PRESETS.map((x) => <SelectItem key={x.id} id={x.id} textValue={x.label}>{x.label}</SelectItem>)}
        </Select>
        {children}
      </div>
    </div>
  );
}
