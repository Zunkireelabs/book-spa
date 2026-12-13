// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { MouseOnlyPointerSensor, FingerSensor, HOLD_CONSTRAINT, PICKED_CONSTRAINT } from './touchAwareSensor';

const el = (inside) => ({ closest: (sel) => (inside.some((i) => sel.includes(i)) ? {} : null) });
const run = (S, nativeEvent) => S.activators[0].handler({ nativeEvent }, { onActivation: () => {} });
const pointer = (pointerType) => ({ pointerType, isPrimary: true, button: 0 });
const touch = (target) => ({ target, touches: [{}] });
const PICKED = '[data-picked="true"]';
const CARD = '[data-booking-card]';

describe('sensors: who may start a drag', () => {
  it('a mouse drags; a finger is not the pointer sensor\'s business', () => {
    expect(run(MouseOnlyPointerSensor, pointer('mouse'))).toBe(true);
    expect(run(MouseOnlyPointerSensor, pointer('touch'))).toBe(false);
  });
  it('a finger on a card / block / "+N" row may start a drag; on the empty grid nothing starts (it scrolls)', () => {
    expect(run(FingerSensor, touch(el([CARD])))).toBe(true);
    expect(run(FingerSensor, touch(el(['[data-hold-drag]'])))).toBe(true);
    expect(run(FingerSensor, touch(el([])))).toBe(false);
  });
  it('a finger on an unpicked card needs the 250 ms hold; on the picked card 5 px and no hold', () => {
    const make = (target) => new FingerSensor({ event: { target, touches: [{ clientX: 0, clientY: 0 }] }, options: {}, active: 'a', activeNode: {}, context: { current: {} }, onStart() {}, onMove() {}, onEnd() {}, onCancel() {}, onAbort() {}, onPending() {} });
    expect(make(el([CARD])).props.options.activationConstraint).toEqual(HOLD_CONSTRAINT);
    expect(make(el([PICKED, CARD])).props.options.activationConstraint).toEqual(PICKED_CONSTRAINT);
  });
  it('ZNLY-707: only the left button starts a drag (the wheel click and right click do not)', () => {
    expect(run(MouseOnlyPointerSensor, { ...pointer('mouse'), button: 1 })).toBe(false);
    expect(run(MouseOnlyPointerSensor, { ...pointer('mouse'), button: 2 })).toBe(false);
  });
  it('ZNLY-707: the reorder lists and the calendar header use that sensor, not dnd-kit\'s MouseSensor (it also starts on the wheel click)', async () => {
    const { readFileSync } = await import('node:fs');
    const dir = 'src/pages/branch-manager-dashboard/components/'; // vitest runs from the repo root
    for (const f of ['calendar/CalendarGrid.jsx', 'MasterData/PriceTiersPanel.jsx', 'MasterData/TherapistManagementPanel.jsx']) {
      expect(readFileSync(dir + f, 'utf8')).not.toMatch(/useSensor\(MouseSensor/);
    }
  });
  it('(last: it stamps the pen clock) a pen drags with the mouse rule, and its touchstart (iOS / Chrome) never starts a second sensor', () => {
    expect(run(MouseOnlyPointerSensor, pointer('pen'))).toBe(true);
    expect(run(FingerSensor, touch(el([CARD])))).toBe(false); // right after the pen's pointerdown
  });
});
