import { describe, it, expect, beforeEach, vi } from 'vitest';

// ZNLY-791 (migration 526): a combo save sends each step's service and its position; the per-step settings no longer exist.
const calls = [];
vi.mock('../lib/supabase', () => ({
  supabase: {
    rpc: async (fn, args) => { calls.push({ fn, args }); return { data: null, error: null }; },
    auth: { getSession: async () => ({ data: { session: { user: { id: 'u1' }, access_token: 't' } } }) },
    from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { id: 'u1', role: 'manager' }, error: null }) }) }) }),
  },
  default: {},
}));

import { setServiceComboComponents } from './api';
import { toComboState, newComboComponent } from '../utils/comboComponents';

beforeEach(() => { calls.length = 0; });

describe('setServiceComboComponents (ZNLY-791)', () => {
  it('sends the service and the array position, and nothing else per step', async () => {
    const loaded = [{ serviceId: 's2', displayOrder: 1, legacy: true }, { serviceId: 's1', displayOrder: 0 }];
    await setServiceComboComponents('combo', toComboState(loaded));
    expect(calls[0].fn).toBe('set_service_combo_components');
    expect(calls[0].args.p_components).toEqual([{ service_id: 's1', display_order: 0 }, { service_id: 's2', display_order: 1 }]);
  });
  it('a step added on the page is appended in order', async () => {
    await setServiceComboComponents('combo', [...toComboState([{ serviceId: 's1', displayOrder: 0 }]), newComboComponent('s3')]);
    expect(calls[0].args.p_components).toEqual([{ service_id: 's1', display_order: 0 }, { service_id: 's3', display_order: 1 }]);
  });
});
