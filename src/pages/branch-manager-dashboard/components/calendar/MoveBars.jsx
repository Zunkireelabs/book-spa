import React from 'react';
import Icon from '../../../../components/AppIcon';
import Button from '../../../../components/ui/Button';
import { formatClockRange } from '../../../../utils/clockTime';

// ZNLY-666: the two bars of touch move mode. Top: replaces the calendar's toolbar row. Bottom: Cancel / Confirm (Confirm waits for a move).
export const MoveTopBar = ({ booking, draft, use24h, hideSensitive, onCancel }) => {
  const start = draft?.newStartTime || booking.startTime;
  const end = draft?.newEndTime || booking.endTime;
  return (
    <div role="status" data-move-top-bar className="flex items-center justify-between gap-2 pl-4 pr-1 min-h-11 bg-primary text-white text-[13px] font-medium z-sticky-filter">
      <span className="truncate">Moving {hideSensitive ? 'booking' : (booking.customerName || 'booking')} · <span className="font-data">{formatClockRange(start, end, use24h)}</span></span>
      <button type="button" onClick={onCancel} aria-label="Stop moving this booking" className="w-11 h-11 shrink-0 flex items-center justify-center rounded-spa hover:bg-white/10"><Icon name="X" size={18} /></button>
    </div>
  );
};

export const MoveBottomBar = ({ hasDraft, onCancel, onConfirm, phone }) => (
  <div data-move-bottom-bar className={`flex items-center gap-3 px-4 pt-2 bg-surface border-t border-border pb-[max(0.5rem,env(safe-area-inset-bottom))] ${phone ? 'fixed inset-x-0 bottom-0 z-modal' : 'justify-end shrink-0'}`}>
    <Button variant="outline" className={`h-11 ${phone ? 'flex-1' : 'px-6'}`} onClick={onCancel}>Cancel</Button>
    <Button variant="primary" className={`h-11 ${phone ? 'flex-1' : 'px-6'}`} disabled={!hasDraft} onClick={onConfirm}>Confirm</Button>
  </div>
);
