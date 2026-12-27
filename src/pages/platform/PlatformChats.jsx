import React, { useCallback, useEffect, useRef, useState } from 'react';
import PlatformNav from './components/PlatformNav';
import ScrollRow from 'components/ui/ScrollRow';
import Button from 'components/ui/Button';
import { FilterChip, ToggleChip } from 'components/ui/ListToolbarKit';
import { Chip } from '@/components/base/badges/chip';
import { TagGroup, Tag } from 'components/base/tag-group/tag-group';
import { Input } from 'components/base/input/input';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';
import { Drawer, DrawerBody, DrawerHeader } from 'components/base/drawer/drawer';
import { Skeleton } from 'components/base/skeleton/skeleton';
import { useMinWidth, useSlashFocus, SearchBox, ClearableChip, RangeMenu, ListTotal, ListFooter, usePaged, EmptyBlock, ErrorBlock, CARD_TOP, CARD_BODY, CardBottom } from 'pages/branch-manager-dashboard/components/Area/listKit';
import { RANGES, rangeFor } from 'services/membershipsView';
import { listOrgs } from 'services/noticesApi';
import { listAssistantChats, listAssistantThread, updateAssistantChat, watchAssistantChats } from 'services/assistantChatsApi';
import { fmtNepal } from 'lib/notices';
import { nepalToday } from 'utils/nepalTime';

// Platform admin (ZNLY-812): every chat the marketplace assistant had. Nobody replies here: the AI answers. Admins close
// and tag chats; the list and the open chat update live. A new visitor message reopens a closed chat (migration 536).
const STATUSES = [{ id: 'open', label: 'Open' }, { id: 'closed', label: 'Closed' }];
const StatusChip = ({ status }) => <Chip variant="caption" color={status === 'closed' ? 'neutral' : 'blue'}>{status === 'closed' ? 'Closed' : 'Open'}</Chip>;

const Who = ({ c }) => (c.name || c.phone || c.email ? (
  <>
    <div className="text-text-primary truncate">{c.name || 'No name'}</div>
    <div className="text-caption-1-regular text-text-tertiary truncate">{[c.phone, c.email].filter(Boolean).join(' · ') || '—'}</div>
  </>
) : <span className="text-text-tertiary">No details left</span>);

const Field = ({ label, children }) => (
  <div className="flex flex-col gap-0.5">
    <div className="text-caption-1-medium text-text-tertiary">{label}</div>
    <div className="text-body-regular text-text-primary wrap-break-word">{children}</div>
  </div>
);

// The contact panel: who the visitor is, where the chat went, and the close / tag actions.
function Contact({ chat, onChange }) {
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async (patch) => {
    setBusy(true); setError('');
    try { await updateAssistantChat(chat.chat_id, patch); onChange(patch); } catch (e) { setError(e.message || 'Could not update the chat.'); }
    setBusy(false);
  };
  const add = () => {
    const t = draft.trim().toLowerCase();
    setDraft('');
    if (t && !chat.tags.includes(t)) save({ tags: [...chat.tags, t] });
  };
  const closed = chat.status === 'closed';
  return (
    <aside className="flex flex-col gap-3 rounded-spa-lg border border-border p-3" aria-label="Contact">
      <div className="flex items-center justify-between gap-2"><StatusChip status={chat.status} />
        <Button variant="secondary" size="sm" loading={busy} onClick={() => save({ closed: !closed })}>{closed ? 'Reopen' : 'Close chat'}</Button>
      </div>
      <Field label="Name">{chat.name || '—'}</Field>
      <Field label="Phone">{chat.phone ? <a className="text-primary hover:underline" href={`tel:${chat.phone}`}>{chat.phone}</a> : '—'}</Field>
      <Field label="Email">{chat.email ? <a className="text-primary hover:underline" href={`mailto:${chat.email}`}>{chat.email}</a> : '—'}</Field>
      <Field label="Sent to">{chat.businesses.map((b) => b.name).join(', ') || 'No business yet'}</Field>
      <Field label="Started">{fmtNepal(chat.started_at)}</Field>
      <Field label="Messages">{chat.exchanges * 2}</Field>
      <TagGroup label="Tags" items={chat.tags.map((t) => ({ id: t, name: t }))} size="small" emptyState="No tags"
        onRemove={busy ? undefined : (keys) => save({ tags: chat.tags.filter((t) => !keys.has(t)) })}>
        {(t) => <Tag>{t.name}</Tag>}
      </TagGroup>
      <Input size="small" aria-label="Add a tag" placeholder="Add a tag and press Enter" value={draft} onChange={setDraft} isDisabled={busy || chat.tags.length >= 10} maxLength={30}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(); } }} />
      {error && <p role="alert" className="text-caption-1-regular text-text-error-primary">{error}</p>}
    </aside>
  );
}

