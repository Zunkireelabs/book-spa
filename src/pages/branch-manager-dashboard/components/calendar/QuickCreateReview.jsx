import Button from 'components/ui/Button';
import { LinkButton } from 'components/base/buttons/link-button';
import React from 'react';
import Icon from '../../../../components/AppIcon';
import { StaffIcon } from '../../../../components/GenderAvatars';

// New booking, step 3 (mockup 1): one summary card (date line with Change, a row per service, total), then the add actions.
// Display only: the rows come from the panel's own state, nothing here writes data. Tapping a service row goes back to What to change it.
const QuickCreateReview = ({ who, onChangeWho, dateLine, onChangeDate, editingDate = false, rows, onEditService, onAddService, onBackToBack, onAddGuest, totalLine, totalPrice }) => (
  <div className="space-y-3" data-qc-review>
    <div className="rounded-xl border border-border bg-surface divide-y divide-border">
      {who && (
        <div className="flex items-center gap-2.5 px-3.5 py-3 text-body-medium text-text-primary" data-qc-review-who>
          <Icon name="User" size={16} className="text-text-tertiary shrink-0" />
          <span className="flex-1 min-w-0 truncate font-body-medium">{who}</span>
          {onChangeWho && <LinkButton size="small" onClick={onChangeWho}>Change</LinkButton>}
        </div>
      )}
      {/* While the date and time fields are open above, the line would only repeat them. */}
      {!editingDate && <div className="flex items-center gap-2.5 px-3.5 py-3 text-body-medium text-text-primary">
        <Icon name="Calendar" size={16} className="text-text-tertiary shrink-0" />
        <span className="flex-1 min-w-0 truncate font-body-medium">{dateLine || 'Pick a date and time'}</span>
        <LinkButton size="small" onClick={onChangeDate}>Change</LinkButton>
      </div>}
      {rows.map((r) => (
        <button key={r.key} type="button" onClick={onEditService ? () => onEditService(r.key) : undefined} disabled={!onEditService} aria-label={`Change ${r.name}`}
          className="flex w-full items-center gap-3 px-3.5 py-3 text-left hover:bg-background disabled:hover:bg-transparent spa-transition-fast">
          <span className="flex-1 min-w-0">
            <span className="block truncate text-body-medium font-medium text-text-primary">{r.name}</span>
            <span className="flex items-center gap-2 min-w-0 text-caption-1-medium text-text-secondary tabular-nums">
              {r.time && <span className="shrink-0">{r.time}</span>}
              {r.staff && <span className={`inline-flex items-center gap-1 min-w-0 font-semibold ${r.noStaff ? 'text-warning' : ''}`}>{!r.noStaff && <StaffIcon size={16} />}<span className="truncate">{r.staff}</span></span>}
            </span>
          </span>
          {r.price ? <span className="shrink-0 text-body-medium tabular-nums text-text-primary">{r.price}</span> : null}
        </button>
      ))}
      {totalLine ? (
        <div className="flex items-center gap-2 px-3.5 py-2.5 bg-background rounded-b-xl" data-qc-total>
          <span className="flex-1 text-caption-1-medium text-text-secondary">{totalLine}</span>
          {totalPrice ? <span className="text-body-medium font-body-medium text-text-primary">{totalPrice}</span> : null}
        </div>
      ) : null}
    </div>
    <div className="flex flex-wrap gap-2">
      {[[onAddService, 'data-add-service', 'Plus', 'Add service'], [onBackToBack, 'data-back-to-back', 'Repeat', 'Back to back'], [onAddGuest, 'data-add-guest-review', 'UserPlus', 'Add a guest']].filter(([fn]) => fn).map(([fn, attr, icon, label]) => (
        <Button key={label} variant="secondary" size="small" iconName={icon} iconSize={15} onClick={fn} {...{ [attr]: true }}>{label}</Button>
      ))}
    </div>
  </div>
);

export default QuickCreateReview;
