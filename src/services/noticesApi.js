import { supabase, supabasePlatform } from 'lib/supabase';

const unwrap = ({ data, error }) => { if (error) throw error; return data; };
const COLS = 'id, message, tone, emoji, link_url, link_label, starts_at, ends_at, org_ids, created_at';

// Staff side (ZNLY-466). RLS returns only the notices that are live now and aimed at the user's tenant.
export const listLiveNotices = () => supabase.from('platform_notices').select(COLS).then(unwrap);
export const listMyDismissals = () => supabase.from('platform_notice_dismissals').select('notice_id').then(unwrap);
export const dismissNotice = (noticeId, userId) =>
  supabase.from('platform_notice_dismissals').insert({ notice_id: noticeId, user_id: userId })
    .then(({ error }) => { if (error && error.code !== '23505') throw error; }); // already dismissed (another device): fine

// Platform admin side (the /platform pages use the separate platform client).
export const listAllNotices = () => supabasePlatform.from('platform_notices').select(COLS).order('starts_at', { ascending: false }).then(unwrap);
export const listOrgs = () => supabasePlatform.rpc('platform_list_orgs').then(unwrap);
export const createNotice = (row) => supabasePlatform.from('platform_notices').insert(row).then(unwrap);
export const updateNotice = (id, row) => supabasePlatform.from('platform_notices').update(row).eq('id', id).then(unwrap);
export const endNoticeNow = (id) => updateNotice(id, { ends_at: new Date().toISOString() });
export const removeNotice = (id) => supabasePlatform.from('platform_notices').delete().eq('id', id).then(unwrap);
