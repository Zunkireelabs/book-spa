import NumberField from './NumberField';
import { nepalToday } from '../../utils/nepalTime';
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import Icon from '../AppIcon';
import SidePanel, { PANEL_WIDTH_BOOKING } from './SidePanel';
import { useMenuNav } from './useMenuNav';
import CustomSelect from './CustomSelect';
import usePopoverIntoView from '../../hooks/usePopoverIntoView';
import MiniMonthCalendar from '../../pages/branch-manager-dashboard/components/calendar/MiniMonthCalendar';
import TimeBoxInput from './TimeBoxInput';
import Tooltip from 'components/ui/Tooltip';
import ModalShell from './ModalShell';
import { CONTROL, CONTROL_ERROR } from './control';
import Button from 'components/ui/Button';
import { SegmentedControl, SegmentedControlItem } from 'components/base/segmented-control/segmented-control';
import { RadioGroup } from 'components/base/radio/radio';
import { RadioCard } from 'components/base/radio/radio-card';
import { Switch } from 'components/base/switch/switch';
import { Tabs, TabList, Tab } from 'components/base/tabs/tabs';

// Shared building blocks for the calendar's block / transfer forms so they look and behave like quick-create:
// 13px labels, 40px controls, a "Mon 12 Oct" date button with the mini-month popover, a 12-hour time picker snapped to
// 10 minutes, the ink segmented control, and a SidePanel (docked overlay) shell with a sticky footer and the inline
// dirty-draft confirm. `PanelShell` also renders the same form as a centered modal (`variant="modal"`) for any caller
// that isn't the calendar.

export { CONTROL } from './control';

export const addMinutes = (time24, minutes) => {
  const [h, m] = time24.split(':').map(Number);
  const total = (((h * 60 + m + minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};

// 'Mon 12 Oct' (add the year when it isn't the current one).
export const formatShortDate = (ymd, withYear = false) => {
  if (!ymd) return '';
  const d = new Date(`${ymd}T00:00:00`);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}) }).replace(',', '');
};

// `error` (field-level): red 12px text under the control. Pair it with `controlA11y(id, error)` on the control so it gets
// aria-invalid / aria-describedby and a red border; `id` ties the message to the control.
export const Field = ({ label, required, hint, error, id, labelExtra, children, className = '' }) => (
  <div className={className}>
    {label && (
      <div className="flex items-baseline justify-between gap-3 mb-1.5">
        <label htmlFor={id} className="block font-body font-body-medium text-body-medium text-text-primary">
          {label} {required && <span className="text-error">*</span>}
        </label>
        {labelExtra}
      </div>
    )}
    {children}
    {error && <p id={id ? `${id}-error` : undefined} role="alert" className="mt-1.5 text-caption-1-medium text-error">{error}</p>}
    {!error && hint && <p className="mt-1.5 text-caption-1-medium text-text-secondary">{hint}</p>}
  </div>
);

export const controlA11y = (id, error) => ({
  id,
  'aria-invalid': error ? true : undefined,
  'aria-describedby': error ? `${id}-error` : undefined,
});
export { CONTROL_ERROR } from './control';

export const TextInput = React.forwardRef(function TextInput({ error, ...props }, ref) { return <input ref={ref} type="text" {...props} className={`${CONTROL} ${error ? CONTROL_ERROR : ''} ${props.className || ''}`} />; });

// Money amount: "NPR" prefix inside the field, tabular figures, no negatives, at most 2 decimals. `value` is the raw string.
export const sanitizeMoney = (raw) => {
  const cleaned = String(raw ?? '').replace(/[^\d.]/g, '');
  const [int, ...rest] = cleaned.split('.');
  return rest.length ? `${int}.${rest.join('').slice(0, 2)}` : int;
};
export const MoneyInput = React.forwardRef(function MoneyInput({ value, onChange, error, className = '', ...props }, ref) { return (
  <div className="relative">
    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-body-medium text-text-tertiary pointer-events-none">NPR</span>
    <input
      ref={ref}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      {...props}
      value={value}
      onChange={(e) => onChange(sanitizeMoney(e.target.value))}
      className={`${CONTROL} pl-11 font-data tabular-nums ${error ? CONTROL_ERROR : ''} ${className}`}
    />
  </div>
); });
export const NumberInput = (props) => <NumberField {...props} />; // the BoardUI NumberField (ui/NumberField.jsx)

