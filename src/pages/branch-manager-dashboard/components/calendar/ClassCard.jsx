import React, { useContext } from 'react';
import { useDraggable } from '@dnd-kit/core';
import { useCategoryColors } from './categoryColors';
import { MoveModeContext } from './moveMode';
import { classState, firstName } from './classes';
import { formatClockRange } from '../../../../utils/clockTime';

// A group class on the grid: the same shape and colours as a booking card. It is never resized, multi-selected or
// handed to booking code; only an open class that has not started can be dragged, by a manager or admin.
const ClassCard = ({ cls, drawnColId, canDrag = false, onClick, style, use24h = false, selected = false }) => {
  const { colorsFor } = useCategoryColors();
  const { pickedKey } = useContext(MoveModeContext);
  const state = classState(cls);
  const colors = colorsFor({ serviceCategory: cls.category }, state.status);
  const draggable = canDrag && pickedKey == null;
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `class-${cls.id}`,
    data: { type: 'class', cls, drawnColId },
    disabled: !draggable,
  });
  const height = style?.height ?? 60;
  const range = formatClockRange(cls.start_time, cls.end_time, use24h);
  const count = `${cls.booked}/${cls.spots}`;
  const where = drawnColId === cls.therapist_id ? cls.room_name : firstName(cls.therapist_name); // the column already says who teaches it
  const tag = state.key === 'closed' ? '' : state.label; // its colour says it is closed
  const open = (e) => { e.stopPropagation(); if (!isDragging) onClick?.(cls); };

  return (
    <div
      ref={setNodeRef}
      className={`absolute left-0.5 right-0.5 rounded-spa overflow-hidden outline-hidden focus-visible:ring-2 focus-visible:ring-primary/60 hover:z-dropdown hover:brightness-[0.97] ${draggable ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'} ${selected ? 'ring-2 ring-primary z-3 shadow-spa-elevated' : ''}`}
      data-booking-card="true"
      data-class-card={cls.id}
      style={{ ...style, backgroundColor: colors.fill, opacity: isDragging ? 0.3 : state.key === 'cancelled' ? 0.6 : 1, WebkitTouchCallout: 'none', WebkitUserSelect: 'none', userSelect: 'none' }}
      {...(draggable ? { ...listeners, ...attributes } : {})}
      role="button"
      tabIndex={0}
      aria-label={[cls.name, range, cls.therapist_name, `${count} booked`, state.label].filter(Boolean).join(', ')}
      onClick={open}
      onKeyDown={(e) => { if (e.key === 'Enter') open(e); }}
    >
      <span aria-hidden="true" className="absolute inset-y-0 left-0 w-[3px]" style={{ backgroundColor: colors.bar }} />
      <div className="pl-[9px] pr-2 py-[2px] h-full flex flex-col overflow-hidden leading-tight">
        {height < 36 ? (
          <div className="flex items-center gap-1 min-w-0 h-full text-[11px] text-text-primary">
            <span className="font-semibold truncate">{cls.name}</span>
            <span className="font-data shrink-0 ml-auto">{state.label || count}</span>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-1 min-w-0 font-data text-[11px] leading-[1.3]">
              <span className="text-text-secondary truncate">{range}</span>
              <span className="ml-auto shrink-0 font-semibold text-text-primary tabular-nums">{count}</span>
            </div>
            <div className={`font-body text-[13px] leading-[1.3] font-semibold text-text-primary truncate ${state.key === 'cancelled' ? 'line-through' : ''}`}>{cls.name}</div>
            <div className="font-body text-[11px] leading-[1.3] text-text-secondary truncate">
              {tag && <span className="font-medium" style={{ color: colors.text }}>{tag}{where && ' · '}</span>}{where}
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default ClassCard;
