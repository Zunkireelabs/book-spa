import { describe, it, expect } from 'vitest';
import { clusterOverlapping, getOverlapLayout, grabOffset, timeFromPointerY } from './calendarLayout';

const b = (id, startTime, endTime) => ({ id, startTime, endTime });
describe('clusterOverlapping with the shortest drawn card (ZNLY-265c)', () => {
  const day = [b('rita', '10:00', '10:15'), b('puja1', '10:15', '10:30'), b('puja2', '10:30', '12:30')];
  it('strict times: back-to-back bookings are separate clusters (old behaviour, minMinutes 0)', () => {
    expect(clusterOverlapping(day).map((c) => c.length)).toEqual([1, 1, 1]);
  });
  it('a 24px minimum card (20 min at 72px/h) makes the three share one cluster, so they sit side by side', () => {
    const cl = clusterOverlapping(day, 20);
    expect(cl.map((c) => c.map((x) => x.id))).toEqual([['rita', 'puja1', 'puja2']]);
    expect(getOverlapLayout(3).cards.length).toBe(3);
  });
  it('far-apart bookings stay separate', () => {
    expect(clusterOverlapping([b('a', '09:00', '09:15'), b('b', '11:00', '11:15')], 20).length).toBe(2);
  });
  it('real overlaps still cluster', () => {
    expect(clusterOverlapping([b('a', '10:00', '11:00'), b('b', '10:30', '11:30')], 20).length).toBe(1);
  });
});

describe('grabOffset (ZNLY-666 R6: a zoomed grid has a fractional hour height)', () => {
  it('reads "57.6" as 57.6, not 57 (parseInt put the dropped time 5 min early)', () => {
    // card starts 3 h after open: top = 100 + 3 * 57.6 = 272.8; pointer at 300 -> grabbed 27.2 px down the card
    expect(grabOffset({ cursorY: 300, gridTop: 100, openHour: 9, hourHeight: '57.6', startTime: '12:00' })).toBeCloseTo(27.2, 5);
  });
  it('a whole hour height gives the same answer as before', () => {
    expect(grabOffset({ cursorY: 300, gridTop: 100, openHour: 9, hourHeight: '60', startTime: '12:30:00' })).toBeCloseTo(300 - (100 + 3.5 * 60), 5);
  });
});

describe('timeFromPointerY (ZNLY-666: nearest 5-min slot, finger drift keeps the time)', () => {
  // grid top 100, 72 px per hour (1.2 px per minute), open at 9: a card at 12:00 has its top at 100 + 3 * 72 = 316
  const at = (y) => timeFromPointerY({ pointerY: y, gridTop: 100, grabOffset: 0, hourHeight: 72, openHour: 9, step: 5 });
  it('a card dropped exactly where it started keeps its time', () => { expect(at(316)).toEqual({ hour: 12, minute: 0 }); });
  it('+2 px and -2 px of drift keep the time (the floor used to give 11:55 on -2 px)', () => {
    expect(at(318)).toEqual({ hour: 12, minute: 0 });
    expect(at(314)).toEqual({ hour: 12, minute: 0 });
  });
  it('half a slot (3 px) moves one slot, a whole slot moves one slot', () => {
    expect(at(316 + 3.1)).toEqual({ hour: 12, minute: 5 });
    expect(at(316 - 3.1)).toEqual({ hour: 11, minute: 55 });
    expect(at(316 + 6)).toEqual({ hour: 12, minute: 5 });
  });
  it('works on a fractional (zoomed) hour height and the grab offset', () => {
    expect(timeFromPointerY({ pointerY: 300, gridTop: 100, grabOffset: 27.2, hourHeight: 57.6, openHour: 9 })).toEqual({ hour: 12, minute: 0 });
  });
  it('above the first hour clamps to opening time', () => { expect(at(50)).toEqual({ hour: 9, minute: 0 }); });
});

describe('the label equals the saved time (ZNLY-666: hover label, drag label, click and drop share timeFromPointerY)', () => {
  // the hover label shows timeFromPointerY(pointer); the click / drop saves timeFromPointerY(pointer) with the same inputs
  const label = (y) => timeFromPointerY({ pointerY: y, gridTop: 100, hourHeight: 72, openHour: 9, step: 5 });
  const saved = (y) => timeFromPointerY({ pointerY: y, gridTop: 100, grabOffset: 0, hourHeight: 72, openHour: 9, step: 5 });
  it('at ±2 px of a slot line and mid-slot, label and saved time are the same', () => {
    for (const y of [316, 318, 314, 316 + 3, 316 + 3.1, 316 + 4.5, 316 - 3.1, 316 + 0.4]) expect(label(y)).toEqual(saved(y));
  });
  it('mid-slot: 1:03 reads 1:05 on the label and saves 1:05 (it no longer reads 1:00 and saves 1:05)', () => {
    // 1:03 after open 9:00 = 4 h 03 min = 243 min -> y = 100 + 243 * 1.2 = 391.6
    expect(label(391.6)).toEqual({ hour: 13, minute: 5 });
  });
});
