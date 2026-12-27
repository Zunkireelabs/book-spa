import React, { useCallback, useEffect, useRef, useState } from 'react';
import Button from 'components/ui/Button';
import { friendlyError } from '../../../../utils/friendlyError';
import { BILL_PLACEHOLDERS } from '../../../../utils/billMessage';
import { fetchBillMessages, saveBillMessage } from '../../../../services/api';

import { Textarea } from 'components/base/textarea/textarea';
import MessageRow from './MessageRow';
import { Field, TextInput, InlineError, Segmented } from '../../../../components/ui/PanelFormKit';
import { Skeleton } from 'components/base/skeleton/skeleton';
import { ErrorBlock } from '../Area/listKit';


// One channel's wording: a box plus chips that drop {placeholder} at the cursor. Saved on its own.
function ChannelEditor({ channel, title, initial, onSaved }) {
  const [subject, setSubject] = useState(initial.subject || '');
  const [body, setBody] = useState(initial.body || '');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState(null); // { ok, text }
  const bodyRef = useRef(null);
  const dirty = body !== (initial.body || '') || (channel === 'email' && subject !== (initial.subject || ''));

  const insert = (key) => {
    const el = bodyRef.current;
    const at = el ? [el.selectionStart, el.selectionEnd] : [body.length, body.length];
    const token = `{${key}}`;
    setBody(body.slice(0, at[0]) + token + body.slice(at[1]));
    setMsg(null);
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at[0] + token.length, at[0] + token.length); });
  };

  const save = async () => {
    setSaving(true); setMsg(null);
    const { error } = await saveBillMessage(channel, { subject, body });
    setSaving(false);
    if (error) { setMsg({ ok: false, text: error.code === 'VALIDATION' ? error.message : friendlyError(error, 'Could not save the message.') }); return; }
    setMsg({ ok: true, text: 'Saved.' });
    onSaved();
  };

  return (
    <div className="flex flex-col gap-4">
      {channel === 'email' && (
        <Field label="Subject" id="bill-email-subject">
          <TextInput id="bill-email-subject" value={subject} onChange={(e) => { setSubject(e.target.value); setMsg(null); }} />
        </Field>
      )}
      <Field label="Message" hint={<>The <b className="font-medium">View bill</b> button is always added. No amounts are ever put in the message.</>}>
        <Textarea ref={bodyRef} rows={4} aria-label={`${title} message`} value={body} onChange={(v) => { setBody(v); setMsg(null); }} />
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-caption-1-medium text-text-secondary">
          <span>Insert:</span>
          {BILL_PLACEHOLDERS.map((p) => (
            <Button key={p.key} variant="secondary" size="xs" onClick={() => insert(p.key)}>{p.label}</Button>
          ))}
        </div>
      </Field>
      {msg && !msg.ok && <InlineError message={msg.text} />}
      <div className="flex items-center gap-3">
        <Button variant="primary" onClick={save} loading={saving} disabled={!dirty}>{saving ? 'Saving…' : 'Save changes'}</Button>
        {msg?.ok && <span role="status" className="text-caption-1-medium text-success">{msg.text}</span>}
      </div>
    </div>
  );
}

// The "Bill" card in Outreach → Rules (mockup scene 10). Admin/manager edit; the wording is used by Send to ▾ on a bill.
const CHANNELS = [['email', 'Email'], ['whatsapp', 'WhatsApp']];
const NOTES = { email: 'Changes apply at once.', whatsapp: 'This wording has not been sent to Meta yet.' };

const BillMessageCard = ({ open, onToggleOpen }) => {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [channel, setChannel] = useState('email');

  const load = useCallback(async () => {
    const res = await fetchBillMessages();
    if (res.error) { setError(friendlyError(res.error, 'Could not load the bill message.')); return; }
    setError(null); setData(res.data);
  }, []);
  useEffect(() => { load(); }, [load]);

  return (
    <MessageRow title="Bill" help="The message that goes with a bill when staff press Send to." status="Sent by staff" open={open} onToggleOpen={onToggleOpen}>
      {error && <ErrorBlock error={error} onRetry={load} />}
      {!data && !error && <Skeleton className="h-40 w-full" />}
      {data && (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <Segmented options={CHANNELS} value={channel} onChange={setChannel} fit />
            <span className="text-caption-1-medium text-text-secondary">{NOTES[channel]}</span>
          </div>
          {/* Both stay mounted, so unsaved wording survives switching channel. */}
          {CHANNELS.map(([id, title]) => (
            <div key={id} hidden={channel !== id}><ChannelEditor channel={id} title={title} initial={data[id]} onSaved={load} /></div>
          ))}
        </>
      )}
      <p className="text-caption-1-medium text-text-tertiary">Coming later: send automatically when a visit is fully paid.</p>
    </MessageRow>
  );
};

export default BillMessageCard;
