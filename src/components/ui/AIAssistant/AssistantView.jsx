import React, { useEffect, useRef } from 'react';
import ChatMessage from './ChatMessage';
import TypingIndicator from './TypingIndicator';
import { AssistantWelcome, AssistantComposer, AssistantStarters } from './AssistantParts';

// How the Assistant looks, full page or docked (the 400px side panel). Every app that has an Assistant draws it with this.
const AssistantView = ({ docked = false, messages, isTyping = false, onSend, name, questions, hint, scopes }) => {
  const endRef = useRef(null);
  const isNew = !messages.length && !isTyping;
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages.length, isTyping]);
  const thread = (
    <>
      {messages.map((message, i) => <ChatMessage key={message.id ?? i} message={message} />)}
      {isTyping && <TypingIndicator />}
      <div ref={endRef} />
    </>
  );
  const field = 'border border-separator-border bg-background-primary-default';

  if (docked) {
    return (
      <div className="flex min-h-0 flex-1 flex-col px-4 pb-3">
        {isNew ? (
          <div className="flex flex-1 flex-col justify-end gap-5 overflow-y-auto pb-20">
            <AssistantWelcome name={name} hint={hint} left />
            <AssistantStarters questions={questions} onPick={onSend} />
          </div>
        ) : (
          <div className="flex flex-1 flex-col gap-3.5 overflow-y-auto overscroll-contain py-4 text-sm leading-normal">{thread}</div>
        )}
        <AssistantComposer busy={isTyping} onSend={onSend} scopes={scopes} />
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 bg-background-primary-default p-2.5">
      <section className="flex min-w-0 flex-1 flex-col rounded-[20px] border border-separator-border bg-background-primary-default p-2.5">
        {isNew ? (
          <div className="mx-auto flex w-full max-w-[880px] flex-1 flex-col justify-center gap-20 overflow-y-auto px-3">
            <AssistantWelcome name={name} hint={hint} />
            <AssistantComposer busy={isTyping} onSend={onSend} scopes={scopes} className={field} />
          </div>
        ) : (
          <>
            <div className="mx-auto flex w-full max-w-[880px] flex-1 flex-col gap-3.5 overflow-y-auto overscroll-contain px-3 py-3 text-sm leading-normal">{thread}</div>
            <div className="mx-auto w-full max-w-[880px] shrink-0 px-3"><AssistantComposer busy={isTyping} onSend={onSend} scopes={scopes} className={`mb-6 ${field}`} /></div>
          </>
        )}
      </section>
    </div>
  );
};

export default AssistantView;
