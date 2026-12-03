import React from 'react';
import ScrollRow from '../../../../components/ui/ScrollRow';

// Phone version of the summary cards (All sales, Payments): ONE horizontal scrolling row of compact cards. Same segments / stats / selected / onPick as LifecycleStrip.
const SummaryRow = ({ segments, stats, selected, onPick, loading, ariaLabel }) => (
  <ScrollRow className="py-2" wrapperClassName="pb-0">
    {segments.map((s) => {
      const on = selected === s.id;
      return (
        <button key={s.id} type="button" aria-pressed={on} aria-label={`${s.label}${ariaLabel ? '' : ''}`} data-seg={s.id} onClick={() => onPick(s.id, on)}
          className={`flex-shrink-0 min-w-[116px] text-left rounded-[10px] border px-3 py-2 ${on ? 'border-primary bg-[#F2F6F0]' : 'border-border bg-white'}`}>
          <span className="flex items-center gap-1.5 text-[11.5px] font-medium text-[#8A8A90] whitespace-nowrap"><i className="w-2 h-2 rounded-[2px]" style={{ background: s.color }} />{s.label}</span>
          <b className="block text-[16px] font-semibold tabular-nums mt-0.5" data-seg-count>{loading ? '—' : stats[s.id]?.count}</b>
        </button>
      );
    })}
  </ScrollRow>
);

export default SummaryRow;
