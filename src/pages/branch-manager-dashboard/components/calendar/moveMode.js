import { createContext } from 'react';

// ZNLY-666: touch "move mode". The calendar grid and its cards read this (a card was held = picked).
// pickedKey = the card's drag id; pick = start a pick (unused by cards now: the drag start picks); ghost = the faded copy at the original
// spot (or null); hasDraft = the picked card has been moved and waits for Confirm; notify = toast for a refused pick.
export const MoveModeContext = createContext({ pickedKey: null, heldKey: null, ghost: null, hasDraft: false, notify: null });

// The end grip ("make longer", ZNLY-407): on a touch screen only the picked card shows it, and not once it has a draft move (the length
// would be edited under a pending move). A mouse / laptop keeps it as before.
export const showEndGrip = ({ extendEnabled, isPicked, hasDraft, phone, coarse }) => !!extendEnabled && (isPicked ? !hasDraft : (!phone && !coarse));

// ZNLY-666 R6 (P2a): after a cross-column drop the held card is drawn in its NEW column, so its drag id changes (booking__newColumn[__cN]).
// The picked state must follow it, or the card loses data-picked and cannot be dragged again without a new hold.
export const movedCardKey = (pickedKey, bookingId, targetColId) => (pickedKey && targetColId != null
  ? `${bookingId}__${targetColId}${/(__c\d+)$/.exec(pickedKey)?.[1] ?? ''}`
  : null);
