import React, { useState } from 'react';
import Icon from '../../../components/AppIcon';
import Button from '../../../components/ui/Button';
import { sendCustomerMessage } from '../../../services/api';
import ModalShell from '../../../components/ui/ModalShell';

import { Textarea } from 'components/base/textarea/textarea';
const CHANNELS = [
  { value: 'email', label: 'Send an Email' },
  { value: 'sms', label: 'Send an SMS' },
];

const MAX_BODY_LENGTH = 1000;

// "Send a message" modal off the customer page's Messages dropdown —
// "View sent messages" is its own full page
// (src/pages/customer-sent-messages), not a tab here. Reuses
// sendCustomerMessage → outreach_send_manual RPC, same infrastructure
// automated outreach rules already write through.
const CustomerMessagesModal = ({ customer, onClose }) => {
  const [channel, setChannel] = useState(customer.email ? 'email' : 'sms');
  const [toAddress, setToAddress] = useState(customer.email || customer.phone || '');
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState(null);
  const [sent, setSent] = useState(false);

  const switchChannel = (c) => {
    setChannel(c);
    setToAddress(c === 'email' ? (customer.email || '') : (customer.phone || ''));
  };

  const handleSend = async () => {
    setSending(true);
    setSendError(null);
    const result = await sendCustomerMessage({
      customerId: customer.id,
      channel,
      toAddress: toAddress.trim(),
      body: body.trim(),
    });
    setSending(false);
    if (result.error) {
      setSendError(result.error.message || 'Failed to send message.');
      return;
    }
    setSent(true);
    setBody('');
  };

  return (
    <ModalShell onClose={onClose} aria-labelledby="customer-messages-title" className="max-w-4xl max-h-[90vh] overflow-y-auto" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
          <div className="px-5 py-3 border-b border-border flex items-center justify-between">
            <h2 id="customer-messages-title" className="font-heading font-heading-semibold text-headline-medium text-text-primary">Contact {customer.fullName}</h2>
            <Button variant="ghost" size="sm" iconOnly iconName="X" aria-label="Close" onClick={onClose} />
          </div>

          <div className="px-5 py-4">
            <div className="space-y-3">
              {sendError && (
                <div className="flex items-center gap-2 p-3 bg-error/10 border border-error/20 rounded-spa text-error text-body-regular">
                  <Icon name="AlertCircle" size={16} />
                  <span>{sendError}</span>
                </div>
              )}
              {sent && (
                <div className="flex items-center gap-2 p-3 bg-success/10 border border-success/20 rounded-spa text-success text-body-regular">
                  <Icon name="CheckCircle2" size={16} />
                  <span>Message sent.</span>
                </div>
              )}

              <div className="border border-border rounded-spa divide-y divide-border">
                {CHANNELS.map((c) => {
                  const expanded = channel === c.value;
                  return (
                    <div key={c.value}>
                      <Button
                        variant="ghost"
                        fullWidth
                        className="justify-between"
                        aria-expanded={expanded}
                        onClick={() => switchChannel(c.value)}
                        trailingIcon={<Icon name={expanded ? 'ChevronUp' : 'ChevronDown'} size={16} />}
                      >
                        {c.label}
                      </Button>

                      {expanded && (
                        <div className="px-4 pb-4 space-y-3">
                          <div className="space-y-1">
                            <label className="block font-body font-body-medium text-body-medium text-text-primary">
                              {c.value === 'email' ? 'Email address' : 'Phone number'}
                            </label>
                            <input
                              type={c.value === 'email' ? 'email' : 'tel'}
                              value={toAddress}
                              onChange={(e) => setToAddress(e.target.value)}
                              className="w-full px-3 py-2 border border-border rounded-spa text-body-regular text-text-primary focus:outline-hidden focus:ring-2 focus:ring-primary/20 focus:border-primary"
                            />
                          </div>

                          <div className="space-y-1">
                            <label className="block font-body font-body-medium text-body-medium text-text-primary">Enter your message</label>
                            <Textarea value={body} aria-label="Message" onChange={(v) => setBody(v.slice(0, MAX_BODY_LENGTH))} rows={5} maxLength={MAX_BODY_LENGTH} />
                            <p className="text-caption-1-medium text-text-tertiary">Characters left: {MAX_BODY_LENGTH - body.length}</p>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={onClose} disabled={sending}>Cancel</Button>
                <Button variant="primary" size="sm" onClick={handleSend} loading={sending} disabled={!toAddress.trim() || !body.trim()}>
                  Send
                </Button>
              </div>
            </div>
          </div>
    </ModalShell>
  );
};

export default CustomerMessagesModal;
