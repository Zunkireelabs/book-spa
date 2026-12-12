import React from 'react';
import { useContext } from 'react';
import { useDraggable } from '@dnd-kit/core';
import { MoveModeContext } from './moveMode';
import { CSS } from '@dnd-kit/utilities';
import Icon from '../../../../components/AppIcon';
import { formatClockTime } from './timeFormat';
import Tooltip from 'components/ui/Tooltip';

// A manual-block occurrence's overlay: calm neutral fill with subtle diagonal stripes (NOT amber —
// amber is the Pending status colour). Draggable to reschedule (same DndContext/sensors as bookings),
// with a delete × and a bottom-edge resize handle layered on top. The inner controls stop
// `pointerdown` propagation because dnd-kit's drag activation listens on it specifically.
// Own component (not inline in a .map()) because useDraggable is a hook.
function ManualBlockOverlay({ range, blockTop, blockHeight, onDeleteClick, onResizeStart, onClick, passThrough = false, use24h = false }) {
  const { pickedKey } = useContext(MoveModeContext);
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    // colId disambiguates a whole-branch block, which renders one instance per column.
    id: `manual-block-${range.blockId}-${range.day}-${range.colId}`,
    data: { type: 'manual-block', block: range },
    disabled: !range.blockId || pickedKey != null, // a card move is pending (picked / draft): nothing else can start a drag or save at once
  });

  // Hide the original while dragging — the DragOverlay renders the floating copy.
  const dragStyle = transform ? {
    transform: CSS.Translate.toString(transform),
    zIndex: 9999,
    opacity: isDragging ? 0 : 1,
  } : {};

  const showTime = blockHeight >= 36;

  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      data-block-overlay="true"
      data-hold-drag="true"
      onClick={(e) => { e.stopPropagation(); if (range.blockId) onClick?.(); }}
      className={`group absolute inset-x-0.5 ${passThrough ? 'pointer-events-none' : ''} rounded-spa border border-border overflow-hidden px-2 py-1 ${range.blockId && onDeleteClick ? 'cursor-grab active:cursor-grabbing' : ''}`}
      style={{
        top: blockTop,
        height: blockHeight,
        backgroundColor: '#F4F4F6',
        backgroundImage: 'repeating-linear-gradient(135deg, rgba(14,13,12,0.045) 0, rgba(14,13,12,0.045) 1px, transparent 1px, transparent 7px)',
        ...dragStyle,
      }}
    >
      <div className="font-body text-[11px] leading-tight text-text-secondary truncate pr-4">
        {range.description || 'Blocked'}
      </div>
      {showTime && (
        <div className="font-body text-[11px] leading-tight text-text-tertiary truncate">
          {formatClockTime(range.fromTime, use24h)}–{formatClockTime(range.toTime, use24h)}
        </div>
      )}

      {range.blockId && onDeleteClick && (
        <Tooltip label="Remove block" className="contents"><button
          type="button"
          onClick={onDeleteClick}
          onPointerDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          className="absolute top-1 right-1 w-4 h-4 rounded-full bg-surface border border-border text-text-secondary hover:text-error flex items-center justify-center opacity-0 group-hover:opacity-100 spa-transition-fast"
          aria-label="Remove block"
        >
          <Icon name="X" size={10} />
        </button></Tooltip>
      )}

      {range.blockId && onResizeStart && (
        <Tooltip label="Drag to resize" className="contents"><div
          onMouseDown={onResizeStart}
          onPointerDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className="absolute bottom-0 inset-x-0 h-1.5 cursor-row-resize opacity-0 group-hover:opacity-100 bg-text-tertiary/30"
        /></Tooltip>
      )}
    </div>
  );
}

export default ManualBlockOverlay;
