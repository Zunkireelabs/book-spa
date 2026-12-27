import React, { useId } from 'react';
import Icon from '../../../../components/AppIcon';

// One message in Outreach → Rules: a short row (title, help, status, switch) that opens its form underneath.
const MessageRow = ({ title, help, status, control, open, onToggleOpen, children }) => {
  const id = useId();
  return (
    <section>
      <div className="flex items-center gap-4 p-4">
        <button type="button" aria-expanded={open} aria-controls={id} onClick={onToggleOpen} className="flex flex-1 min-w-0 items-center gap-3 rounded-2lg text-left">
          <Icon name="ChevronRight" size={16} className={`shrink-0 text-foreground-icon-secondary transition-transform motion-reduce:transition-none ${open ? 'rotate-90' : ''}`} />
          <span className="min-w-0 flex-1">
            <span className="block text-body-medium text-text-primary">{title}</span>
            <span className="block text-caption-1-medium text-text-secondary">{help}</span>
          </span>
          {status && <span className="shrink-0 text-caption-1-medium text-text-tertiary max-sm:hidden">{status}</span>}
        </button>
        {control}
      </div>
      <div id={id} hidden={!open} className="px-4 pb-5 sm:pl-11 space-y-4">{children}</div>
    </section>
  );
};

export default MessageRow;
