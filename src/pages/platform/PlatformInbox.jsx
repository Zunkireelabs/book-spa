// Platform admin inbox: every saved marketplace assistant chat, in the tenant Messages layout. The assistant answers,
// so there is no reply box; admins close and tag (migrations 535-536). List | chat | contact.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import SidePanel from 'components/ui/SidePanel';
import { TagGroup, Tag } from 'components/base/tag-group/tag-group';
import { Input } from 'components/base/input/input';
import { Button } from 'components/base/buttons/button';
import { listAssistantChats, listAssistantThread, updateAssistantChat, watchAssistantChats } from 'services/assistantChatsApi';
import { nepalToday } from 'utils/nepalTime';
import { fmtNepal } from 'lib/notices';
import { Thread } from './inbox/MessagesParts';
import { MessagesList } from './inbox/MessagesList';

const toRow = (c) => ({ id: c.chat_id, channel: 'marketplace', name: c.name || 'Visitor', customer_id: null, status: c.status, unread_count: 0,
  last_message_at: c.last_at, last_body: c.first_question, came_from: 'assistant-chat', assignee_name: null });
const toMessages = (x) => [
  { id: `${x.id}-q`, direction: 'in', body: x.question, status: 'received', created_at: x.created_at },
  { id: `${x.id}-a`, direction: 'out', body: x.answer, status: 'sent', created_at: x.created_at },
];

function Contact({ chat, busy, onSave }) {
  const [draft, setDraft] = useState('');
  const add = () => {
    const t = draft.trim().toLowerCase();
    setDraft('');
    if (t && !chat.tags.includes(t)) onSave({ tags: [...chat.tags, t] });
  };
  return (
    <div className="flex min-h-full flex-col gap-2">
      <dl className="flex flex-col divide-y divide-separator-border rounded-2xl border border-separator-border px-3.5">
        {[['Name', chat.name], ['Phone', chat.phone], ['Email', chat.email], ['Sent to', chat.businesses.map((b) => b.name).join(', ')], ['Started', fmtNepal(chat.started_at)]].map(([label, value]) => (
          <div key={label} className="py-2.5">
            <dt className="text-caption-1-regular text-text-tertiary">{label}</dt>
            <dd className="break-words text-body-regular text-text-primary">{value || '—'}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-col gap-2 rounded-2xl border border-separator-border p-3.5">
        <TagGroup label="Tags" items={chat.tags.map((t) => ({ id: t, name: t }))} size="small" emptyState="No tags"
          onRemove={busy ? undefined : (keys) => onSave({ tags: chat.tags.filter((t) => !keys.has(t)) })}>
          {(t) => <Tag>{t.name}</Tag>}
        </TagGroup>
        <Input size="small" aria-label="Add a tag" placeholder="Add a tag and press Enter" value={draft} onChange={setDraft} isDisabled={busy || chat.tags.length >= 10} maxLength={30}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
      </div>
      <Button className="mt-auto w-full" variant="secondary" size="small" isDisabled={busy} onClick={() => onSave({ closed: chat.status !== 'closed' })}>
        {chat.status === 'closed' ? 'Reopen conversation' : 'Close conversation'}
      </Button>
    </div>
  );
}

export default function PlatformInbox() {
  const [filters, setFilters] = useState({ status: 'open', channel: 'all', search: '' });
  const [chats, setChats] = useState(null);
  const [on, setOn] = useState(null);
  const [messages, setMessages] = useState(null);
  const [details, setDetails] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [beat, setBeat] = useState(0);
  const seq = useRef(0);

  useEffect(() => {
    let t;
    const stop = watchAssistantChats(() => { clearTimeout(t); t = setTimeout(() => setBeat((b) => b + 1), 400); });
    return () => { clearTimeout(t); stop(); };
  }, []);

  // Old rows stay while reloading; the last request wins. Chats are kept 90 days, so this range is all of them.
  const load = useCallback(() => {
    const n = ++seq.current;
    listAssistantChats({ from: '2026-01-01', to: nepalToday(), search: filters.search.trim(), status: filters.status === 'all' ? null : filters.status })
      .then((d) => { if (n === seq.current) { setChats(d.rows); setError(''); } })
      .catch((e) => { if (n === seq.current) setError(e.message || 'Could not load the chats.'); });
  }, [filters.search, filters.status]);
  useEffect(() => { const t = setTimeout(load, filters.search ? 300 : 0); return () => clearTimeout(t); }, [load, beat, filters.search]);

  const active = chats?.find((c) => c.chat_id === on) || chats?.[0] || null;
  const activeId = active?.chat_id;
  useEffect(() => { setMessages(null); }, [activeId]);
  useEffect(() => {
    if (!activeId) return undefined;
    let alive = true;
    listAssistantThread(activeId).then((r) => alive && setMessages(r.flatMap(toMessages))).catch((e) => alive && setError(e.message || 'Could not load the chat.'));
    return () => { alive = false; };
  }, [activeId, beat]);

  const save = async (patch) => {
    setBusy(true); setError('');
    try { await updateAssistantChat(activeId, patch); if (patch.closed !== undefined) setOn(null); } catch (e) { setError(e.message || 'Could not update the chat.'); }
    setBusy(false);
    setBeat((b) => b + 1);
  };
  const contact = active && <Contact key={activeId} chat={active} busy={busy} onSave={save} />;

  return (
    <>
      {error && <p role="alert" className="text-body-regular text-text-error-primary">{error}</p>}
      <div className="flex min-h-0 flex-1 gap-4">
        <MessagesList rows={chats && chats.map(toRow)} on={activeId} onPick={setOn} filters={filters} setFilters={setFilters} className={on ? 'max-lg:hidden' : ''} />
        <div className={`flex min-w-0 flex-1 gap-4 ${on ? '' : 'max-lg:hidden'}`}>
          {active ? (
            <>
              <Thread key={activeId} c={toRow(active)} messages={messages} onReply={async () => false} onToggleStatus={() => save({ closed: active.status !== 'closed' })} onBack={() => setOn(null)} onDetails={() => setDetails(true)} />
              <aside className="hidden w-[320px] shrink-0 flex-col overflow-y-auto rounded-[20px] border border-separator-border p-2.5 xl:flex">{contact}</aside>
              <SidePanel isOpen={details} title="Contact" onClose={() => setDetails(false)}><div className="p-3">{contact}</div></SidePanel>
            </>
          ) : chats && <p className="m-auto max-w-sm text-center text-body-regular text-text-secondary">Chats with the marketplace assistant show up here.</p>}
        </div>
      </div>
    </>
  );
}