function Thread({ chat, beat, onClose, onChange }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);
  const chatId = chat?.chat_id;
  useEffect(() => { setRows(null); setError(null); }, [chatId]);
  // Reloads on live updates too; the old messages stay on screen meanwhile.
  useEffect(() => {
    if (!chatId) return undefined;
    let alive = true;
    listAssistantThread(chatId).then((r) => alive && setRows(r || [])).catch((e) => alive && setError(e.message || 'Could not load the chat.'));
    return () => { alive = false; };
  }, [chatId, beat]);
  const bizName = Object.fromEntries((chat?.businesses || []).map((b) => [b.id, b.name]));
  let prevOrg = null;
  return (
    <Drawer isOpen={!!chat} onOpenChange={(o) => !o && onClose()} size="xl" placement="end" aria-label="Chat">
      {chat && (
        <>
          <DrawerHeader title={chat.name || 'Visitor with no details'} description="The assistant answers; nobody replies here." />
          <DrawerBody className="flex flex-col gap-4 sm:flex-row-reverse sm:items-start">
            <div className="sm:w-[280px] sm:shrink-0 sm:sticky sm:top-0"><Contact chat={chat} onChange={onChange} /></div>
            <div className="flex min-w-0 flex-1 flex-col gap-3" data-thread>
              {error && <ErrorBlock error={error} />}
              {!rows && !error && <Skeleton className="h-24 w-full" />}
              {rows?.map((x) => {
                const moved = x.org_id && x.org_id !== prevOrg;
                if (x.org_id) prevOrg = x.org_id;
                return (
                  <React.Fragment key={x.id}>
                    {moved && (
                      <div className="flex items-center gap-2 text-caption-1-medium text-text-tertiary" data-moved>
                        <span className="h-px flex-1 bg-border" />Sent to {bizName[x.org_id] || 'a business'}<span className="h-px flex-1 bg-border" />
                      </div>
                    )}
                    <div className="flex flex-col gap-1.5">
                      <div className="text-caption-1-regular text-text-tertiary">{fmtNepal(x.created_at)}</div>
                      <div className="self-end max-w-[85%] rounded-spa-lg bg-background-secondary-default px-3 py-2 text-body-regular text-text-primary whitespace-pre-wrap wrap-break-word">{x.question}</div>
                      <div className="self-start max-w-[85%] rounded-spa-lg border border-border px-3 py-2 text-body-regular text-text-primary whitespace-pre-wrap wrap-break-word">
                        <div className="text-caption-1-medium text-text-tertiary mb-0.5">Assistant</div>{x.answer}
                      </div>
                    </div>
                  </React.Fragment>
                );
              })}
            </div>
          </DrawerBody>
        </>
      )}
    </Drawer>
  );
}

