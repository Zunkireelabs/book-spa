import React, { useState } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import AppShell from '../../components/ui/AppShell';
import { CUSTOMER_MESSAGES_ENABLED } from 'lib/featureFlags';
import { CONVOS, Thread, Side } from './MessagesParts';
import { MessagesList } from './MessagesList';

// Customer messages: reached from the sidebar's Assistant tab. List | thread | customer details, three BoardUI-style panels.
// Sample data until there are conversation tables (separate migration) and a way to receive messages from each site.
const MessagesBody = () => {
  const [on, setOn] = useState(CONVOS[0].id);
  const c = CONVOS.find((x) => x.id === on) || CONVOS[0];
  return (
    <div className="flex h-full min-h-0 gap-2.5 bg-background-primary-default p-2.5 max-lg:flex-col">
      <MessagesList on={on} setOn={setOn} />
      <Thread c={c} />
      <Side c={c} />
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
