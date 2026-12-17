import React from 'react';
import CustomerNotesTab from './CustomerNotesTab';
import CustomerLogTab from './CustomerLogTab';
import Button from 'components/ui/Button';
import { Card } from './CustomerVisitRow';

// Notes, change log and a link to sent messages (B9-2 #6). "Sent messages" shows only where Messages itself is on.
const CustomerNotesHistoryTab = ({ customer, onSaved, onSentMessages }) => (
  <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
    <Card title="Notes · shown on the profile and the booking" action={onSentMessages && <Button variant="secondary" size="sm" onClick={onSentMessages}>Sent messages</Button>}>
      <div className="rounded-2lg bg-background-inner-default p-2.5"><CustomerNotesTab customer={customer} onSaved={onSaved} /></div>
    </Card>
    <Card title="History"><CustomerLogTab customerId={customer.id} /></Card>
  </div>
);

export default CustomerNotesHistoryTab;
