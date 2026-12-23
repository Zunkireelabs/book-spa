import { supabasePlatform } from 'lib/supabase';

const unwrap = ({ data, error }) => { if (error) throw error; return data; };
const ERRORS = { NOT_FOUND: 'That chat is no longer kept.', BAD_TAGS: 'Up to 10 tags, each up to 30 characters.' };

// Platform admin (ZNLY-812, migrations 535-536): every marketplace assistant chat. The AI answers; admins close and tag.
export const listAssistantChats = ({ from, to, search, withDetails, orgId, status, tag }) => supabasePlatform.rpc('platform_assistant_chats', {
  p_from: from, p_to: to, p_search: search || null, p_with_details: !!withDetails, p_org_id: orgId || null,
  p_status: status || null, p_tag: tag || null,
}).then(unwrap);

export const listAssistantThread = (chatId) => supabasePlatform.from('platform_assistant_exchanges')
  .select('id, question, answer, created_at, org_id').eq('chat_id', chatId).order('id').limit(200).then(unwrap);

// closed: true / false / undefined (leave); tags: the whole list, or undefined (leave).
export const updateAssistantChat = (chatId, { closed, tags }) => supabasePlatform.rpc('platform_assistant_chat_update', {
  p_chat_id: chatId, p_closed: closed ?? null, p_tags: tags ?? null,
}).then(unwrap).then((r) => { if (!r?.success) throw new Error(ERRORS[r?.error_code] || 'Could not update the chat.'); });

// Calls onChange on any new message or status change; returns the unsubscribe.
export const watchAssistantChats = (onChange) => {
  const ch = supabasePlatform.channel('platform-assistant-chats')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'platform_assistant_exchanges' }, onChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'platform_assistant_chat_state' }, onChange)
    .subscribe();
  return () => { supabasePlatform.removeChannel(ch); };
};
