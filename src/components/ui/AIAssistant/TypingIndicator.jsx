import React from 'react';
import { AgentThinking } from 'components/application/agent-thinking/agent-thinking';
import { AssistantLabel } from './ChatMessage';

// BoardUI Agent Thinking (dot-grid wave, shimmering label, elapsed timer) while the assistant works on a reply.
const TypingIndicator = () => (
  <div className="self-start" aria-label="Assistant is thinking">
    <AssistantLabel />
    <AgentThinking variant="wave" label="Thinking" className="py-1" />
  </div>
);

export default TypingIndicator;