export default function PlatformChats() {
  const today = nepalToday();
  const isSm = useMinWidth(640);
  const isLg = useMinWidth(1024);
  const [range, setRange] = useState({ id: '7d', from: '', to: '' });
  const { from, to } = range.id === 'custom' ? range : rangeFor(range.id, today);
  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState('');
  const [withDetails, setWithDetails] = useState(false);
  const [orgId, setOrgId] = useState('');
  const [status, setStatus] = useState('open');
  const [tag, setTag] = useState('');
  const [beat, setBeat] = useState(0);
  const [orgs, setOrgs] = useState([]);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [open, setOpen] = useState(null);
  const searchRef = useRef(null);
  const seq = useRef(0);
  useSlashFocus(searchRef);

  useEffect(() => { listOrgs().then((o) => setOrgs((o || []).map((x) => ({ id: x.id, label: x.name })))).catch(() => {}); }, []);
  useEffect(() => { const t = setTimeout(() => setSearch(searchText.trim()), 250); return () => clearTimeout(t); }, [searchText]);
  // Live: a new message or a close/tag by another admin reloads the list and the open chat (bursts folded into one).
  useEffect(() => {
    let t;
    const stop = watchAssistantChats(() => { clearTimeout(t); t = setTimeout(() => setBeat((b) => b + 1), 400); });
    return () => { clearTimeout(t); stop(); };
  }, []);

  // Old rows stay on screen while reloading; the last request wins.
  const load = useCallback(() => {
    const n = ++seq.current;
    setError(null);
    listAssistantChats({ from, to, search, withDetails, orgId, status, tag })
      .then((d) => { if (n === seq.current) setData(d); })
      .catch((e) => { if (n === seq.current) setError(e.message || 'Could not load the chats.'); });
  }, [from, to, search, withDetails, orgId, status, tag]);
  useEffect(() => { load(); }, [load, beat]);

  const rows = data?.rows || [];
  const paged = usePaged(rows, `${from}|${to}|${search}|${withDetails}|${orgId}|${status}|${tag}`);
  const loading = !data && !error;
  const anyFilter = !!(search || withDetails || orgId || status || tag);
  // The open chat follows the list's live copy; one that left the list (closed under the Open filter) keeps its last copy.
  const openChat = open && (rows.find((r) => r.chat_id === open.chat_id) || open);
  const changed = (patch) => {
    setOpen((o) => ({ ...(rows.find((r) => r.chat_id === o.chat_id) || o), ...(patch.closed === undefined ? {} : { status: patch.closed ? 'closed' : 'open' }), ...(patch.tags ? { tags: patch.tags } : {}) }));
    load();
  };
  const chips = (
    <>
      <FilterChip label="Status" value={status} options={STATUSES} onChange={(v) => setStatus(v || '')} selectedLabel={STATUSES.find((o) => o.id === status)?.label} />
      {data?.tags?.length > 0 && <FilterChip label="Tag" value={tag} options={data.tags.map((t) => ({ id: t, label: t }))} onChange={(v) => setTag(v || '')} selectedLabel={tag} />}
      <FilterChip label="Business" value={orgId} options={orgs} onChange={(v) => setOrgId(v || '')} selectedLabel={orgs.find((o) => o.id === orgId)?.label} />
      {withDetails ? <ClearableChip label="Left details" onClear={() => setWithDetails(false)} /> : <ToggleChip label="Left details" onClick={() => setWithDetails(true)} />}
    </>
  );

  return (
    <div className="min-h-screen bg-background">
      <PlatformNav />
      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-4">
        <div>
          <h2 className="font-heading font-heading-semibold text-xl text-text-primary">Customer chats</h2>
          <p className="font-body text-sm text-text-secondary">
            Every chat with the marketplace assistant. The assistant answers; you close and tag. Updates live. Kept 90 days.
            {data ? ` ${data.open} open, ${data.closed} closed. ${data.with_details} of ${data.total} shown left their details.` : ''}
          </p>
        </div>

        <div>
          <div className={`bg-white ${CARD_TOP}`}>
            <div className="flex flex-wrap items-center gap-2.5 pt-[18px] pb-2">
              <ListTotal count={data ? data.total : null} noun={data?.total === 1 ? 'chat' : 'chats'} />
              <RangeMenu id={range.id} from={from} to={to} today={today} onPick={(id, f, t) => setRange(id === 'custom' ? { id, from: f, to: t } : { id, from: '', to: '' })} />
              <div className="flex flex-wrap items-center gap-2.5 sm:flex-1 sm:min-w-0 sm:justify-end">
                {isSm && chips}
                <SearchBox ref={searchRef} value={searchText} onChange={setSearchText} placeholder="Search name, phone, email or question" ariaLabel="Search chats" className="w-full sm:w-[300px]" />
              </div>
            </div>
          </div>
          {!isSm && <ScrollRow className="pb-2" wrapperClassName="pb-0">{chips}</ScrollRow>}

          <div className={CARD_BODY}>
            {error ? <ErrorBlock error={error} onRetry={load} /> : (
              <Table aria-label="Customer chats" size="sm">
                <TableHeader>
                  <TableColumn id="last" isRowHeader>Last message</TableColumn>
                  <TableColumn id="who">Visitor</TableColumn>
                  {isSm && <TableColumn id="q">First question</TableColumn>}
                  {isLg && <TableColumn id="biz">Business</TableColumn>}
                  {isSm && <TableColumn id="status">Status</TableColumn>}
                  <TableColumn id="n" className="text-end">Messages</TableColumn>
                </TableHeader>
                <TableBody>
                  {loading ? Array.from({ length: 6 }).map((_, i) => (
                    <TableRow key={i} id={`sk${i}`}><TableCell colSpan={2 + (isSm ? 2 : 0) + (isLg ? 1 : 0) + 1}><Skeleton className="h-8 w-full" /></TableCell></TableRow>
                  )) : paged.pageRows.map((c) => (
                    <TableRow key={c.chat_id} id={c.chat_id} data-chat-id={c.chat_id} onAction={() => setOpen(c)} className="cursor-pointer hover:bg-background-secondary-hover">
                      <TableCell className="whitespace-nowrap tabular-nums">{fmtNepal(c.last_at)}</TableCell>
                      <TableCell className="max-w-[220px]"><Who c={c} /></TableCell>
                      {isSm && <TableCell className="max-w-[320px]"><div className="truncate text-text-secondary">{c.first_question}</div></TableCell>}
                      {isLg && <TableCell className="max-w-[200px]"><div className="truncate text-text-secondary">{c.businesses.map((b) => b.name).join(', ') || '—'}</div></TableCell>}
                      {isSm && (
                        <TableCell className="max-w-[200px]">
                          <div className="flex flex-wrap items-center gap-1"><StatusChip status={c.status} />{c.tags.map((t) => <Chip key={t} variant="caption" color="soft">{t}</Chip>)}</div>
                        </TableCell>
                      )}
                      <TableCell className="text-end tabular-nums">{c.exchanges * 2}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            {!loading && !error && rows.length === 0 && (anyFilter
              ? <EmptyBlock icon="MessageSquare" title="Nothing matches" hint="Try a different search or clear a filter." action={{ label: 'Clear filters', run: () => { setSearchText(''); setSearch(''); setWithDetails(false); setOrgId(''); setStatus(''); setTag(''); } }} />
              : <EmptyBlock icon="MessageSquare" title="No chats in this period" hint="Chats with the marketplace assistant show up here." action={range.id !== 'all' ? { label: 'Show all', run: () => setRange({ id: 'all', from: '', to: '' }) } : null} />)}
          </div>
          {!loading && !error && rows.length > 0 ? (
            <ListFooter page={paged.page} pageCount={paged.pageCount} onPage={paged.setPage}>
              {data.total > rows.length ? `Newest ${rows.length} of ${data.total} chats. Narrow the dates or search to see older ones.` : `${rows.length} chat${rows.length === 1 ? '' : 's'}`}
            </ListFooter>
          ) : <CardBottom />}
        </div>
      </main>
      <Thread chat={openChat} beat={beat} onClose={() => setOpen(null)} onChange={changed} />
    </div>
  );
}
