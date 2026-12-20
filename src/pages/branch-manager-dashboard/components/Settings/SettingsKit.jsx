import React, { useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from '../../../../components/AppIcon';
import Button from '../../../../components/ui/Button';

// The one look for the inside of a settings page: a bordered card, optionally titled, of rows.
export const settingsCard = 'rounded-2xl border border-border-button-default';

export const SettingsCard = ({ title, help, children, className = '', ...rest }) => (
  <section className={`flex flex-col gap-2 ${className}`} {...rest}>
    {title && (
      <div>
        <h3 className="text-body-medium text-text-primary">{title}</h3>
        {help && <p className="text-caption-1-medium text-text-secondary">{help}</p>}
      </div>
    )}
    <div className={`${settingsCard} divide-y divide-separator-border`}>{children}</div>
  </section>
);

// Name and help on the left, the control on the right.
export const SettingsRow = ({ title, help, htmlFor, children, ...rest }) => {
  const Title = htmlFor ? 'label' : 'p';
  return (
    <div className="flex items-center justify-between gap-4 p-4" {...rest}>
      <div className="min-w-0">
        <Title htmlFor={htmlFor} className="block text-body-medium text-text-primary">{title}</Title>
        {help && <p className="text-caption-1-medium text-text-secondary">{help}</p>}
      </div>
      {children && <div className="shrink-0">{children}</div>}
    </div>
  );
};

export const SettingsError = ({ children, onDismiss }) => (
  <div role="alert" className="flex items-center gap-2 rounded-xl border border-error/20 bg-error/10 p-3 text-body-regular text-error">
    <Icon name="AlertCircle" size={16} className="shrink-0" />
    <span className="min-w-0 flex-1">{children}</span>
    {onDismiss && <Button variant="ghost" size="xs" iconOnly iconName="X" aria-label="Dismiss" onClick={onDismiss} />}
  </div>
);

// A page's main button sits in the page header bar (`#area-header-actions`, right-aligned). Rendered in place when there is no such line.
export const SettingsAction = ({ children }) => {
  const [slot, setSlot] = useState(null);
  useLayoutEffect(() => { setSlot(document.getElementById('area-header-actions')); }, []);
  return slot ? createPortal(children, slot) : <div className="flex justify-end">{children}</div>;
};
