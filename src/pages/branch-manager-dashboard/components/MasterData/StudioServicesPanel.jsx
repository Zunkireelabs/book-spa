import React, { useCallback, useEffect, useState } from 'react';
import Icon from 'components/AppIcon';
import Button from 'components/ui/Button';
import FilterBar from 'components/ui/FilterBar';
import ConfirmDialog from 'components/ui/ConfirmDialog';
import { InlineError } from 'components/ui/PanelFormKit';
import { deleteService, fetchActiveCategories, fetchClassesOnCalendar, fetchServicesForManagement, fetchTierPricesByService, toggleServiceActive } from '../../../../services/api';
import { useActiveBranchId, OVERALL_BRANCH_ID } from '../../../../contexts/BranchContext';
import { useViewOnly } from '../../../../contexts/AuthContext';
import { friendlyError } from '../../../../utils/friendlyError';
import { npr, useMinWidth, useToast } from '../Area/listKit';
import AddClassPanel from '../calendar/AddClassPanel';
import ClassTypePanel from '../calendar/ClassTypePanel';
import { WEEKDAYS } from '../calendar/classes';

const TH = 'text-left px-4 py-3 font-body font-body-medium text-sm text-text-secondary';
const TD = 'px-4 py-3 font-body text-sm text-text-secondary';
const kindOf = (t) => (t.is_class ? 'class' : 'private');
const KIND = { class: 'Group class', private: 'Private session' };

