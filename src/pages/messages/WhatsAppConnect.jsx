import React, { useState } from 'react';
import { Button } from '@/components/base/buttons/button';
import { Input } from '@/components/base/input/input';
import ModalShell from '../../components/ui/ModalShell';
import { connectMeta } from '../../services/api';

const FIELDS = [
  ['phone_number_id', 'Phone number ID', 'text'],
  ['waba_id', 'WhatsApp Business account ID', 'text'],
  ['access_token', 'Access token', 'password'],
];

// Manual WhatsApp connect (ZNLY-812). The token goes straight to the server and is never read back.
export default function WhatsAppConnect({ onClose, onDone }) {
  const [values, setValues] = useState({ phone_number_id: '', waba_id: '', access_token: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    const r = await connectMeta({ action: 'whatsapp', ...values });
    setBusy(false);
    if (r.error) { setError(r.error.message); return; }
    onDone(r.data.connected.join(', '));
  };

  return (
    <ModalShell onClose={busy ? undefined : onClose}>
      <form onSubmit={submit} className="flex flex-col gap-3 rounded-2xl bg-background-primary-default p-5">
        <h2 className="text-headline-medium text-text-primary">Connect WhatsApp</h2>
        <p className="text-body-regular text-text-secondary">Copy these from your Meta app, under WhatsApp.</p>
        {FIELDS.map(([key, label, type]) => (
          <Input key={key} label={label} type={type} isRequired autoComplete="off" value={values[key]} onChange={(v) => setValues((s) => ({ ...s, [key]: v }))} />
        ))}
        {error && <p role="alert" className="text-body-regular text-text-error-primary">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" size="small" onClick={onClose} isDisabled={busy}>Cancel</Button>
          <Button type="submit" size="small" isDisabled={busy}>{busy ? 'Connecting…' : 'Connect'}</Button>
        </div>
      </form>
    </ModalShell>
  );
}
