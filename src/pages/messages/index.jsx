import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/base/buttons/button';
import { Chip } from '@/components/base/badges/chip';
import ConfirmDialog from '../../components/ui/ConfirmDialog';
import { useAuth } from 'contexts/AuthContext';
import AppShell from '../../components/ui/AppShell';
import SidePanel from '../../components/ui/SidePanel';
import HeaderSlot from '../../components/ui/HeaderSlot';
import { CUSTOMER_MESSAGES_ENABLED } from 'lib/featureFlags';
import { supabase } from '../../lib/supabase';
import { fetchConversations, fetchConversationMessages, fetchConversationCustomer, sendConversationReply, updateConversation, connectMeta, fetchChannelConnections, disconnectChannel } from '../../services/api';
import { friendlyError } from '../../utils/friendlyError';
import { Thread, CustomerDetails, CHANNELS } from './MessagesParts';
import { MessagesList } from './MessagesList';
import WhatsAppConnect from './WhatsAppConnect';
import { SAMPLE_ROWS, SAMPLE_MESSAGES } from './sample';

// Customer messages (ZNLY-812): reached from the sidebar's Assistant tab. List | thread | customer details.
const MessagesBody = () => {
  const { orgSlug } = useParams();
  const [filters, setFilters] = useState({ status: 'open', channel: 'all', search: '' });
  const [rows, setRows] = useState(null);
  const [on, setOn] = useState(null); // the picked chat; on a wide screen the first one shows until then
  const [messages, setMessages] = useState(null);
  const [customer, setCustomer] = useState(null);
  const [details, setDetails] = useState(false);
  const [error, setError] = useState('');
  const seq = useRef(0);
  const role = useAuth()?.profile?.role;
  const isAdmin = role === 'admin';
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [notice, setNotice] = useState('');
  const redirect_uri = `${window.location.origin}/meta-callback`;
  const [accounts, setAccounts] = useState([]);
  const [leaving, setLeaving] = useState(null);
  const [whatsapp, setWhatsapp] = useState(false);
  const loadAccounts = useCallback(() => { if (isAdmin) fetchChannelConnections().then((r) => setAccounts(r.data || [])); }, [isAdmin]);
  useEffect(() => { loadAccounts(); }, [loadAccounts]);
  const disconnect = async () => {
    if (await act(disconnectChannel(leaving.id), 'Could not disconnect.')) { setLeaving(null); loadAccounts(); }
  };

  const connect = async () => {
    const r = await connectMeta({ action: 'start', redirect_uri });
    if (r.error) { setError(r.error.message); return; }
    sessionStorage.setItem('meta_org', orgSlug);
    window.location.assign(r.data.url);
  };

  // Back from the Meta sign-in: finish once, then drop the one-time code from the address.
  const finished = useRef(false);
  useEffect(() => {
    const code = params.get('code');
    if (!code || finished.current) return;
    finished.current = true;
    const state = params.get('state');
    setParams({}, { replace: true });
    setNotice('Connecting your accounts…');
    connectMeta({ action: 'finish', code, state, redirect_uri }).then((r) => {
      if (r.error) { setNotice(''); setError(r.error.message); return; }
      const { connected, skipped } = r.data;
      loadAccounts();
      setNotice(`Connected: ${connected.join(', ')}.${skipped.length ? ` Not connected: ${skipped.join(', ')}.` : ''}`);
    });
  }, [params]); // eslint-disable-line react-hooks/exhaustive-deps

  const active = rows?.find((r) => r.id === on) || rows?.[0] || null;
  const activeId = active?.id;
  const customerId = active?.customer_id;

  const loadList = useCallback(async () => {
    const mine = ++seq.current; // last request wins
    const r = await fetchConversations({ status: filters.status === 'all' ? null : filters.status, channel: filters.channel === 'all' ? null : filters.channel, search: filters.search.trim() });
    if (mine !== seq.current) return;
    // Local dev only: show the design before migrations 531-532 are on the database (or while it has no chats).
    if (import.meta.env.DEV && (r.error || (!r.data?.length && filters.status === 'open' && filters.channel === 'all' && !filters.search))) { setRows(SAMPLE_ROWS); return; }
    if (r.error) { setError(friendlyError(r.error, 'Could not load messages.')); return; }
    setError('');
    setRows(r.data || []);
  }, [filters]);

  useEffect(() => {
    const t = setTimeout(loadList, filters.search ? 300 : 0);
    return () => clearTimeout(t);
  }, [loadList, filters.search]);

  // A new message moves its conversation row, so one subscription covers the list and the open thread.
  const [beat, setBeat] = useState(0);
  useEffect(() => {
    const channel = supabase.channel('inbox').on('postgres_changes', { event: '*', schema: 'public', table: 'conversations' }, () => setBeat((b) => b + 1)).subscribe();
    return () => { supabase.removeChannel(channel); };
  }, []);
  useEffect(() => { if (beat) loadList(); }, [beat]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { setMessages(null); }, [activeId]);
  useEffect(() => {
    if (!activeId) return undefined;
    let alive = true;
    if (SAMPLE_MESSAGES[activeId]) { setMessages(SAMPLE_MESSAGES[activeId]); return undefined; }
    fetchConversationMessages(activeId).then((r) => { if (alive && r.data) setMessages(r.data); });
    return () => { alive = false; };
  }, [activeId, beat]);

  useEffect(() => {
    setCustomer(null);
    if (!customerId) return undefined;
    let alive = true;
    fetchConversationCustomer(customerId).then((r) => { if (alive) setCustomer(r.data); });
    return () => { alive = false; };
  }, [customerId]);

  // Reading the chat you picked clears its count.
  useEffect(() => {
    if (on && on === activeId && active.unread_count && !SAMPLE_MESSAGES[on]) updateConversation(on).then(loadList);
  }, [on, activeId, active?.unread_count]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (promise, fallback) => {
    const { error: failed } = await promise;
    if (failed) { setError(friendlyError(failed, fallback)); setBeat((b) => b + 1); return false; }
    setError('');
    setBeat((b) => b + 1);
    return true;
  };

  const toggleStatus = () => { setOn(null); act(updateConversation(active.id, active.status === 'open' ? 'closed' : 'open'), 'Could not update the chat.'); };
  const profileHref = customerId ? `/${orgSlug}/customers/${customerId}` : null;
  // Waits for a matched customer's details, so the form never starts a second record for them.
  const newBooking = role === 'admin_viewer' || (customerId && !customer) ? undefined
    : () => navigate(`/${orgSlug}/dashboard?view=new-booking`, { state: { prefill: { fullName: active.name, phone: customer?.phone, email: customer?.email } } });

  // In the list panel's footer, not a row of its own, so the panels sit right under the breadcrumb like every other page.
  const connectBar = isAdmin && (
    <div className="flex shrink-0 flex-col items-stretch gap-1.5 border-t border-separator-border pt-2.5">
      {accounts.map((a) => (
        <span key={a.id} className="flex items-center gap-1.5 rounded-full border border-separator-border py-1 pe-1 ps-1.5 text-body-regular text-text-primary">
          <Chip variant="caption" color={CHANNELS[a.channel].color}>{CHANNELS[a.channel].label}</Chip> <span className="min-w-0 flex-1 truncate">{a.display_name}</span>
          <Button variant="ghost" size="small" onClick={() => setLeaving(a)}>Disconnect</Button>
        </span>
      ))}
      <Button variant="secondary" size="small" onClick={connect}>Connect Facebook & Instagram</Button>
      <Button variant="secondary" size="small" onClick={() => setWhatsapp(true)}>Connect WhatsApp</Button>
    </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 bg-background-primary-default lg:pt-3">
      {/* Subtitle under the breadcrumb, like every other page. */}
      <HeaderSlot><p className="truncate text-body-regular text-text-secondary max-lg:hidden">Chats from your customers, in one place.</p></HeaderSlot>
      {error && <p role="alert" className="text-body-regular text-text-error-primary">{error}</p>}
      {notice && <p role="status" className="text-body-regular text-text-secondary">{notice}</p>}
      {whatsapp && <WhatsAppConnect onClose={() => setWhatsapp(false)} onDone={(name) => { setWhatsapp(false); setNotice(`Connected: ${name}.`); loadAccounts(); }} />}
      {leaving && (
        <ConfirmDialog
          title={`Disconnect ${leaving.display_name}?`}
          message="New messages will stop arriving here. Past chats are kept."
          confirmLabel="Disconnect" requireReason={false} error={error || null}
          onClose={() => setLeaving(null)} onConfirm={disconnect}
        />
      )}
      <div className="flex min-h-0 flex-1 gap-3">
        <MessagesList rows={rows} on={activeId} onPick={setOn} filters={filters} setFilters={setFilters} footer={connectBar} className={on ? 'max-lg:hidden' : ''} />
        <div className={`flex min-w-0 flex-1 gap-3 ${on ? '' : 'max-lg:hidden'}`}>
          {active ? (
            <>
              <Thread
                key={active.id}
                c={active}
                messages={messages}
                onReply={(body) => act(sendConversationReply(active.id, body, active.channel), 'Could not send the reply.')}
                onToggleStatus={toggleStatus}
                onBack={() => setOn(null)}
                onDetails={() => setDetails(true)}
                onNewBooking={newBooking}
              />
              <aside className="hidden w-[320px] shrink-0 flex-col overflow-y-auto rounded-[20px] border border-separator-border bg-background-primary-default p-2.5 xl:flex">
                <CustomerDetails c={active} customer={customer} profileHref={profileHref} onToggleStatus={toggleStatus} />
              </aside>
              <SidePanel isOpen={details} title="Customer" onClose={() => setDetails(false)}>
                <div className="p-3"><CustomerDetails c={active} customer={customer} profileHref={profileHref} onToggleStatus={toggleStatus} /></div>
              </SidePanel>
            </>
          ) : rows && (
            <p className="m-auto max-w-sm text-center text-body-regular text-text-secondary">Messages from your marketplace page, Facebook and Instagram will show here.</p>
          )}
        </div>
      </div>
    </div>
  );
};

const MessagesPage = () => {
  const { orgSlug } = useParams();
  if (!CUSTOMER_MESSAGES_ENABLED) return <Navigate to={`/${orgSlug}/dashboard`} replace />;
  return (
    <AppShell variant="fill" sidebar={{}} header={{ realtimeStatus: 'connected' }}>
      <MessagesBody />
    </AppShell>
  );
};

export default MessagesPage;