// Settings → Classes & sessions of a fitness studio: what it offers. The calendar decides when each class runs. A spa keeps ServiceManagementPanel.
const StudioServicesPanel = () => {
  const viewOnly = useViewOnly();
  const branchId = useActiveBranchId();
  const oneBranch = !!branchId && branchId !== OVERALL_BRANCH_ID;
  const wide = useMinWidth(768);
  const [types, setTypes] = useState(null);
  const [tierPrices, setTierPrices] = useState({});
  const [categories, setCategories] = useState([]);
  const [onCalendar, setOnCalendar] = useState(null); // { [serviceId]: { weekdays, oneOff } }
  const [error, setError] = useState('');
  const [q, setQ] = useState(''); const [kind, setKind] = useState('all'); const [cat, setCat] = useState('all');
  const [editing, setEditing] = useState(null); // 'new' | a class or session
  const [scheduling, setScheduling] = useState(null); // the class being put on the calendar
  const [fresh, setFresh] = useState(null); // just created, not on the calendar yet
  const [deleting, setDeleting] = useState(null);
  const [busy, setBusy] = useState(false);
  const { notify, toastNode } = useToast();

  const load = useCallback(async () => {
    const [list, tiers, cats] = await Promise.all([fetchServicesForManagement({ includeClasses: true }), fetchTierPricesByService(), fetchActiveCategories()]);
    setError(list.error ? friendlyError(list.error, "Couldn't load your classes and sessions.") : '');
    setTypes((old) => list.data || old || []); setTierPrices(tiers.data || {}); setCategories((cats.data || []).map((c) => c.name));
  }, []);
  const loadCalendar = useCallback(async () => {
    if (!branchId) return;
    const r = await fetchClassesOnCalendar(branchId);
    if (r.error) setError(r.error.message);
    setOnCalendar(r.data);
  }, [branchId]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { loadCalendar(); }, [loadCalendar]);

  if (!types) return <p className="py-12 text-center font-body text-sm text-text-secondary">Loading classes and sessions…</p>;

  const rows = types.filter((t) => (kind === 'all' || kindOf(t) === kind) && (cat === 'all' || t.category === cat) && t.name.toLowerCase().includes(q.trim().toLowerCase()));
  const priceOf = (t) => {
    const all = [Number(t.price_npr), ...(t.price_type === 'tiered' ? tierPrices[t.id] || [] : [])];
    const lo = Math.min(...all); const hi = Math.max(...all);
    return lo === hi ? npr(lo) : `${npr(lo)} – ${npr(hi)}`;
  };
  const when = (t) => {
    if (!t.is_class) return 'Any free time';
    if (!onCalendar) return '—';
    const run = onCalendar[t.id];
    return !run ? 'Not scheduled' : run.weekdays.length ? run.weekdays.map((d) => WEEKDAYS[d].slice(0, 3)).join(', ') : 'One time';
  };
  const needsDays = (t) => t.is_class && t.is_active && !!onCalendar && !onCalendar[t.id] && oneBranch && !viewOnly;

  const toggle = async (t) => {
    setBusy(true);
    const r = await toggleServiceActive({ serviceId: t.id, isActive: !t.is_active });
    setBusy(false);
    if (r.error) { notify(friendlyError(r.error, `Couldn't change ${t.name}.`), 'error'); return; }
    notify(!t.is_active ? `${t.name} is on` : t.is_class ? `${t.name} is off. Classes already on the calendar stay.` : `${t.name} is off. Sessions already booked stay.`);
    load();
  };
  const remove = async () => {
    const t = deleting;
    setBusy(true);
    const r = await deleteService({ serviceId: t.id });
    setBusy(false); setDeleting(null);
    if (!r.error) { notify(`${t.name} deleted`); load(); return; }
    const used = r.error.code === 'HAS_BOOKINGS' || /foreign key|23503/i.test(`${r.error.code || ''} ${r.error.message || ''}`);
    notify(used ? `${t.name} has been ${t.is_class ? 'on the calendar' : 'booked'}, so it can't be deleted. Turn it off instead.` : friendlyError(r.error, `Couldn't delete ${t.name}.`), 'error');
  };

  const addDays = (t) => <button type="button" aria-label={`Add ${t.name} to the calendar`} onClick={() => setScheduling(t)} className="h-8 max-md:h-11 px-3 rounded-md border border-border bg-white text-[13px] font-medium text-text-primary hover:bg-background whitespace-nowrap">Add to calendar</button>;
  const onOff = (t) => (
    <button type="button" role="switch" aria-checked={!!t.is_active} aria-label={`${t.name} active`} disabled={busy} onClick={() => toggle(t)} className="w-11 h-11 md:h-6 grid place-items-center shrink-0">
      <span className={`relative inline-flex h-6 w-11 items-center rounded-full spa-transition-fast ${t.is_active ? 'bg-success' : 'bg-border'}`}><span className={`inline-block h-4 w-4 rounded-full bg-white spa-transition-fast transform ${t.is_active ? 'translate-x-6' : 'translate-x-1'}`} /></span>
    </button>
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="font-body text-sm text-text-secondary">Use the calendar to choose when each class runs.</p>
        {!viewOnly && <Button variant="primary" size="sm" iconName="Plus" iconSize={16} onClick={() => setEditing('new')} className="whitespace-nowrap shrink-0">Add class or session</Button>}
      </div>
      <InlineError message={error} />
      {fresh && (
        <div role="status" className="flex flex-wrap items-center gap-3 px-4 py-3 rounded-spa border border-primary/30 bg-primary/5">
          <p className="flex-1 min-w-[200px] text-sm text-text-primary"><b className="font-medium">{fresh.name}</b> is saved. Next, choose when it runs.</p>
          {oneBranch ? <Button variant="primary" size="sm" onClick={() => setScheduling(fresh)}>Add to calendar</Button> : <span className="text-sm text-text-secondary">Pick one location at the top to add it to the calendar.</span>}
          <button type="button" onClick={() => setFresh(null)} className="h-8 max-md:h-11 px-2 text-[13px] font-medium text-text-secondary hover:underline">Later</button>
        </div>
      )}
      <FilterBar
        search={{ value: q, onChange: setQ, placeholder: 'Search by name...' }}
        filters={[
          { value: kind, onChange: setKind, options: [{ value: 'all', label: 'All types' }, { value: 'class', label: 'Group classes' }, { value: 'private', label: 'Private sessions' }] },
          { value: cat, onChange: setCat, options: [{ value: 'all', label: 'All categories' }, ...categories.map((c) => ({ value: c, label: c }))] },
        ]}
        resultCount={{ filtered: rows.length, total: types.length }} hasActiveFilters={!!q || kind !== 'all' || cat !== 'all'} onClear={() => { setQ(''); setKind('all'); setCat('all'); }}
      />
      <div className="bg-surface border border-border rounded-spa overflow-hidden">
        {rows.length === 0 && <p className="px-4 py-8 text-center text-text-secondary font-body text-sm">{types.length ? 'Nothing matches your search.' : 'No classes or sessions yet.'}</p>}
        {rows.length > 0 && !wide && rows.map((t) => (
          <div key={t.id} className={`flex items-center gap-2 pl-3.5 pr-1 min-h-[64px] border-b border-border last:border-b-0 ${t.is_active ? '' : 'opacity-60'}`}>
            <button type="button" onClick={() => setEditing(t)} className="flex-1 min-w-0 text-left py-2.5">
              <span className="block text-sm font-medium text-text-primary truncate">{t.name}</span>
              <span className="block text-xs text-text-secondary truncate">{t.category || '—'} · {t.duration_minutes} min · {priceOf(t)}</span>
            </button>
            {needsDays(t) && addDays(t)}
            {!viewOnly && onOff(t)}
          </div>
        ))}
        {rows.length > 0 && wide && (
          <table className="w-full">
            <thead><tr className="bg-background border-b border-border"><th className={TH}>Name</th><th className={TH}>Type</th><th className={TH}>Category</th><th className={TH}>Length</th><th className={TH}>Price</th><th className={TH}>On the calendar</th><th className={`${TH} text-right`}>Actions</th></tr></thead>
            <tbody>{rows.map((t) => (
              <tr key={t.id} className={`border-b border-border last:border-b-0 ${t.is_active ? '' : 'opacity-60'}`}>
                <td className="px-4 py-3 font-body font-body-medium text-sm text-text-primary">{t.name}</td>
                <td className={TD}>{KIND[kindOf(t)]}</td><td className={TD}>{t.category || '—'}</td><td className={TD}>{t.duration_minutes} min</td>
                <td className="px-4 py-3 font-data text-sm text-text-primary whitespace-nowrap">{priceOf(t)}</td><td className={TD}>{needsDays(t) ? addDays(t) : when(t)}</td>
                <td className="px-4 py-3">{!viewOnly && (
                  <div className="flex items-center justify-end gap-2">
                    <button type="button" aria-label={`Edit ${t.name}`} onClick={() => setEditing(t)} className="p-1.5 rounded-sm hover:bg-background text-text-secondary hover:text-text-primary"><Icon name="Pencil" size={16} /></button>
                    <button type="button" aria-label={`Delete ${t.name}`} onClick={() => setDeleting(t)} className="p-1.5 rounded-sm hover:bg-error/10 text-text-secondary hover:text-error"><Icon name="Trash2" size={16} /></button>
                    {onOff(t)}
                  </div>
                )}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </div>
      {editing && !viewOnly && (
        <ClassTypePanel type={editing === 'new' ? null : editing} onClose={() => setEditing(null)}
          onSaved={({ id, name, created, isClass }) => { setEditing(null); load(); if (created && isClass) setFresh({ id, name }); else notify(`${name} saved`); }} />
      )}
      {scheduling && (
        <AddClassPanel branchId={branchId} initial={{ typeId: scheduling.id }} onClose={() => setScheduling(null)}
          onSaved={(message) => { setScheduling(null); setFresh(null); notify(message); loadCalendar(); }} />
      )}
      {deleting && (
        <ConfirmDialog requireReason={false} title={`Delete ${deleting.name}?`} confirmLabel="Delete" cancelLabel="Keep" isSubmitting={busy}
          message={deleting.is_class ? 'This only works if it has never been on the calendar.' : 'This only works if it has never been booked.'} onConfirm={remove} onClose={() => !busy && setDeleting(null)} />
      )}
      {toastNode}
    </div>
  );
};

export default StudioServicesPanel;
