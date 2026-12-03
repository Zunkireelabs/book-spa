import React from 'react';
import { BOOKING_STATUS_COLORS } from '../../../../utils/bookingStatusColors';
import { categoryFill, NO_CATEGORY_FILL } from '../../../../utils/calendarCategoryColors';
import { useCategoryColors } from './categoryColors';

const STATUS = ['Pending', 'Confirmed', 'In-Progress', 'Completed', 'No Show', 'Cancelled'];
const LABEL = { 'In-Progress': 'In Progress' };
const SW = 'inline-block w-2.5 h-2.5 rounded-sm border border-black/20 flex-shrink-0';

// ZNLY-414: the calendar's colour key, shown ONLY while "Colour calendar cards by category" is on (switch off = nothing is drawn).
// Status markers are the card's left border (5 px); then the category colours, then "No category". Phone: one scroll row of chips.
const CategoryColorLegend = ({ phone = false }) => {
  const { flagOn, categories } = useCategoryColors();
  if (!flagOn) return null;
  const used = categories.filter((c) => categoryFill(c.color));
  const chip = phone ? 'inline-flex items-center gap-1.5 border border-border rounded-full px-2 py-1 whitespace-nowrap flex-shrink-0' : 'flex items-center gap-1.5';
  const label = 'font-caption text-xs text-text-secondary';
  const items = (
    <>
      {!phone && <span className={`${label} font-medium`}>Status (left border)</span>}
      {STATUS.map((s) => (
        <span key={s} className={chip}><span className="inline-block w-[5px] h-3.5 rounded-[1px] flex-shrink-0" style={{ backgroundColor: BOOKING_STATUS_COLORS[s].bar }} /><span className={label}>{LABEL[s] || s}</span></span>
      ))}
      {!phone && <><span className="w-px h-4 bg-border" /><span className={`${label} font-medium`}>Category colour:</span></>}
      {used.map((c) => (
        <span key={c.id} className={chip}><span className={SW} style={{ backgroundColor: categoryFill(c.color) }} /><span className={label}>{c.name}</span></span>
      ))}
      <span className={chip}><span className={SW} style={{ backgroundColor: NO_CATEGORY_FILL }} /><span className={label}>No category</span></span>
    </>
  );
  return phone
    ? <div className="flex gap-2 overflow-x-auto px-3 py-2 border-b border-border bg-surface" data-testid="category-legend">{items}</div>
    : <div className="flex items-center flex-wrap gap-x-4 gap-y-1 px-4 py-2 border-t border-border bg-surface" data-testid="category-legend">{items}</div>;
};

export default CategoryColorLegend;
