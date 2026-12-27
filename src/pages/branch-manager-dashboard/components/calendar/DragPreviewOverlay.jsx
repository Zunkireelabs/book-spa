import React from 'react';
import { DragOverlay } from '@dnd-kit/core';
import { formatTimeFromSlot, calculateEndTime, bookingLengthMinutes } from './calendarDates';
import { swapSlice } from './heldBookings';
import { formatClockRange } from '../../../../utils/clockTime';
import { useUse24h } from '../../../../hooks/useUse24h';
import { slotVerdict } from '../../../../services/availabilityShading';
import { useCategoryColors } from './categoryColors';
import { isNoShow } from '../../../../services/bookingTransformers';

// Floating preview that follows the pointer while a booking or block is dragged.
const clockMinutes = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
const DragPreviewOverlay = ({ touchDrag = false, activeDragBlock, activeDragBooking, activeDragClass, overSlotData, columnMode = 'therapist', shiftsByTherapist = {}, therapists = [], enforce = false, canOverride = false }) => {
  const [use24h] = useUse24h();
  const { colorsFor } = useCategoryColors();
  return (
  <DragOverlay dropAnimation={touchDrag ? { duration: 120, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' } : undefined}>
    {activeDragClass && (() => {
      const start = overSlotData ? overSlotData.hour * 60 + overSlotData.minute : clockMinutes(activeDragClass.start_time);
      const at = (n) => formatTimeFromSlot(Math.floor(n / 60) % 24, n % 60);
      return (
        <div data-class-preview className="bg-surface rounded-md border-2 border-primary shadow-spa-elevated px-3 py-2 min-w-[140px]">
          <div className="font-data text-sm font-semibold text-text-primary">{formatClockRange(at(start), at(start + activeDragClass.minutes), use24h)}</div>
          <div className="font-body font-semibold text-xs text-text-primary">{activeDragClass.name}</div>
        </div>
      );
    })()}
    {activeDragBlock && (() => {
      const [fh, fm] = activeDragBlock.fromTime.split(':').map(Number);
      const [th, tm] = activeDragBlock.toTime.split(':').map(Number);
      const blockMins = (th * 60 + tm) - (fh * 60 + fm);
      return (
        <div className="bg-background rounded-spa border border-border shadow-spa-elevated px-3 py-2 min-w-[140px]">
          <div className="font-body text-[11px] text-text-secondary">{activeDragBlock.description || 'Blocked'}</div>
          {overSlotData && blockMins > 0 && (
            <div className="font-data text-xs font-semibold text-text-primary mt-0.5">
              {formatClockRange(formatTimeFromSlot(overSlotData.hour, overSlotData.minute), calculateEndTime(overSlotData.hour, overSlotData.minute, blockMins), use24h)}
            </div>
          )}
        </div>
      );
    })()}
    {activeDragBooking && (() => {
      // Calculate preview time based on hovered slot
      const duration = bookingLengthMinutes(activeDragBooking);

      // A booking with 2+ staff moves people only: the preview keeps the dragged person's own slice (what the new person takes, migration 507) wherever the card is hovered.
      const keepsTime = columnMode === 'therapist' && !!activeDragBooking.isShared && !!activeDragBooking._colTherapistId;
      const [ownStart = '', ownEnd = ''] = keepsTime ? swapSlice(activeDragBooking) : [];

      const previewStartTime = keepsTime ? ownStart : overSlotData
        ? formatTimeFromSlot(overSlotData.hour, overSlotData.minute)
        : activeDragBooking.startTime?.slice(0, 5) || '';

      const previewEndTime = keepsTime ? ownEnd : overSlotData
        ? calculateEndTime(overSlotData.hour, overSlotData.minute, duration)
        : activeDragBooking.endTime?.slice(0, 5) || '';

      // Why the hovered time isn't free for that therapist (ZNLY-100). Red = refused; amber = a manager/admin may book anyway
      // (or the tenant's rule is switched off, so it is only a warning).
      const verdict = overSlotData && columnMode === 'therapist' && overSlotData.colId && overSlotData.colId !== 'unassigned'
        ? slotVerdict(shiftsByTherapist?.[overSlotData.colId]?.[overSlotData.day], keepsTime ? clockMinutes(ownStart) : overSlotData.hour * 60 + overSlotData.minute, keepsTime ? clockMinutes(ownEnd) : overSlotData.hour * 60 + overSlotData.minute + duration, {
          therapistName: therapists.find((t) => t.id === overSlotData.colId)?.name,
        })
        : null;
      const refused = !!verdict && enforce && !(canOverride && verdict.overridable);

      if (touchDrag) { // a finger sees the card itself move, with its live time (the mouse keeps the label below)
        const colors = colorsFor(activeDragBooking, isNoShow(activeDragBooking) ? 'No Show' : activeDragBooking.status);
        return (
          <div data-touch-preview className="relative w-full h-full rounded-spa overflow-hidden ring-2 ring-primary shadow-spa-elevated pl-[9px] pr-2 py-[3px]" style={{ backgroundColor: colors.fill }}>
            <span aria-hidden="true" className="absolute inset-y-0 left-0 w-[3px]" style={{ backgroundColor: colors.bar }} />
            <div className="font-data text-[11px] text-text-secondary whitespace-nowrap">{formatClockRange(previewStartTime, previewEndTime, use24h)}</div>
            <div className="font-body font-semibold text-[12.5px] text-text-primary truncate">{activeDragBooking.customerName}</div>
            {verdict && <div data-drag-reason={refused ? 'refused' : 'warn'} className="font-body text-[10.5px] font-medium leading-snug" style={{ color: refused ? '#DC2626' : '#B45309' }}>{verdict.message}</div>}
          </div>
        );
      }
      return (
        <div className={`bg-white rounded-md border-2 shadow-lg px-3 py-2 opacity-95 min-w-[140px] ${verdict ? '' : 'border-primary'}`} style={verdict ? { borderColor: refused ? '#DC2626' : '#D97706' } : undefined}>
          {/* Time display - prominent */}
          <div className="font-data text-sm font-semibold text-text-primary mb-1">
            {formatClockRange(previewStartTime, previewEndTime, use24h)}
          </div>
          <div className="font-body font-semibold text-xs text-text-primary">
            {activeDragBooking.customerName}
          </div>
          <div className="font-body text-[11px] text-text-secondary">
            {activeDragBooking.serviceName}
          </div>
          <div className="flex items-center justify-between mt-1">
            <span className="font-caption text-[10px] text-text-secondary">
              {duration} mins
            </span>
            {overSlotData && !verdict && (
              <span className="font-caption text-[10px] text-primary font-medium">
                Drop here
              </span>
            )}
          </div>
          {verdict && (
            <div data-drag-reason={refused ? 'refused' : 'warn'} className="font-body text-[11px] font-medium mt-1 leading-snug" style={{ color: refused ? '#DC2626' : '#B45309' }}>
              {verdict.message}{!refused && enforce ? ' · book anyway?' : ''}
            </div>
          )}
        </div>
      );
    })()}
  </DragOverlay>
  );
};

export default DragPreviewOverlay;
