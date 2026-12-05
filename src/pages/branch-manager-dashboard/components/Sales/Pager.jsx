import React from 'react';
import { MiniButton } from '../Area/listKit';
import { PAGE_SIZE } from './useRangeList';

/** "Showing 1–50 of 340 · totals above cover all 340" + Previous / Next. The server pages (50 a time); the totals always cover the whole filtered range. */
const Pager = ({ page, total, onPage, noun = 'rows' }) => {
  if (!total) return null;
  const first = (page - 1) * PAGE_SIZE + 1;
  const last = Math.min(total, page * PAGE_SIZE);
  return (
    <div className="flex items-center justify-between gap-3 h-[52px] text-[12.5px] text-text-tertiary tabular-nums" data-pager>
      <span>Showing {first}–{last} of {total} {noun}{total > PAGE_SIZE ? ` · totals above cover all ${total}` : ''}</span>
      {total > PAGE_SIZE && (
        <span className="flex gap-2">
          <MiniButton disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page">‹ Previous</MiniButton>
          <MiniButton disabled={last >= total} onClick={() => onPage(page + 1)} aria-label="Next page">Next ›</MiniButton>
        </span>
      )}
    </div>
  );
};

export default Pager;
