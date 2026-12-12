import { describe, it, expect } from 'vitest';
import { TouchAwarePointerSensor, HoldTouchSensor } from './touchAwareSensor';

const pointer = (pointerType, target) => ({ nativeEvent: { pointerType, target, isPrimary: true, button: 0 } });
const el = (inside) => ({ closest: (sel) => (inside.includes(sel) ? {} : null) });
const run = (S, ev) => S.activators[0].handler(ev, { onActivation: () => {} });

describe('TouchAwarePointerSensor', () => {
  it('a mouse always drags', () => { expect(run(TouchAwarePointerSensor, pointer('mouse', el([])))).toBe(true); });
  it('a finger on an unpicked card does not drag (the browser scrolls)', () => { expect(run(TouchAwarePointerSensor, pointer('touch', el([])))).toBe(false); });
  it('a finger on the picked card drags', () => { expect(run(TouchAwarePointerSensor, pointer('touch', el(['[data-picked="true"]'])))).toBe(true); });
});

describe('HoldTouchSensor', () => {
  const touch = (target) => ({ nativeEvent: { target, touches: [{}] } });
  it('only starts on a hold-to-drag item', () => {
    expect(run(HoldTouchSensor, touch(el([])))).toBe(false);
    expect(run(HoldTouchSensor, touch(el(['[data-hold-drag]'])))).toBe(true);
  });
});
