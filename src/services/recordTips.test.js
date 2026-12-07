import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

vi.mock('./api', () => ({ recordTip: vi.fn() }));
import { recordTips } from './recordTips';

describe('recordTips (ZNLY-513): a lost tip is never reported as recorded', () => {
  it('all saved => no note', async () => {
    const record = vi.fn().mockResolvedValue({ error: null });
    expect(await recordTips({ bookingId: 'b1', tipSplits: [{ amount: 60, receivedBy: 'a' }, { amount: 40, receivedBy: 'b' }], record })).toBeNull();
    expect(record).toHaveBeenCalledTimes(2);
  });
  it('a failed split => true, plain note with only the lost amount, no raw error text', async () => {
    const record = vi.fn().mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: { message: 'new row violates row-level security policy for table "booking_tips"' } });
    const note = await recordTips({ bookingId: 'b1', tipSplits: [{ amount: 60, receivedBy: 'a' }, { amount: 40, receivedBy: 'b' }], record });
    expect(note).toMatch(/^Payment saved, but the tip of NPR 40 was not recorded\. Note it and tell your manager\.$/);
    expect(note).not.toMatch(/row-level|booking_tips/);
  });
  it('no tip => nothing called', async () => {
    const record = vi.fn();
    expect(await recordTips({ bookingId: 'b1', tipSplits: undefined, record })).toBeNull();
    expect(record).not.toHaveBeenCalled();
  });
});

// Guard: no file may call recordTip itself (a bare console.warn swallowed the failure in 12 places); everything goes through recordTips.
describe('no caller swallows a tip failure', () => {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  it('only recordTips.js and checkoutSubmit.js (as the injected default) touch recordTip', () => {
    const offenders = walk(path.resolve(__dirname, '..')).filter((f) => /\.(jsx?|tsx?)$/.test(f) && !/\.test\./.test(f)
      && !/services[\\/](api|recordTips|checkoutSubmit)\.js$/.test(f)
      && /\brecordTip\s*\(/.test(fs.readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
  it('no "[Tips] recordTip failed" warn-and-continue is left outside recordTips.js', () => {
    const offenders = walk(path.resolve(__dirname, '..')).filter((f) => /\.(jsx?)$/.test(f) && !/\.test\./.test(f) && !/recordTips\.js$/.test(f)
      && fs.readFileSync(f, 'utf8').includes('[Tips] recordTip failed'));
    expect(offenders).toEqual([]);
  });
});
