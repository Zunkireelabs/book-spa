import { PointerSensor, TouchSensor } from '@dnd-kit/core';

// ZNLY-666: one rule for every drag: a mouse drags as it always did; a finger never starts a drag by swiping.
//  - mouse: PointerSensor, 5 px (fingers and the pen are ignored here; FingerSensor owns them).
//  - FingerSensor: on a booking card (or a block / "+N" row, data-hold-drag) the finger HOLDS 250 ms, then drags in the same movement
//    (the card is picked = move mode when the drag starts); a move before 250 ms is a scroll. On the PICKED card (data-picked, touch-action
//    none) it drags after 5 px with no hold. One class, because dnd-kit keeps only one onTouchStart handler per draggable.
export const inPicked = (target) => !!target?.closest?.('[data-picked="true"]');
const touchable = (target) => !!target?.closest?.('[data-booking-card],[data-hold-drag]');

const pointerDown = PointerSensor.activators[0];
export class MouseOnlyPointerSensor extends PointerSensor {
  static activators = [{
    eventName: 'onPointerDown',
    handler: (event, options) => (event.nativeEvent.pointerType !== 'mouse' ? false : pointerDown.handler(event, options)), // a pen follows the finger rule (iOS sends it as touch)
  }];
}

export const HOLD_MS = 250;
export const HOLD_CONSTRAINT = { delay: HOLD_MS, tolerance: 8 };
export const PICKED_CONSTRAINT = { distance: 5 };

const touchStart = TouchSensor.activators[0];
export class FingerSensor extends TouchSensor {
  static activators = [{
    eventName: 'onTouchStart',
    handler: (event, options) => (touchable(event.nativeEvent.target) ? touchStart.handler(event, options) : false),
  }];

  constructor(props) {
    super({ ...props, options: { ...props.options, activationConstraint: inPicked(props.event?.target) ? PICKED_CONSTRAINT : HOLD_CONSTRAINT } });
  }
}
