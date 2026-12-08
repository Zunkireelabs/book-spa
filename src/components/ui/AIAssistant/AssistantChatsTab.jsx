import React, { useEffect, useState } from 'react';
import Icon from '../../AppIcon';
import { useAIAssistant } from 'contexts/AIAssistantContext';
import { listAssistantChats } from 'services/api';

// The sidebar's Assistant tab (mockup 1B, ZNLY-580): search chats, New chat, then past chats under Today / This week / Earlier.
// Rows reuse the sidebar row look (components/application/dashboard NavItem); the open chat is the selected row.

const DAY = 864e5;
export const chatGroup = (iso, now = Date.now()) => {
  const startOfToday = new Date(now); startOfToday.setHours(0, 0, 0, 0);
  const t = new Date(iso).getTime();
  if (t >= startOfToday.getTime()) return 'Today';
  return now - t < 7 * DAY ? 'This week' : 'Earlier';
};
export const chatAge = (iso, now = Date.now()) => {
  const m = Math.floor((now - new Date(iso).getTime()) / 60000);
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h`;
  return `${Math.floor(m / 1440)}d`;
};

const rowCls = 'flex w-full items-center gap-2 rounded-2lg p-2 text-body-medium text-start';

const AssistantChatsTab = () => {
  const { isOpen, chatId, savedAt, newChat, openChat } = useAIAssistant();
  const [search, setSearch] = useState('');
  const [chats, setChats] = useState(null); // null until the first read

  // Debounced search, last request wins; re-read after a chat is saved.
  useEffect(() => {
    let live = true;
    const t = setTimeout(async () => {
      const { data } = await listAssistantChats({ search });
      if (live && data) setChats(data);
    }, search ? 250 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [search, savedAt]);

  const now = Date.now();
  return (
    <div className="flex w-full flex-col gap-1">
      <label className="mb-2 flex w-full items-center gap-2 rounded-full bg-background-tertiary-default p-2 focus-within:ring-2 focus-within:ring-inset focus-within:ring-border-button-active">
        <Icon name="Search" size={20} className="shrink-0 text-foreground-icon-secondary" />
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search chats"
          aria-label="Search chats"
          className="min-w-0 flex-1 bg-transparent text-body-medium text-text-primary outline-none placeholder:text-text-secondary"
        />
      </label>

      <button type="button" onClick={newChat} className={`${rowCls} font-medium text-text-primary hover:bg-background-secondary-hover`}>
        <span className="flex size-5 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
          <Icon name="Plus" size={14} strokeWidth={2.2} />
        </span>
        New chat
      </button>

      {chats?.length === 0 && (
        <p className="px-2 py-3 text-body-regular text-text-tertiary">{search ? 'No chats match' : 'No saved chats yet'}</p>
      )}
      {chats?.map((c, i) => {
        const group = chatGroup(c.updated_at, now);
        const selected = isOpen && c.id === chatId;
        return (
          <React.Fragment key={c.id}>
            {(i === 0 || group !== chatGroup(chats[i - 1].updated_at, now)) && (
              <p className="mt-3 px-2 pb-0.5 text-[11px] font-medium uppercase tracking-wide whitespace-nowrap text-text-tertiary">{group}</p>
            )}
            <button
              type="button"
              onClick={() => openChat(c.id)}
              aria-current={selected ? 'true' : undefined}
              className={`${rowCls} ${selected ? 'bg-linear-to-b from-accent-500 to-accent-600 shadow-nav-selected text-white' : 'text-text-secondary hover:bg-background-secondary-hover'}`}
            >
              <Icon name="MessageCircle" size={20} className={`shrink-0 ${selected ? 'text-white' : 'text-foreground-icon-secondary'}`} />
              <span className="min-w-0 flex-1 truncate">{c.title}</span>
              <span className={`shrink-0 text-[11px] ${selected ? 'text-white/75' : 'text-text-tertiary'}`}>{chatAge(c.updated_at, now)}</span>
            </button>
          </React.Fragment>
        );
      })}
    </div>
  );
};

export default AssistantChatsTab;
