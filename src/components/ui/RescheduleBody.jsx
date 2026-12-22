import React from 'react';
import { rescheduleLinesFor } from '../../lib/movedBooking';

// ZNLY-807: the body of a "Customer rescheduled" item (Inbox row and bell row): line 1 `<customer> · <service>`, line 2 `<old> → <new>`.
// Line 2 wraps at the arrow (each half is nowrap) and is never cut off. `children` = the plain one-line body, used when the old time is not known.
const RescheduleBody = ({ row, className = '', headClassName = 'truncate', children }) => {
  const l = rescheduleLinesFor(row);
  if (!l) return children;
  return (
    <>
      <p className={`${className} ${headClassName}`}>{l.head}</p>
      <p className={className}><span className="whitespace-nowrap">{l.from} →</span> <span className="whitespace-nowrap">{l.to}</span></p>
    </>
  );
};

export default RescheduleBody;
