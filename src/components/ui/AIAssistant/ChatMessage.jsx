import React from 'react';
import { RiSparklingLine } from '@remixicon/react';
import { AgentMessage } from 'components/application/agent-chat/agent-chat-message';

// The Assistant's small label above its reply.
export const AssistantLabel = () => (
  <div className="mb-1 flex items-center gap-1.5 px-1 text-caption-1-regular text-text-tertiary">
    <i className="flex size-5 items-center justify-center rounded-full bg-background-secondary-default text-primary"><RiSparklingLine className="size-3" aria-hidden /></i>
    Assistant
  </div>
);

// BoardUI Agent Message: my message is a white card on the right; the Assistant's reply is plain text with copy / read-aloud on hover.
const ChatMessage = ({ message }) => (
  message.role === 'user' ? (
    <AgentMessage role="user" text={message.content} />
  ) : (
    <div className="max-w-[92%] self-start">
      <AssistantLabel />
      <AgentMessage role="assistant" text={message.content} at={message.timestamp ? new Date(message.timestamp).getTime() : undefined} />
    </div>
  )
);

export default ChatMessage;
