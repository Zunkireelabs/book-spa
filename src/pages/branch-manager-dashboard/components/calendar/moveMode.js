import { createContext } from 'react';

// ZNLY-666: touch "move mode". The calendar grid and its cards read this (a card was long-pressed = picked).
// pickedKey = the card's drag id; pick(booking, cardKey) starts it; ghost = the faded copy at the original spot (or null).
export const MoveModeContext = createContext({ pickedKey: null, pick: null, ghost: null });
