import React from 'react';
import Icon from 'components/AppIcon';

// The app's one KPI card (BoardUI "plain" stat card): soft tile, icon chip, label, big value row, small caption.
// `children` is the value row (numbers, units, delta pills); `line` is the caption under it. onClick makes it a button.
const StatCard = ({ icon, label, children, line, onClick, className = '' }) => {
  const Root = onClick ? 'button' : 'section';
  return (
    <Root {...(onClick ? { type: 'button', onClick } : {})}
      className={`flex min-w-0 flex-col items-start gap-3 rounded-2xl bg-background-secondary-default p-4 text-left ${onClick ? 'hover:bg-background-secondary-hover transition-colors' : ''} ${className}`}>
      {icon && <span className="flex items-center rounded-md bg-stat-card-icon-background p-1.5"><Icon name={icon} size={20} className="text-foreground-icon-primary" /></span>}
      <div className="flex w-full flex-col gap-0.5">
        <p className="text-body-medium text-text-secondary">{label}</p>
        <div className="flex w-full flex-wrap items-baseline gap-2 text-title-1-medium text-text-primary tabular-nums">{children}</div>
        {line && <p className="text-caption-1-regular text-text-tertiary wrap-break-word">{line}</p>}
      </div>
    </Root>
  );
};

export default StatCard;
