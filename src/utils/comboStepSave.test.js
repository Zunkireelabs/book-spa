import { describe, it, expect } from 'vitest';
import { changedSteps, saveSteps } from './comboStepSave';

const steps = [
  { id: 'a', therapist_id: 't1', room_id: 'r1', start_time: '10:00:00', service: { name: 'Foot' } },
  { id: 'b', therapist_id: null, room_id: null, start_time: '10:30:00', service: { name: 'Back' } },
];
const CLASH = { code: 'THERAPIST_CONFLICT', message: 'Busy.' };

describe('changedSteps (ZNLY-791)', () => {
  it('skips steps with no pick and picks equal to what is saved', () => {
    expect(changedSteps(steps, {})).toEqual([]);
    expect(changedSteps(steps, { a: { therapistId: 't1', roomId: 'r1', start: '10:00' } })).toEqual([]);
  });
  it('sends only the keys that changed', () => {
    expect(changedSteps(steps, { b: { therapistId: 't2', roomId: '', start: '10:30' } })).toEqual([
      { itemId: 'b', name: 'Back', therapistId: 't2' },
    ]);
    expect(changedSteps(steps, { a: { therapistId: '', roomId: 'r1', start: '11:00' } })).toEqual([
      { itemId: 'a', name: 'Foot', therapistId: null, startTime: '11:00' },
    ]);
  });
});

describe('saveSteps (ZNLY-791)', () => {
  it('saves everything when nothing clashes', async () => {
    const r = await saveSteps([{ itemId: 'a' }, { itemId: 'b' }], async () => ({ error: null }));
    expect(r).toEqual({ saved: ['a', 'b'], error: null, failed: null });
  });

  it('a clashing step saves after the one that frees its slot', async () => {
    let freed = false;
    const save = async (s) => {
      if (s.itemId === 'a') return freed ? { error: null } : { error: CLASH };
      freed = true; return { error: null };
    };
    const r = await saveSteps([{ itemId: 'a', name: 'A' }, { itemId: 'b', name: 'B' }], save);
    expect(r.saved).toEqual(['b', 'a']);
    expect(r.error).toBeNull();
  });

  it('a swap stops, names the stuck step and keeps what saved', async () => {
    const save = async (s) => (s.itemId === 'c' ? { error: null } : { error: CLASH });
    const r = await saveSteps([{ itemId: 'a', name: 'A' }, { itemId: 'b', name: 'B' }, { itemId: 'c', name: 'C' }], save);
    expect(r.saved).toEqual(['c']);
    expect(r.failed.name).toBe('B');
    expect(r.error.message).toMatch(/move one of them by dragging/);
  });

  it('one stuck step does not claim a swap (the clash may be another booking)', async () => {
    const r = await saveSteps([{ itemId: 'a', name: 'A' }], async () => ({ error: CLASH }));
    expect(r.error.message).toBe('Busy.');
    expect(r.failed.name).toBe('A');
  });

  it.each([
    ['paid', { code: 'BOOKING_PAID', message: 'Paid.' }],
    ['cancelled prompt', { code: 'THERAPIST_CONFLICT', cancelled: true, message: 'x' }],
    ['overridable', { code: 'THERAPIST_CONFLICT', overridable: true, message: 'x' }],
  ])('a %s refusal stops at once', async (_n, err) => {
    const seen = [];
    const r = await saveSteps([{ itemId: 'a', name: 'A' }, { itemId: 'b', name: 'B' }], async (s) => { seen.push(s.itemId); return { error: err }; });
    expect(seen).toEqual(['a']);
    expect(r.error).toBe(err);
    expect(r.failed.name).toBe('A');
  });
});
