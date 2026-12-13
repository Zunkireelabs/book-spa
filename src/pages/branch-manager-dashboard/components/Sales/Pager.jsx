import React from 'react';
import { PageNav, CARD_FOOT, CardBottom } from '../Area/listKit';
import { PAGE_SIZE } from './useRangeList';

/** "Showing 1–50 of 340 · totals above cover all 340" + Previous / Next. The server pages (50 a time); the totals always cover the whole filtered range. */
const Pager = ({ page, total, onPage, noun = 'rows' }) => {
  if (!total) return <CardBottom />;
  const first = (page - 1) * PAGE_SIZE + 1;
  const last = Math.min(total, page * PAGE_SIZE);
  return (
    <div className={`flex items-center justify-between gap-3 h-[52px] text-caption-1-regular text-text-tertiary tabular-nums ${CARD_FOOT}`} data-pager>
      <span>Showing {first}–{last} of {total} {noun}{total > PAGE_SIZE ? ` · totals above cover all ${total}` : ''}</span>
      <PageNav page={page} pageCount={Math.ceil(total / PAGE_SIZE)} onPage={onPage} />
    </div>
  );
};

export default Pager;
