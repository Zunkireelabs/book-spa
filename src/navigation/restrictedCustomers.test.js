// ZNLY-495: Customers is hidden for restricted logins in the nav, the palette and the view guard (the RPC returns {} for them as the backstop).
import { describe, it, expect } from 'vitest';
import { getNav } from './navRegistry';
import { canOpenView } from './viewAccess';
import { buildPages, searchCustomerRows } from '../components/CommandPalette/sources';

const ids = (nav) => nav.sections.flatMap((s) => s.items).map((i) => i.id);
const base = { role: 'admin', isOverall: false, staffLabelPlural: 'Staff', productLabel: 'Products', roleAccess: undefined };

describe('Customers for restricted logins', () => {
  it('nav: shown to an unrestricted admin, hidden when restricted', () => {
    expect(ids(getNav({ ...base, restricted: false }))).toContain('customers');
    expect(ids(getNav({ ...base, restricted: true }))).not.toContain('customers');
  });
  it('view guard: ?view=customers is blocked when restricted, open otherwise; other views unaffected', () => {
    expect(canOpenView('admin', 'customers', undefined, true)).toBe(false);
    expect(canOpenView('admin', 'customers', undefined, false)).toBe(true);
    expect(canOpenView('admin', 'customers', undefined)).toBe(true);
    expect(canOpenView('admin', 'bookings', undefined, true)).toBe(true);
  });
  it('palette: no Customers page and no customer search for a restricted login', async () => {
    const ctx = { ...base, basePath: '/o/dashboard', branchId: 'b1' };
    expect(buildPages({ ...ctx, restricted: false }).some((p) => p.view === 'customers')).toBe(true);
    expect(buildPages({ ...ctx, restricted: true }).some((p) => p.view === 'customers')).toBe(false);
    expect(await searchCustomerRows('ab', { ...ctx, restricted: true })).toEqual([]);
  });
});
