import { createContext } from 'react';

// ZNLY-666: touch "move mode". The calendar grid and its cards read this (a card was held = picked).
// pickedKey = the card's drag id; pick = start a pick (unused by cards now: the drag start picks); ghost = the faded copy at the original
// spot (or null); hasDraft = the picked card has been moved and waits for Confirm; notify = toast for a refused pick.
export const MoveModeContext = createContext({ pickedKey: null, ghost: null, hasDraft: false, notify: null });

// The end grip ("make longer", ZNLY-407): on a touch screen only the picked card shows it, and not once it has a draft move (the length
// would be edited under a pending move). A mouse / laptop keeps it as before.
export const showEndGrip = ({ extendEnabled, isPicked, hasDraft, phone, coarse }) => !!extendEnabled && (isPicked ? !hasDraft : (!phone && !coarse));
