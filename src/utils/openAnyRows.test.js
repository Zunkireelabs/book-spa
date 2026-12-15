import { describe, it, expect } from 'vitest';
import { visitService, openAnyRows, rejectedByExact } from './openAnyRows';

// ZNLY-748 F1 (CodeRabbit, PR #632): the exact "Any" day read must be asked about EVERY selected service, in order, not only the first.
describe('openAnyRows', () => {
  const s1 = { id: 's1', name: 'Swedish', duration_minutes: 30 };
  const s2 = { id: 's2', name: 'Foot', duration_minutes: 30 };

  it('sends every selected service of a multi-service visit, in pick order', () => {
    const svc = visitService([s1, s2], 60);
    expect(openAnyRows(svc, null)).toEqual([{ service_id: 's1' }, { service_id: 's2' }]);
  });

  it('puts the gender preference on every row', () => {
    expect(openAnyRows(visitService([s1, s2], 60), 'female')).toEqual([
      { service_id: 's1', gender_preference: 'female' }, { service_id: 's2', gender_preference: 'female' }]);
    expect(openAnyRows(visitService([s1], 30), 'any')).toEqual([{ service_id: 's1' }]);
  });

  it('a single service (the customer booking flow passes a plain service) sends that one row', () => {
    expect(openAnyRows({ id: 's9', durationMinutes: 45 }, 'male')).toEqual([{ service_id: 's9', gender_preference: 'male' }]);
  });

  it('the combined service keeps the summed duration for the slot maths', () => {
    const svc = visitService([s1, s2], 60);
    expect(svc).toMatchObject({ id: 's1', name: '2 services', durationMinutes: 60, duration_minutes: 60, serviceIds: ['s1', 's2'] });
    expect(visitService([], 0)).toBeNull();
  });
});

// CodeRabbit r2 (PR #632): the exact Any read can arrive after the customer picked a time from the half-hour estimate; a time it leaves out must not stay selected.
describe('rejectedByExact', () => {
  const byDate = { '2026-12-20': new Set(['09:00', '11:00']) };
  it('a selected time the exact read leaves out is rejected', () => {
    expect(rejectedByExact(byDate, '2026-12-20', '10:00')).toBe(true);
  });
  it('a selected time the exact read includes stays', () => {
    expect(rejectedByExact(byDate, '2026-12-20', '11:00')).toBe(false);
  });
  it('no answer yet for that day, or no time selected: nothing to clear', () => {
    expect(rejectedByExact(byDate, '2026-12-21', '10:00')).toBe(false);
    expect(rejectedByExact(byDate, '2026-12-20', '')).toBe(false);
    expect(rejectedByExact(undefined, '2026-12-20', '10:00')).toBe(false);
  });
  it('an exact answer with no open time rejects any selection that day', () => {
    expect(rejectedByExact({ '2026-12-20': new Set() }, '2026-12-20', '09:00')).toBe(true);
  });
});