export const SelectField = ({ value, onChange, options, placeholder, disabled }) => (
  <CustomSelect value={value} onChange={onChange} options={options} placeholder={placeholder} disabled={disabled} size="md" />
);

// Light pill segmented control: white selected pill on grey, same as the calendar's Zoom / 12h-24h toggles (Individual / Group etc.).
// iconOnly: each option shows its icon; the label shows as a tooltip on hover (and stays the button's accessible name).
export const Segmented = ({ options, value, onChange, disabled, iconOnly = false }) => (
  <SegmentedControl
    aria-label="Options"
    isDisabled={disabled}
    selectedKeys={[String(value)]}
    onSelectionChange={(keys) => { const k = [...keys][0]; const o = options.find(([val]) => String(val) === k); if (o) onChange(o[0]); }}
    className={iconOnly ? '' : 'w-full'}
  >
    {options.map(([val, label, iconName]) => (
      <Tooltip key={String(val)} label={iconOnly ? label : null} className="contents">
        <SegmentedControlItem id={String(val)} aria-label={iconOnly ? label : undefined} className={`gap-1.5 ${iconOnly ? '' : 'flex-1'}`}>
          {iconName && (typeof iconName === 'string' ? <Icon name={iconName} size={18} className="shrink-0" /> : iconName)}
          {!iconOnly && label}
        </SegmentedControlItem>
      </Tooltip>
    ))}
  </SegmentedControl>
);

// Equal-fit tab bar, same style as the booking panel's (primary underline, icon + label).
// Radio cards (a short list of plans): role=radiogroup, arrow keys move the choice, one card per row.
export const RadioCards = ({ options, value, onChange, label, id, error }) => (
  <RadioGroup
    id={id}
    aria-label={label}
    aria-invalid={error ? true : undefined}
    aria-describedby={error && id ? `${id}-error` : undefined}
    value={value == null || value === '' ? null : String(value)}
    onChange={(k) => { const o = options.find((x) => String(x.value) === k); if (o) onChange(o.value); }}
    className="flex flex-col gap-2"
  >
    {options.map((o) => <RadioCard key={o.value} value={String(o.value)} title={o.title} description={o.detail} />)}
  </RadioGroup>
);

// The bare switch (also used inside tables, where there is no label row beside it).
export const SwitchButton = ({ checked, onChange, id, labelledBy, ariaLabel, disabled }) => (
  <Switch
    id={id}
    isSelected={!!checked}
    onChange={onChange}
    aria-labelledby={labelledBy}
    aria-label={ariaLabel}
    isDisabled={disabled}
  />
);

// Switch row (label + description on the left, a switch on the right), the kit's way to toggle a setting.
export const SwitchRow = ({ label, description, checked, onChange, id, disabled }) => (
  <div className="flex items-start justify-between gap-4 border border-border rounded-xl px-3 py-2.5">
    <div className="min-w-0">
      <p id={id ? `${id}-label` : undefined} className="text-body-medium font-body-medium text-text-primary">{label}</p>
      {description && <p className="mt-0.5 text-caption-1-medium text-text-secondary">{description}</p>}
    </div>
    <SwitchButton checked={checked} onChange={onChange} id={id} labelledBy={id ? `${id}-label` : undefined} disabled={disabled} />
  </div>
);

