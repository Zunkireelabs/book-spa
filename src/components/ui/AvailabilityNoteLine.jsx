import React from 'react';
import Icon from '../AppIcon';

// The one-line notice (amber icon) on an existing booking the staff-availability rule would now refuse, e.g. "In a block 11:00–12:00 · booking kept".
// Text comes from availabilityShading#outsideNote; shown in the calendar hover card and the side panel's Details tab.
const AvailabilityNoteLine = ({ note, className = '' }) => {
  if (!note) return null;
  return (
    <div data-testid="availability-note" className={`flex items-start gap-2 text-caption-1-medium text-text-secondary ${className}`}>
      <Icon name="AlertTriangle" size={14} className="mt-px shrink-0 text-warning" />
      <span>{note}</span>
    </div>
  );
};

export default AvailabilityNoteLine;
