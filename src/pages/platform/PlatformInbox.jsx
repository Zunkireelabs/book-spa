// Platform admin inbox: every saved marketplace assistant chat, in the tenant Messages layout. The assistant answers,
// so there is no reply box; admins close and tag (migrations 535-536). List | chat | contact.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import SidePanel from 'components/ui/SidePanel';
import { TagGroup, Tag } from 'components/base/tag-group/tag-group';
import { Input } from 'components/base/input/input';
import { Avatar } from 'components/base/avatar/avatar';
import { RiMailLine, RiPhoneLine, RiWhatsappLine } from '@remixicon/react';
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

// A 10-digit Nepal mobile needs the country code for WhatsApp.
const waNumber = (phone) => phone.replace(/\D/g, '').replace(/^(9\d{9})$/, '977$1');
const HEAD = 'mb-2 text-caption-2-medium uppercase tracking-wide text-text-tertiary';
const LINK = 'flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-border-button-default bg-background-primary-default px-3 py-1.5 text-body-medium text-text-primary hover:bg-background-primary-hover';

function Contact({ chat, busy, onSave }) {
  const [draft, setDraft] = useState('');
  const add = () => {
    const t = draft.trim().toLowerCase();
    setDraft('');
    if (t && !chat.tags.includes(t)) onSave({ tags: [...chat.tags, t] });
  };
  return (
    <div className="flex min-h-full flex-col divide-y divide-separator-border px-2">
      <div className="flex flex-col items-center pb-4 pt-3 text-center">
        <Avatar size="lg" color="neutral" initials={chat.name ? chat.name.split(' ').slice(0, 2).map((w) => w[0]).join('') : 'V'} />
        <p className="mt-2 max-w-full truncate text-title-3-medium text-text-primary">{chat.name || 'Visitor'}</p>
        <p className="text-caption-1-regular text-text-tertiary">{chat.phone || 'Marketplace visitor'}</p>
        {(chat.phone || chat.email) && <div className="mt-3 flex w-full gap-2">
          {chat.phone && <a className={LINK} href={`tel:${chat.phone}`}><RiPhoneLine className="size-4" aria-hidden />Call</a>}
          {chat.phone && <a className={LINK} href={`https://wa.me/${waNumber(chat.phone)}`} target="_blank" rel="noreferrer"><RiWhatsappLine className="size-4" aria-hidden />WhatsApp</a>}
          {chat.email && <a className={LINK} href={`mailto:${chat.email}`}><RiMailLine className="size-4" aria-hidden />Email</a>}
        </div>}
      </div>
      {chat.first_question && <section className="py-4">
        <h3 className={HEAD}>First asked</h3>
        <p className="break-words rounded-2xl bg-background-secondary-default px-3 py-2 text-body-regular text-text-primary">{chat.first_question}</p>
      </section>}
      <section className="py-4">
        <h3 className={HEAD}>Details</h3>
        <dl className="flex flex-col gap-2">
          {[['Email', chat.email], ['Sent to', chat.businesses.map((b) => b.name).join(', ')], ['Started', fmtNepal(chat.started_at)], ['Last message', fmtNepal(chat.last_at)], ['Questions', chat.exchanges]].filter(([, value]) => value).map(([label, value]) => (
            <div key={label} className="flex justify-between gap-3">
              <dt className="shrink-0 text-body-regular text-text-tertiary">{label}</dt>
              <dd className="min-w-0 break-words text-right text-body-regular text-text-primary">{value}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="border-b-0! py-4">
        <h3 className={HEAD}>Tags</h3>
        <div className="flex flex-col gap-2">
          <TagGroup aria-label="Tags" items={chat.tags.map((t) => ({ id: t, name: t }))} size="small" emptyState="No tags yet"
            onRemove={busy ? undefined : (keys) => onSave({ tags: chat.tags.filter((t) => !keys.has(t)) })}>
            {(t) => <Tag>{t.name}</Tag>}
          </TagGroup>
          <Input size="small" aria-label="Add a tag" placeholder="Add a tag and press Enter" value={draft} onChange={setDraft} isDisabled={busy || chat.tags.length >= 10} maxLength={30}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
        </div>
      </section>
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