// Quantity stepper: − n +, bounded by min / max, typing digits is allowed.
export const Stepper = ({ value, onChange, onBlur, min = 1, max, id, ariaLabel = 'Quantity', error }) => {
  const n = Number(value) || 0;
  const clamp = (v) => Math.max(min, max != null ? Math.min(max, v) : v);
  return (
    <div className={`inline-flex items-stretch h-10 max-md:h-11 border rounded-xl overflow-hidden ${error ? 'border-error' : 'border-border'}`}>
      <Button variant="ghost" size="md" iconOnly iconName="Minus" aria-label="Decrease" disabled={n <= min} onClick={() => onChange(String(clamp(n - 1)))} />
      <input
        id={id}
        aria-label={ariaLabel}
        aria-invalid={error ? true : undefined}
        inputMode="numeric"
        value={value}
        onBlur={onBlur}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 5))}
        className="w-14 text-center text-body-medium font-data tabular-nums text-text-primary bg-surface border-x border-border focus:outline-hidden focus:ring-2 focus:ring-inset focus:ring-accent-500/30"
      />
      <Button variant="ghost" size="md" iconOnly iconName="Plus" aria-label="Increase" disabled={max != null && n >= max} onClick={() => onChange(String(clamp(n + 1)))} />
    </div>
  );
};

// "⋯" overflow menu for a panel header: items [{ key, label, icon, run, disabled, reason, danger }]. Same menu behaviour as elsewhere
// (↑ ↓ Home End, Esc / outside click / Tab close, focus returns to the trigger). Renders nothing when there are no items.
export const OverflowMenu = ({ items, label = 'More actions' }) => {
  const [open, setOpen] = useState(false);
  const menuRef = useRef(null);
  const triggerRef = useRef(null);
  useMenuNav({ open, onClose: () => setOpen(false), menuRef, triggerRef });
  if (!items || items.length === 0) return null;
  return (
    <div className="relative">
      <Button
        ref={triggerRef}
        variant="ghost"
        size="sm"
        iconOnly
        iconName="MoreHorizontal"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      />
      {open && (
        <div ref={menuRef} role="menu" className="absolute right-0 top-full mt-1 w-56 bg-surface border border-border rounded-xl shadow-spa-elevated py-1 z-dropdown">
          {items.map((it) => (
            <Tooltip key={it.key} label={it.disabled ? it.reason : undefined} className="contents"><Button
              variant="ghost"
              size="sm"
              role="menuitem"
              disabled={it.disabled}
              onClick={() => { setOpen(false); it.run(); }}
              className={`w-full justify-start ${it.danger ? 'text-error' : ''}`}
            >
              {it.icon && <Icon name={it.icon} size={14} className={it.danger ? 'text-error' : 'text-text-tertiary'} />}
              <span className="flex-1 text-left">{it.label}</span>
            </Button></Tooltip>
          ))}
        </div>
      )}
    </div>
  );
};

export const TabBar = ({ tabs, value, onChange }) => (
  <div className="sticky top-0 z-10 bg-surface border-b border-border">
    <Tabs selectedKey={value} onSelectionChange={(k) => onChange(String(k))} className="gap-0">
      <TabList aria-label="Sections" className="border-b-0">
        {tabs.map((tab) => (
          <Tab key={tab.id} id={String(tab.id)} className="flex-1 justify-center">
            {tab.icon && <Icon name={tab.icon} size={14} />}
            <span>{tab.label}</span>
          </Tab>
        ))}
      </TabList>
    </Tabs>
  </div>
);

export const InlineError = ({ message }) => (message ? (
  <div role="alert" className="flex items-start gap-2 px-3 py-2 rounded-xl bg-error/10 border border-error/20">
    <Icon name="AlertCircle" size={14} className="text-error mt-0.5 shrink-0" />
    <span className="font-body text-body-medium text-error">{message}</span>
  </div>
) : null);

export const InlineWarning = ({ message, icon = 'AlertTriangle' }) => (message ? (
  <div role="alert" className="flex items-start gap-2 px-3 py-2 rounded-xl bg-error/10 border border-error/20">
    <Icon name={icon} size={14} className="text-error mt-0.5 shrink-0" />
    <span className="font-body text-body-medium text-error">{message}</span>
  </div>
) : null);

