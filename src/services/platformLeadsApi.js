import { supabasePlatform } from 'lib/supabase';

const unwrap = ({ data, error }) => { if (error) throw error; return data; };

// Platform admin "New leads" (migration 537).
export const listLeads = () => supabasePlatform.rpc('platform_leads_list').then(unwrap);
export const createLead = (lead) => supabasePlatform.rpc('platform_lead_create', { p: lead }).then(unwrap);
export const updateLead = (id, { stage, note }) => supabasePlatform.rpc('platform_lead_update', { p_id: id, p_stage: stage ?? null, p_note: note ?? null }).then(unwrap);
