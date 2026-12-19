import React, { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { CUSTOMER_MESSAGES_ENABLED } from 'lib/featureFlags';
import Icon from '../../AppIcon';
import Button from 'components/ui/Button';
import { useAIAssistant, STARTER_QUESTIONS } from 'contexts/AIAssistantContext';
import { listAssistantChats } from 'services/api';
import { Kbd } from '@/components/base/kbd/kbd';
import { Counter } from '@/components/base/badges/counter';
import { isMac, SHORTCUT_LABEL } from 'components/CommandPalette/useCommandPalette';

// The sidebar's Assistant tab (mockup 1B, ZNLY-580): search chats (⌘K while this tab is open), New chat (⌘J, StaffSidebar),
// Suggestions, then past chats under Today / This week / Earlier.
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

const rowCls = 'justify-start gap-2 text-start';

const AssistantChatsTab = () => {
  const { isOpen, chatId, savedAt, newChat: startChat, suggest: startSuggest, openChat: pickChat } = useAIAssistant();
  const navigate = useNavigate();
  const { orgSlug } = useParams();
  const onMessages = useLocation().pathname.endsWith('/messages');
  // Each of these ends on the full Assistant page.
  const toPage = (fn) => (...a) => { fn(...a); navigate(`/${orgSlug}/assistant`); };
  const newChat = toPage(startChat);
  const suggest = toPage(startSuggest);
  const openChat = toPage(pickChat);
  const searchRef = useRef(null);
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

  // While this tab is open (it is only mounted then), ⌘K goes to the chat search instead of the command palette.
  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        e.stopPropagation();
        searchRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey, true); // capture: runs before the palette's window listener
    return () => document.removeEventListener('keydown', onKey, true);
  }, []);

  const now = Date.now();
  return (
    <div className="flex w-full flex-col gap-1">
      <label className="mb-2 flex w-full items-center gap-2 rounded-full bg-background-tertiary-default p-2 focus-within:ring-2 focus-within:ring-inset focus-within:ring-border-button-active">
        <Icon name="Search" size={20} className="shrink-0 text-foreground-icon-secondary" />
        <input
          ref={searchRef}
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search chats"
          aria-label="Search chats"
          className="h-auto! min-w-0 flex-1 appearance-none rounded-none! border-0! bg-transparent! p-0! shadow-none! text-body-medium text-text-primary outline-none placeholder:text-text-secondary"
        />
        <Kbd>{SHORTCUT_LABEL}</Kbd>
      </label>

      <Button variant="ghost" size="sm" fullWidth onClick={() => newChat()} className={rowCls}>
        <span className="flex size-5 shrink-0 items-center justify-center rounded-[7px] bg-accent-50 text-accent-500">
          <Icon name="Plus" size={14} strokeWidth={2.2} />
        </span>
        <span className="flex-1 text-start text-text-primary">New chat</span>
        <Kbd>{isMac ? '⌘J' : 'Ctrl J'}</Kbd>
      </Button>
      <Button variant="ghost" size="sm" fullWidth onClick={suggest} className={rowCls}>
        <Icon name="Lightbulb" size={20} className="shrink-0 text-foreground-icon-secondary" />
        <span className="flex-1 text-start text-text-secondary">Suggestions</span>
        <Counter color="neutral">{STARTER_QUESTIONS.length}</Counter>
      </Button>
      {CUSTOMER_MESSAGES_ENABLED && orgSlug && (
        <Button variant={onMessages ? 'primary' : 'ghost'} size="sm" fullWidth onClick={() => navigate(`/${orgSlug}/messages`)} aria-current={onMessages ? 'page' : undefined} className={rowCls}>
          <Icon name="MessageSquare" size={20} className={`shrink-0 ${onMessages ? 'text-white' : 'text-foreground-icon-secondary'}`} />
          <span className={`flex-1 text-start ${onMessages ? '' : 'text-text-secondary'}`}>Customer messages</span>
        </Button>
      )}

      {chats?.length === 0 && (
        <p className="px-2 py-3 text-caption-1-regular text-text-tertiary">{search ? 'No chats match' : 'No saved chats yet'}</p>
      )}
      {chats?.map((c, i) => {
        const group = chatGroup(c.updated_at, now);
        const selected = isOpen && c.id === chatId;
        return (
          <React.Fragment key={c.id}>
            {(i === 0 || group !== chatGroup(chats[i - 1].updated_at, now)) && (
              <p className="mt-3 px-2 pb-0.5 text-caption-2-medium uppercase tracking-wide whitespace-nowrap text-text-tertiary">{group}</p>
            )}
            <Button
              variant={selected ? 'primary' : 'ghost'}
              size="sm"
              fullWidth
              onClick={() => openChat(c.id)}
              aria-current={selected ? 'true' : undefined}
              className={rowCls}
            >
              <Icon name="MessageCircle" size={20} className={`shrink-0 ${selected ? 'text-white' : 'text-foreground-icon-secondary'}`} />
              <span className={`min-w-0 flex-1 truncate text-start ${selected ? '' : 'text-text-secondary'}`}>{c.title}</span>
              <span className={`shrink-0 text-caption-2-regular ${selected ? 'text-white/75' : 'text-text-tertiary'}`}>{chatAge(c.updated_at, now)}</span>
            </Button>
          </React.Fragment>
        );
      })}
    </div>
  );
};

export default AssistantChatsTab;