// "Mon 12 Oct" button + mini-month popover.
export const DateField = ({ value, onChange, label, required, disabled, hint, min, max, id, error }) => {
  const [open, setOpen] = useState(false);
  const popIntoView = usePopoverIntoView(open);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); setOpen(false); } };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);
  const todayYmd = nepalToday(); // the spa's day, not the device's
  return (
    <Field label={label} required={required} hint={hint} error={error} id={id}>
      <div className="relative" ref={ref}>
        <Button
          variant="secondary"
          id={id}
          aria-invalid={error ? true : undefined}
          aria-describedby={error && id ? `${id}-error` : undefined}
          disabled={disabled}
          onClick={() => setOpen((v) => !v)}
          aria-haspopup="dialog"
          aria-expanded={open}
          className={`w-full justify-start ${error ? 'ring-1 ring-error' : ''}`}
        >
          <Icon name="Calendar" size={14} className="shrink-0 text-text-tertiary" />
          <span className="truncate">{value ? formatShortDate(value) : 'Pick a date'}</span>
        </Button>
        {open && (
          <div ref={popIntoView} className="absolute left-0 top-full mt-1 bg-surface border border-border rounded-xl shadow-spa-elevated z-dropdown p-3">
            <MiniMonthCalendar
              selectedDate={value || min || todayYmd}
              onDateSelect={(d) => { if ((!min || d >= min) && (!max || d <= max)) { onChange(d); setOpen(false); } }}
            />
          </div>
        )}
      </div>
    </Field>
  );
};

// Time of day on the BoardUI TimeField ("HH:MM" in and out). fromTime/toTime bound it; `step` and `formatTime` no longer apply.
export const TimeField = ({ value, onChange, label, required, disabled, hint, fromTime = '06:00', toTime = '23:50' }) => (
  <TimeBoxInput className="w-full" label={label} required={required} hint={hint} disabled={disabled} value={value} onChange={onChange} minTime={fromTime} maxTime={toTime} />
);

const ghostBtn = 'h-9 max-md:h-11 px-2.5 text-body-medium font-body font-body-medium border border-border rounded-xl hover:bg-background spa-transition-fast whitespace-nowrap disabled:opacity-50';
const primaryBtn = 'h-9 max-md:h-11 px-4 text-body-medium font-body font-body-medium bg-accent-500 text-white rounded-xl hover:bg-accent-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2 whitespace-nowrap';

