import React from 'react';
import AppShell from '../../components/ui/AppShell';
import { AssistantChat } from '../../components/ui/AIAssistant';

// The Assistant as a full page (mockup 4): the sidebar's Assistant tab lists the chats, this is the open one.
const AssistantPage = () => (
  <AppShell variant="fill" sidebar={{}} header={{ realtimeStatus: 'connected' }}>
    <AssistantChat />
  </AppShell>
);

export default AssistantPage;
