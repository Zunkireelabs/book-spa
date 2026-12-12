import React from 'react';
import Icon from '../../../../components/AppIcon';
import Button from '../../../../components/ui/Button';
import { formatClockRange } from '../../../../utils/clockTime';
import { nameForList } from '../../../../services/dataMasking';

// ZNLY-666: the two bars of touch move mode. Top: replaces the calendar's toolbar row. Bottom: Cancel / Confirm (Confirm waits for a move).
export const MoveTopBar = ({ booking, draft, use24h, hideSensitive, onCancel }) => {
  const start = draft?.newStartTime || booking.startTime;
  const end = draft?.newEndTime || booking.endTime;
  return (
    <div role="status" data-move-top-bar className="flex items-center justify-between gap-2 pl-4 pr-1 h-[52px] shrink-0 bg-primary text-white text-[13px] font-medium z-sticky-filter">
      <span className="truncate">Moving {hideSensitive ? 'booking' : (nameForList(booking.customerName, booking.customerPhone) || 'booking')} · <span className="font-data">{formatClockRange(start, end, use24h)}</span></span>
      <button type="button" onClick={onCancel} aria-label="Stop moving this booking" className="w-11 h-11 shrink-0 flex items-center justify-center rounded-spa hover:bg-white/10"><Icon name="X" size={18} /></button>
    </div>
  );
};

export const MoveBottomBar = ({ hasDraft, onCancel, onConfirm, phone }) => (
  <div data-move-bottom-bar className={`flex items-center gap-3 px-4 pt-2 bg-surface border-t border-border pb-[max(0.5rem,env(safe-area-inset-bottom))] ${phone ? 'fixed inset-x-0 bottom-0 z-modal' : 'justify-end shrink-0'}`}>
    {/* plain secondary button: the shared outline Button fills green on :hover, which sticks after a tap on a touch screen */}
    <button type="button" onClick={onCancel} className={`h-11 rounded-sm border border-border bg-surface text-text-primary font-medium text-base active:bg-background ${phone ? 'flex-1' : 'px-6'}`}>Cancel</button>
    <Button variant="primary" className={`h-11 ${phone ? 'flex-1' : 'px-6'}`} disabled={!hasDraft} onClick={onConfirm}>Confirm</Button>
  </div>
);
