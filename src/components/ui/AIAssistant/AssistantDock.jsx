import React, { useContext, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useMediaQuery } from 'components/ui/BottomSheet';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import AIAssistantContext from 'contexts/AIAssistantContext';
import AssistantChat from './AssistantChat';
import { AssistantHeader } from './AssistantParts';

// The Assistant docked beside any page (lg+; a full-screen sheet on phone): the sidebar's floating sparkle button opens it; ⤢ goes to the full page, ✕ closes.
const AssistantDock = () => {
  const ai = useContext(AIAssistantContext);
  const navigate = useNavigate();
  const { orgSlug } = useParams();
  const { pathname } = useLocation();
  const onPage = pathname.endsWith('/assistant');
  const open = !!ai?.isOpen;
  const phone = !useMediaQuery('(min-width: 1024px)');
  useEffect(() => { if (open && onPage) ai.closeAssistant(); }, [open, onPage]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!open || onPage) return null;
  const firstAsked = ai.messages.find((m) => m.role === 'user')?.content;
  const toPage = () => { ai.closeAssistant(); navigate(`/${orgSlug}/assistant`); };
  const panel = (
    <aside aria-label="Assistant" className="flex w-[400px] shrink-0 flex-col overflow-hidden rounded-[20px] border border-border-button-default bg-background-primary-default mb-[var(--page-gutter)] mr-[var(--page-gutter)] max-lg:fixed max-lg:inset-0 max-lg:z-modal max-lg:m-0 max-lg:w-auto max-lg:rounded-none max-lg:border-0">
      <AssistantHeader title={firstAsked || 'New chat'} expanded={false} onNew={() => ai.newChat()} onHistory={toPage} onExpand={toPage} onClose={ai.closeAssistant} />
      <AssistantChat docked />
    </aside>
  );
  return phone ? createPortal(panel, document.body) : panel; // phone: out of the page's stacking context so it covers the header and bottom bar
};

export default AssistantDock;
