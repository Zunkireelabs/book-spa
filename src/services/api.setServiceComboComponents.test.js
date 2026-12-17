import { describe, it, expect, beforeEach, vi } from 'vitest';

// ZNLY-791: a save of a combo (the page shows no timing / staff / room toggles any more) sends each step's stored defaults unchanged.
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

describe('setServiceComboComponents round trip (ZNLY-791)', () => {
  it('writes back concurrent / different staff / different room exactly as loaded', async () => {
    const loaded = [{ serviceId: 's1', defaultTiming: 'concurrent', defaultSameStaff: false, defaultSameRoom: false }, { serviceId: 's2', defaultTiming: 'sequential', defaultSameStaff: true, defaultSameRoom: true }];
    await setServiceComboComponents('combo', toComboState(loaded));
    expect(calls[0].fn).toBe('set_service_combo_components');
    expect(calls[0].args.p_components).toEqual([
      { service_id: 's1', display_order: 0, default_timing: 'concurrent', default_same_staff: false, default_same_room: false },
      { service_id: 's2', display_order: 1, default_timing: 'sequential', default_same_staff: true, default_same_room: true },
    ]);
  });
  it('a step added on the page is written with the defaults', async () => {
    await setServiceComboComponents('combo', [newComboComponent('s3')]);
    expect(calls[0].args.p_components).toEqual([{ service_id: 's3', display_order: 0, default_timing: 'sequential', default_same_staff: true, default_same_room: true }]);
  });
});
