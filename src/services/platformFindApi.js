import { supabasePlatform } from 'lib/supabase';

// Platform admin "Find customers" (migration 539).
const call = async (fn, args) => {
  const { data, error } = await supabasePlatform.rpc(fn, args);
  if (error) throw error;
  return data;
};
export const findHome = () => call('platform_prospects_home');
export const listProspects = (p) => call('platform_prospects_list', { p });
export const softwareLists = (country) => call('platform_prospects_software', { p_country: country });
export const mapProspects = () => call('platform_prospects_map');
export const getProspect = (id) => call('platform_prospect_get', { p_id: id });
export const updateProspect = (id, { status, channel, note }) => call('platform_prospect_update', { p_id: id, p_status: status ?? null, p_channel: channel ?? null, p_note: note ?? null });
export const moveToLeads = (id) => call('platform_prospect_to_lead', { p_id: id });
export const addCustomers = (brand, branches) => call('platform_prospects_add_customers', { p_brand: brand, p_branches: branches });
export const saveSoftware = (software, country, ids, names) => call('platform_prospects_set_software', { p_software: software, p_country: country, p_source_ids: ids, p_new: names });
export const startSearch = (kind, place, params) => call('platform_prospect_search', { p_kind: kind, p_place: place, p_params: params });
export const stopSearch = (id) => call('platform_prospect_search_stop', { p_id: id });
export const searchStatus = (id) => call('platform_prospect_run_status', { p_id: id ?? null });
