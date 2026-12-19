import React, { useContext, useEffect } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import AIAssistantContext from 'contexts/AIAssistantContext';
import AssistantChat from './AssistantChat';
import { AssistantHeader } from './AssistantParts';

// The Assistant docked beside any page (lg+): the sidebar's floating sparkle button opens it; ⤢ goes to the full page, ✕ closes.
const AssistantDock = () => {
  const ai = useContext(AIAssistantContext);
  const navigate = useNavigate();
  const { orgSlug } = useParams();
  const { pathname } = useLocation();
  const onPage = pathname.endsWith('/assistant');
  const open = !!ai?.isOpen;
  useEffect(() => { if (open && onPage) ai.closeAssistant(); }, [open, onPage]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!open || onPage) return null;
  const firstAsked = ai.messages.find((m) => m.role === 'user')?.content;
  const toPage = () => { ai.closeAssistant(); navigate(`/${orgSlug}/assistant`); };
  return (
    <aside aria-label="Assistant" className="hidden lg:flex w-[400px] shrink-0 flex-col overflow-hidden rounded-[20px] border border-border-button-default bg-background-primary-default mb-[var(--page-gutter)] mr-[var(--page-gutter)]">
      <AssistantHeader title={firstAsked || 'New chat'} expanded={false} onNew={() => ai.newChat()} onHistory={toPage} onExpand={toPage} onClose={ai.closeAssistant} />
      <AssistantChat docked />
    </aside>
  );
};

export default AssistantDock;
