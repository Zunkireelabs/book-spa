import React, { useEffect, useMemo, useRef, useState } from 'react';
import SearchBox from './SearchBox';
import { CONTROL } from './PanelFormKit';
import Icon from '../AppIcon';
import PickShell from './PickShell';
import { useMediaQuery } from './BottomSheet';
import { usePickerList, useServerCustomerSearch } from '../../lib/pickerData';
import { PICK_REASON, PICK_REASON_PROFILE, searchCustomers } from '../../utils/customerPick';
import { formatPhoneGrouped } from '../../utils/phone';

// Leading circle (mockup scenes 3-4): ＋ tinted = new customer, 🚶 amber = walk-in, initial on green = a customer; 'picked' = the initial on solid green (the chosen customer).
const initial = (n) => (String(n || '?').trim()[0] || '?').toUpperCase();
export const Avatar = ({ type, name }) => (
  <span aria-hidden="true" className={`size-10 rounded-2lg shrink-0 flex items-center justify-center text-body-medium ${type === 'walkin' ? 'bg-background-tertiary-default text-foreground-icon-secondary' : type === 'new' || type === 'picked' ? 'bg-linear-to-b from-accent-500 to-accent-600 text-white' : 'bg-accent-50 text-accent-700'}`}>
    {type === 'walkin' ? <Icon name="Footprints" size={20} /> : type === 'new' ? <Icon name="UserPlus" size={20} /> : initial(name)}
  </span>
);
const grouped = (p) => (p ? formatPhoneGrouped(p) : '');

// ONE customer control (ZNLY-327), like ServicePickRow / StaffPickRow: a closed row → desktop popover / phone sheet.
// List order: New customer · Walk-in · customers (search by name or phone narrows it). `onPick` gets
// { kind: 'new', seed: '<typed search text>' } | { kind: 'walkin' } | { kind: 'existing', customer }.
// `kind` = what is picked now (null = nothing yet). Walk-in = no profile at all; the caller shows its optional Name field.
const SHOWN = 8;
const NONE = [];

const CustomerPickRow = ({ kind = null, name = '', phone = '', branchId = null, customers: preloaded = null, onPick, invalid = false, required = true, disabled = false, title = 'Customer for the booking', sub = '', showWalkIn = true, renderTrigger = null, openSignal = 0, locked = false }) => {  // locked: a chosen customer shows as a plain card (no dropdown); the caller offers its own Edit
  // ZNLY-474: the branch's customers come from the shared picker store (ready before this opens), not a fetch of its own.
  const store = usePickerList('customers', branchId, !preloaded);
  const customers = preloaded || store.data || NONE;
  const ready = !!preloaded || store.ready;

  const empty = !kind;
  const tone = `${invalid && empty ? 'border-error ring-2 ring-error/20 bg-surface' : empty && !required ? 'border-dashed border-border bg-surface' : 'border-border bg-surface'} px-4! py-2.5! min-h-[56px]! gap-3`; // a little roomier than the service / staff rows: the customer is the one the visit is about
  const renderPicker = (close) => (
    <CustomerList kind={kind} customers={customers} ready={ready} branchId={branchId} title={title} sub={sub} showWalkIn={showWalkIn} onPick={(c) => { onPick(c); close(); }} />
  );
  const content = (
    <>
      {empty ? <span className={`flex-1 text-body-regular ${required ? 'text-text-primary' : 'text-text-secondary'}`}>{showWalkIn ? '＋ Pick a customer or Walk-in' : '＋ Pick a customer'}</span>
        : kind === 'walkin' ? (
          <>
            <Avatar type="walkin" />
            <span className="flex-1 min-w-0">
              <span className="block truncate text-body-medium text-text-primary">Walk-in</span>
              <span className="block truncate text-caption-1-regular text-text-secondary">No customer profile</span>
            </span>
          </>
        ) : kind === 'existing' ? (
          <>
            <Avatar type={locked ? 'picked' : 'existing'} name={name} />
            <span className="flex-1 min-w-0">
              <span className="block truncate text-body-medium text-text-primary">{name || 'Customer'}</span>
              {phone && <span className="block truncate text-caption-1-regular text-text-secondary">{grouped(phone)}</span>}
            </span>
          </>
        ) : (
          <>
            <Avatar type="new" />
            <span className="flex-1 min-w-0">
              <span className="block truncate text-body-medium text-text-primary">{name.trim() || 'New customer'}</span>
              <span className="block truncate text-caption-1-regular text-text-secondary">{name.trim() ? 'New customer' : 'Enter the details below'}</span>
            </span>
          </>
        )}
    </>
  );
  if (locked && !empty) return <div data-customer-card className={`w-full flex items-center border rounded-2lg text-left shadow-xs ${tone}`}>{content}<Icon name="CheckCircle" size={20} className="shrink-0 text-accent-600" aria-label="Selected" /></div>;
  return (
    <PickShell inline={!renderTrigger} tone={tone} title={title} renderPicker={renderPicker} disabled={disabled} renderTrigger={renderTrigger} openSignal={openSignal}
      belowRow={invalid && empty ? <p className="mt-1.5 px-0.5 text-caption-1-regular text-error" role="alert">{showWalkIn ? PICK_REASON : PICK_REASON_PROFILE}</p> : null}>
      {content}
    </PickShell>
  );
};

  // Mockup rows: avatar · name / sub · ✓ on the picked row (tinted background). A button, not a radio: no selection circle.
