import React, { useState, useRef, useEffect } from 'react';
import Icon from '../../AppIcon';
import Button from 'components/ui/Button';

const ChatInput = ({ onSend, disabled }) => {
  const [value, setValue] = useState('');
  const textareaRef = useRef(null);

  // Auto-resize textarea
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 120)}px`;
    }
  }, [value]);

  const handleSubmit = () => {
    const trimmed = value.trim();
    if (trimmed && !disabled) {
      onSend(trimmed);
      setValue('');
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  // Mockup 1B / 3E: one rounded box, the text on top and the green send button bottom-right.
  return (
    <div className="m-3 flex flex-col gap-2.5 rounded-xl border border-border py-2.5 pl-3.5 pr-2.5 shadow-[0_1px_2px_rgba(0,0,0,.03)] focus-within:border-accent-300">
      <textarea
        ref={textareaRef}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder="Ask about bookings, staff, sales…"
        aria-label="Message the Assistant"
        disabled={disabled}
        rows={1}
        className="resize-none bg-transparent text-sm text-text-primary placeholder:text-text-tertiary outline-none disabled:opacity-50"
        style={{ maxHeight: '120px' }}
      />
      <div className="flex items-center">
        <Button size="sm" iconOnly iconName="Send" aria-label="Send" onClick={handleSubmit} disabled={disabled || !value.trim()} className="ml-auto" />
      </div>
    </div>
  );
};

export default ChatInput;
