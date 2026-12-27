import { describe, it, expect, vi } from 'vitest';

// Fitness: class types (services.is_class) never reach a picker; only the settings page asks for them.
const rows = [{ id: 's1', name: 'Private', is_active: true }, { id: 'cls', name: 'Mat Pilates', is_active: true }];
const chain = (table) => {
  const q = { filters: {} };
  const api = new Proxy({}, {
    get: (_, m) => {
      if (m === 'then') {
        let data = [];
        if (table === 'services_with_offer_pricing') data = rows;
        if (table === 'services' && q.filters.is_class === true) data = [{ id: 'cls' }];
        return (res) => res({ data, error: null });
      }
      if (m === 'single') return async () => ({ data: { id: 'u1', role: 'manager', org_id: 'o', branch_id: 'B1' }, error: null });
      return (...args) => { if (m === 'eq') q.filters[args[0]] = args[1]; return api; };
    },
  });
  return api;
};
vi.mock('../lib/supabase', () => ({
  supabase: { from: (t) => chain(t), auth: { getSession: async () => ({ data: { session: { user: { id: 'u1' }, access_token: 't' } } }) } },
  default: {},
}));

import { fetchServices, fetchServicesForManagement } from './api';

describe('class types and the service readers', () => {
  it('booking pickers leave them out', async () => {
    const { data, error } = await fetchServices('B1');
    expect(error).toBeNull();
    expect(data.map((s) => s.id)).toEqual(['s1']);
  });
  it('package / membership / campaign pickers leave them out; the settings page includes and marks them', async () => {
    expect((await fetchServicesForManagement()).data.map((s) => s.id)).toEqual(['s1']);
    const all = (await fetchServicesForManagement({ includeClasses: true })).data;
    expect(all.map((s) => [s.id, !!s.is_class])).toEqual([['s1', false], ['cls', true]]);
  });
});
