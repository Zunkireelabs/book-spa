import React from 'react';
import { AssistantLabel } from './ChatMessage';

const TypingIndicator = () => (
  <div className="self-start" aria-label="Assistant is typing">
    <AssistantLabel />
    <div className="flex items-center gap-1 py-1">
      <span className="size-1.5 rounded-full bg-text-tertiary animate-bounce" />
      <span className="size-1.5 rounded-full bg-text-tertiary animate-bounce [animation-delay:150ms]" />
      <span className="size-1.5 rounded-full bg-text-tertiary animate-bounce [animation-delay:300ms]" />
    </div>
  </div>
);

export default TypingIndicator;
