import React, { useEffect, useState } from 'react';
import { PanelShell, FormBody, Field, Segmented, SelectField, TextInput, MoneyInput, InlineError } from 'components/ui/PanelFormKit';
import { Checkbox } from 'components/ui/Checkbox';
import { useOrg } from '../../../../contexts/OrgContext';
import { createPackageType, fetchClassTypes, fetchServicesForManagement, saveClassPackType, updatePackageType } from '../../../../services/api';
import { friendlyError } from '../../../../utils/friendlyError';

const digits = (v) => String(v).replace(/\D/g, '').slice(0, 4);

// "New pack" / "Edit …" of a fitness studio (admins). A class pack works for the group classes ticked (migration-548); a private session pack is an
// ordinary package for one service. Packs already sold keep their own classes, price and end date.
const PackPanel = ({ type = null, onClose, onSaved }) => {
  const { orgId } = useOrg();
  const [f, setF] = useState({
    kind: type?.service_id ? 'private' : 'class', name: type?.name || '', serviceId: type?.service_id || '', serviceIds: type?.service_ids || [],
    classes: type?.default_sessions != null ? String(type.default_sessions) : '', price: type?.standard_price != null ? String(Number(type.standard_price)) : '', days: String(type?.validity_days ?? 90),
  });
  const [services, setServices] = useState(null);
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const isClass = f.kind === 'class';
  useEffect(() => {
    let live = true;
    setServices(null);
    (isClass ? fetchClassTypes : fetchServicesForManagement)().then(({ data, error: err }) => {
      if (!live) return;
      if (err) setError(friendlyError(err, "Couldn't load your classes and sessions."));
      setServices((data || []).filter((s) => s.is_active || s.id === type?.service_id || type?.service_ids?.includes(s.id)));
    });
    return () => { live = false; };
  }, [type, isClass]);

  const set = (k) => (v) => { setF((o) => ({ ...o, [k]: v })); setTouched(true); setError(''); };
  const tick = (id) => set('serviceIds')(f.serviceIds.includes(id) ? f.serviceIds.filter((x) => x !== id) : [...f.serviceIds, id]);
  const problem = !f.name.trim() ? 'Enter a name'
    : isClass && !f.serviceIds.length ? 'Pick at least one class' : !isClass && !f.serviceId ? 'Pick a private session'
    : !(Number(f.classes) > 0) ? `Enter how many ${isClass ? 'classes' : 'sessions'}` : !(Number(f.price) > 0) ? 'Enter a price' : !(Number(f.days) > 0) ? 'Enter how many days it is valid' : '';

  const save = async () => {
    setSaving(true); setError('');
    const name = f.name.trim();
    const fields = { name, serviceId: f.serviceId, defaultSessions: f.classes, standardPrice: f.price, validityDays: f.days };
    const r = isClass
      ? await saveClassPackType({ id: type?.id, name, serviceIds: [...f.serviceIds].sort(), sessions: Number(f.classes), price: Number(f.price), days: Number(f.days), active: type ? !!type.is_active : true })
      : type ? await updatePackageType({ id: type.id, ...fields, isActive: !!type.is_active }) : await createPackageType({ orgId, ...fields });
    setSaving(false);
    if (r.error) { setError(friendlyError(r.error, "Couldn't save the pack.")); return; }
    onSaved({ id: isClass ? r.data : r.data.id, name });
  };

  return (
    <PanelShell title={type ? `Edit ${type.name}` : 'New pack'} onClose={onClose} dirty={touched} busy={saving} reason={problem}
      primary={{ label: type ? 'Save' : 'Create', onClick: save, disabled: !!problem, loading: saving }}>
      <FormBody>
        <InlineError message={error} />
        {!type && <Field label="Type"><Segmented options={[['class', 'Class pack'], ['private', 'Private session pack']]} value={f.kind} onChange={set('kind')} /></Field>}
        <Field label="Name" required id="pt-name"><TextInput id="pt-name" value={f.name} onChange={(e) => set('name')(e.target.value)} placeholder={isClass ? 'e.g. 10 group classes' : 'e.g. 5 private sessions'} /></Field>
        <Field label="Works for" required>
          {services === null ? <p className="text-[13px] text-text-secondary">Loading…</p>
            : !services.length ? <p className="text-[13px] text-text-secondary">Add {isClass ? 'a class' : 'a private session'} in Settings, Classes &amp; sessions first.</p>
            : isClass ? (
              <div role="group" aria-label="Works for" className="border border-border rounded-spa divide-y divide-border">
                {services.map((s) => <div key={s.id} className="px-3 py-2.5"><Checkbox checked={f.serviceIds.includes(s.id)} onChange={() => tick(s.id)} label={s.name} /></div>)}
              </div>
            ) : <SelectField value={f.serviceId} onChange={set('serviceId')} options={services.map((s) => ({ value: s.id, label: s.name }))} placeholder="Pick a private session" />}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={isClass ? 'Classes' : 'Sessions'} required id="pt-classes"><TextInput id="pt-classes" inputMode="numeric" value={f.classes} onChange={(e) => set('classes')(digits(e.target.value))} placeholder="10" /></Field>
          <Field label="Price" required id="pt-price"><MoneyInput id="pt-price" value={f.price} onChange={set('price')} /></Field>
        </div>
        <Field label="Valid for (days)" required id="pt-days"><TextInput id="pt-days" inputMode="numeric" value={f.days} onChange={(e) => set('days')(digits(e.target.value))} /></Field>
      </FormBody>
    </PanelShell>
  );
};

export default PackPanel;
