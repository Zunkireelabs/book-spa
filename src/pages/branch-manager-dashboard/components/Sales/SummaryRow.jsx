import React from 'react';
import ScrollRow from '../../../../components/ui/ScrollRow';

// Phone version of the summary cards (All sales, Payments): ONE horizontal scrolling row of compact cards. Same segments / stats / selected / onPick as LifecycleStrip.
const SummaryRow = ({ segments, stats, selected, onPick, loading, ariaLabel }) => (
  <ScrollRow className="py-2" wrapperClassName="pb-0">
    {segments.map((s) => {
      const on = selected === s.id;
      return (
        <button key={s.id} type="button" aria-pressed={on} aria-label={`${s.label}${ariaLabel ? '' : ''}`} data-seg={s.id} onClick={() => onPick(s.id, on)}
          className={`shrink-0 min-w-[116px] h-auto! text-left rounded-2xl px-3 py-2.5 bg-background-secondary-default ${on ? 'shadow-[inset_0_0_0_1.5px_var(--color-primary)]' : ''}`}>
          <span className="flex items-center gap-1.5 text-caption-2-medium text-text-tertiary whitespace-nowrap"><i className="w-2 h-2 rounded-[2px]" style={{ background: s.color }} />{s.label}</span>
          <b className="block text-[16px] font-semibold tabular-nums mt-0.5" data-seg-count>{loading ? '—' : stats[s.id]?.count}</b>
        </button>
      );
    })}
  </ScrollRow>
);

export default SummaryRow;