const Row = ({ id, label, sub, checked, onChange, avatar }) => (
    <button type="button" data-pick-none data-pick-id={id} aria-label={typeof label === 'string' ? label : id} aria-pressed={checked} onClick={onChange}
      className={`w-[calc(100%-1rem)] mx-2 flex items-center gap-3 px-2 py-2 min-h-[56px] rounded-2lg text-left transition-colors ${checked ? 'bg-accent-50' : 'hover:bg-dropdown-item-hover-background'}`}>
      {avatar}
      <span className="flex-1 min-w-0">
        <span className="block truncate text-body-medium text-text-primary">{label}</span>
        {sub && <span className="block truncate text-caption-1-regular text-text-secondary">{sub}</span>}
      </span>
      {checked && <Icon name="Check" size={18} className="shrink-0 text-accent-600" />}
    </button>
  );

const CustomerList = ({ kind, customers, ready = true, branchId = null, title, sub, showWalkIn, onPick }) => {
  const [q, setQ] = useState('');
  const isPhone = useMediaQuery('(max-width: 767.98px)');
  const inputRef = useRef(null);
  useEffect(() => { if (!isPhone) inputRef.current?.focus(); }, [isPhone]); // never auto-focus on a phone: the keyboard would cover the list
  const searching = q.trim().length > 0;
  const local = useMemo(() => (searching ? searchCustomers(customers, q, SHOWN) : NONE), [searching, customers, q]);
  // The list is still loading, OR it has no match (a customer added on another device may not be in it yet): also ask the server, one bounded request.
  const server = useServerCustomerSearch(branchId, q, searching && (!ready || local.length === 0));
  const hits = useMemo(() => {
    if (!server.rows.length) return local;
    const seen = new Set(local.map((c) => c.id));
    return [...local, ...server.rows.filter((c) => !seen.has(c.id))].slice(0, SHOWN);
  }, [local, server.rows]);
  const waiting = searching && server.pending && hits.length === 0;
  // Not searching: the branch's most recently booked customers (shared store, already preloaded), so a regular is one tap.
  const recentIds = usePickerList('recent', branchId).data || NONE;
  const recent = useMemo(() => {
    if (searching) return NONE;
    const byId = new Map(customers.map((c) => [c.id, c]));
    return recentIds.map((id) => byId.get(id)).filter(Boolean);
  }, [searching, customers, recentIds]);
  return (
    <div className="pb-2">
      <div className="px-4 pt-4 pb-3 pr-14 md:hidden">
        <h3 className="font-heading text-headline-medium text-text-primary">{title}</h3>
        {sub && <p className="text-body-regular text-text-secondary">{sub}</p>}
      </div>
      <div className="px-4 pt-2 pb-2 sticky top-0 bg-surface z-10">
        <SearchBox ref={inputRef} value={q} onChange={setQ} placeholder="Search name or phone…" ariaLabel="Search customers" className="w-full" />
      </div>
      <Row id="new" avatar={<Avatar type="new" />} label="New customer" sub={searching ? `Add “${q.trim()}” as a new customer` : 'Name and phone'} checked={kind === 'new'} onChange={() => onPick({ kind: 'new', seed: q.trim() })} />
      {showWalkIn && <Row id="walkin" avatar={<Avatar type="walkin" />} label="Walk-in" sub="No customer profile" checked={kind === 'walkin'} onChange={() => onPick({ kind: 'walkin' })} />}
      {recent.length > 0 && <>
      <div className="px-4 pt-3 pb-1 text-caption-1-semibold uppercase tracking-wide text-text-tertiary">Recent customers</div>
      {recent.map((c) => <Row key={c.id} id={c.id} avatar={<Avatar type="existing" name={c.full_name} />} label={c.full_name} sub={c.phone ? grouped(c.phone) : (c.email || '')} checked={false} onChange={() => onPick({ kind: 'existing', customer: c })} />)}
      </>}
      {searching && <>
      <div className="px-4 pt-3 pb-1 text-caption-1-semibold uppercase tracking-wide text-text-tertiary">Matches</div>
      {waiting ? <p className="px-4 py-6 text-body-regular text-text-secondary text-center">Searching…</p> : hits.length === 0
        ? <p className="px-4 py-6 text-body-regular text-text-secondary text-center">No customer matches “{q.trim()}”.</p>
        : hits.map((c) => <Row key={c.id} id={c.id} avatar={<Avatar type="existing" name={c.full_name} />} label={c.full_name} sub={c.phone ? grouped(c.phone) : (c.email || '')} checked={false} onChange={() => onPick({ kind: 'existing', customer: c })} />)}
      </>}
    </div>
  );
};

export default CustomerPickRow;