// Form container: a docked SidePanel (variant="panel") or a centered modal (variant="modal").
//  * footer = [left: optional destructive action + disabled reason] [Cancel (ghost)] [primary]; or `footerOverride`
//    (e.g. the scope chooser); or the inline "Discard changes?" confirm.
//  * `dirty` + `guardRef`: closing (×, Esc, Cancel) or an external switch (guardRef.current(action)) asks first.
export const PanelShell = ({
  variant = 'panel', title, onClose, dirty = false, guardRef, busy = false,
  reason = '', primary, cancelLabel = 'Cancel', footerLeft, footerOverride, hideFooter = false,
  headerExtra, onBack, width, children,
}) => {
  const [confirm, setConfirm] = useState(null); // { action? }
  const requestClose = useCallback(() => {
    if (busy) return;
    if (dirty) setConfirm({}); else onClose?.();
  }, [busy, dirty, onClose]);
  const requestBack = useCallback(() => {
    if (busy) return;
    if (dirty) setConfirm({ action: onBack }); else onBack?.();
  }, [busy, dirty, onBack]);
  useEffect(() => {
    if (!guardRef) return undefined;
    guardRef.current = (action) => { if (dirty) setConfirm({ action }); else action(); };
    return () => { guardRef.current = null; };
  });

  const footerNode = hideFooter ? null : confirm ? (
    <div key="confirm" role="alertdialog" aria-label="Discard changes" className="flex items-center gap-3">
      <p className="flex-1 min-w-0 text-body-medium text-text-primary">Discard your changes?</p>
      <Button variant="secondary" onClick={() => setConfirm(null)}>Keep editing</Button>
      <Button variant="danger" onClick={() => { const c = confirm; setConfirm(null); if (c.action) c.action(); else onClose?.(); }}>Discard</Button>
    </div>
  ) : footerOverride ? (
    <div key="override">{footerOverride}</div>
  ) : (
    <div key="actions" className="flex items-center gap-2">
      {footerLeft}
      <p className="flex-1 min-w-0 text-caption-1-medium text-text-secondary" aria-live="polite">{primary?.loading ? '' : primary?.disabled ? (reason || 'Complete the required fields') : ''}</p>
      <Button variant="secondary" onClick={requestClose} disabled={busy}>{cancelLabel}</Button>
      {primary && (
        <Button onClick={primary.onClick} disabled={primary.disabled} loading={primary.loading}>{primary.label}</Button>
      )}
    </div>
  );

  if (variant === 'panel') {
    return (
      <SidePanel isOpen title={title} onClose={requestClose} onBack={onBack ? requestBack : undefined} footer={footerNode} headerExtra={headerExtra} width={width || PANEL_WIDTH_BOOKING}>
        {children}
      </SidePanel>
    );
  }
  return (
    <ModalShell closeOnEscape={false} onClose={requestClose} className="max-w-md max-h-[90vh] flex flex-col" onClick={(e) => { if (e.target === e.currentTarget) requestClose(); }}>
        <div className="flex items-center justify-between gap-2 px-5 h-14 border-b border-border shrink-0">
          <h3 className="font-heading font-heading-semibold text-headline-medium text-text-primary truncate">{title}</h3>
          <Button variant="ghost" iconOnly iconName="X" aria-label="Close" onClick={requestClose} />
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto">{children}</div>
        {footerNode && <div className="border-t border-border p-4 shrink-0">{footerNode}</div>}
    </ModalShell>
  );
};

// Standard padded body for a form inside the shell.
export const FormBody = ({ children, className = '' }) => <div className={`px-5 py-5 space-y-4 ${className}`}>{children}</div>;

// Hairline summary box (replaces the old purple-tinted info boxes).
export const InfoRows = ({ rows }) => (
  <dl className="border border-border rounded-xl divide-y divide-border text-body-medium">
    {rows.filter(Boolean).map(([k, v, tone]) => (
      <div key={k} className="flex items-center justify-between gap-3 px-3 py-2" style={tone === 'total' ? { borderTopColor: 'rgba(14,13,12,0.25)' } : undefined}>
        <dt className={tone === 'total' ? 'font-semibold text-text-primary' : 'text-text-secondary'}>{k}</dt>
        <dd className={`text-right tabular-nums ${tone === 'amber' ? 'text-warning font-body-medium' : tone === 'error' ? 'text-error font-body-medium' : tone === 'total' ? 'text-text-primary font-semibold' : 'text-text-primary font-body-medium'}`}>{v}</dd>
      </div>
    ))}
  </dl>
);

// List rows for the record whose panel is open ("selected") or that was just created ("flash", fades out after `ms`).
// Usage: const [flashId, flash] = useFlashRow(); flash(newId) after a create; <tr className={rowTone(selected, flashId === id)}> and
// <td className={rowBar(selected || flashId === id)}> on the first cell.
export const useFlashRow = (ms = 2000) => {
  const [flashId, setFlashId] = useState(null);
  const timer = useRef(null);
  const flash = useCallback((id) => {
    clearTimeout(timer.current);
    setFlashId(id);
    timer.current = setTimeout(() => setFlashId(null), ms);
  }, [ms]);
  useEffect(() => () => clearTimeout(timer.current), []);
  return [flashId, flash];
};
export const rowTone = (selected, flashing) => `transition-colors duration-700 ${flashing ? 'bg-primary/12' : selected ? 'bg-primary/4' : 'hover:bg-background/50'}`;
export const rowBar = (on) => (on ? 'shadow-[inset_3px_0_0_0_#2D5A27]' : '');
