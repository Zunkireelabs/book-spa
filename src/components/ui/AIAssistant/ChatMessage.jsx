import React from 'react';
import Icon from '../../AppIcon';

// Mockup 1B / 3E: my message is a light-green bubble on the right; the Assistant's is plain text under a small "Assistant" label.
export const AssistantLabel = () => (
  <div className="mb-1 flex items-center gap-1.5 text-xs text-text-tertiary">
    <i className="flex size-5 items-center justify-center rounded-full bg-accent-50 text-accent-500"><Icon name="Sparkles" size={12} /></i>
    Assistant
  </div>
);

const ChatMessage = ({ message }) => (
  message.role === 'user' ? (
    <div className="max-w-[82%] self-end whitespace-pre-wrap rounded-[16px_16px_4px_16px] bg-accent-50 px-[13px] py-[9px] text-[#173f22]">
      {message.content}
    </div>
  ) : (
    <div className="max-w-[92%] self-start text-text-primary">
      <AssistantLabel />
      <p className="whitespace-pre-wrap">{message.content}</p>
    </div>
  )
);

export default ChatMessage;
