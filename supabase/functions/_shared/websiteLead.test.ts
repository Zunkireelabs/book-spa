import { describe, it, expect, vi } from 'vitest';
import { handleWebsiteLead } from './websiteLead';

const SECRET = 'test-secret';
const post = (body: string, auth = `Bearer ${SECRET}`) => new Request('http://fn/website-lead', { method: 'POST', headers: { Authorization: auth }, body });
const ok = () => vi.fn().mockResolvedValue({ error: null });
const lead = JSON.stringify({ form: 'demo', full_name: 'A' });

describe('website lead intake', () => {
  it('saves a lead sent by the website server', async () => {
    const submit = ok();
    expect((await handleWebsiteLead(post(lead), submit, SECRET)).status).toBe(200);
    expect(submit).toHaveBeenCalledWith('demo', { form: 'demo', full_name: 'A' });
  });
  it('refuses a wrong secret, bad bodies and oversized ones without saving', async () => {
    const submit = ok();
    const status = async (r: Request) => (await handleWebsiteLead(r, submit, SECRET)).status;
    expect(await status(post(lead, 'Bearer nope'))).toBe(401);
    expect(await status(post('not json'))).toBe(400);
    expect(await status(post('{"form":"other"}'))).toBe(400);
    expect(await status(post('x'.repeat(10001)))).toBe(413);
    expect(submit).not.toHaveBeenCalled();
  });
  it('turns the database answers into statuses', async () => {
    const status = async (error: { message: string; code?: string }) => (await handleWebsiteLead(post(lead), vi.fn().mockResolvedValue({ error }), SECRET)).status;
    expect(await status({ message: 'BUSY' })).toBe(429);
    expect(await status({ message: 'check violation', code: '23514' })).toBe(400);
    expect(await status({ message: 'boom' })).toBe(500);
  });
});
