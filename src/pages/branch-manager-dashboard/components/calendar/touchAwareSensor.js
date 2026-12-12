import { PointerSensor, TouchSensor } from '@dnd-kit/core';

// ZNLY-666: one rule for every drag: a mouse drags as it always did; a finger never starts a drag by swiping.
// Bookings: a finger drags only the card that was long-pressed ("picked", data-picked). Blocks / "+N" rows / reorder lists:
// a finger holds 250 ms, then drags (data-hold-drag). Anything else returns false so the browser scrolls.
const fingerOn = (e) => e.pointerType === 'touch';
export const inPicked = (target) => !!target?.closest?.('[data-picked="true"]');

const pointerDown = PointerSensor.activators[0];
export class TouchAwarePointerSensor extends PointerSensor {
  static activators = [{
    eventName: 'onPointerDown',
    handler: (event, options) => (fingerOn(event.nativeEvent) && !inPicked(event.nativeEvent.target) ? false : pointerDown.handler(event, options)),
  }];
}

const touchStart = TouchSensor.activators[0];
export class HoldTouchSensor extends TouchSensor {
  static activators = [{
    eventName: 'onTouchStart',
    handler: (event, options) => (event.nativeEvent.target?.closest?.('[data-hold-drag]') ? touchStart.handler(event, options) : false),
  }];
}

export const HOLD_MS = 250;
export const HOLD_CONSTRAINT = { delay: HOLD_MS, tolerance: 5 };
