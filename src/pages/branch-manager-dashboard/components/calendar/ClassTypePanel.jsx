import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { PanelShell, FormBody, Field, InlineError, MoneyInput, OverflowMenu, Segmented } from 'components/ui/PanelFormKit';
import { createService, fetchPriceTiers, fetchServiceTierPrices, fetchTherapistsForTierAssignment, isClassLengthLocked, saveClassType, setServiceTierPrices, updateServicePricing } from '../../../../services/api';
import { friendlyError } from '../../../../utils/friendlyError';
import { ClassTypeFields, EMPTY_TYPE, typeProblem, useCategories } from './classFormBits';
import { firstName } from './classes';

// The price tiers with who is in each one, and what this session costs with each. A class has one price, so it never asks.
function useTiers(service, isClass) {
  const [tiers, setTiers] = useState([]);
  const [saved, setSaved] = useState({});
  const [error, setError] = useState('');
  useEffect(() => {
    if (isClass) return undefined;
    let live = true;
    Promise.all([fetchPriceTiers(), fetchTherapistsForTierAssignment(), service ? fetchServiceTierPrices(service.id) : { data: [] }]).then(([t, people, prices]) => {
      if (!live) return;
      setError(t.error || prices.error ? "Couldn't load the tier prices." : '');
      setTiers((t.data || []).map((x) => ({ ...x, people: (people.data || []).filter((p) => p.price_tier_id === x.id).map((p) => firstName(p.name)).join(', ') })));
      setSaved(Object.fromEntries((prices.data || []).map((p) => [p.price_tier_id, String(Number(p.price_npr))])));
    });
    return () => { live = false; };
  }, [service?.id, isClass]); // eslint-disable-line react-hooks/exhaustive-deps
  return { tiers, saved, error };
}

// "New class or session" / "Edit …" of a fitness studio. A private session is an ordinary service; its other settings (offers, who can teach it, a photo)
// stay on the full page, in the ⋯ menu.
const ClassTypePanel = ({ type = null, onClose, onSaved, guardRef }) => {
  const navigate = useNavigate();
  const { orgSlug } = useParams();
  const [kind, setKind] = useState(type && !type.is_class ? 'private' : 'class');
  const isClass = kind === 'class';
  const [form, setForm] = useState(type ? {
    name: type.name || '', category: type.category || '', minutes: String(type.duration_minutes || 60), price: String(Number(type.price_npr) || ''), description: type.description || '',
  } : EMPTY_TYPE);
  const [prices, setPrices] = useState(null); // tier prices typed here; null = as saved
  const [touched, setTouched] = useState(false);
  const [locked, setLocked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const madeId = useRef(null); // saved, but its tier prices were not: the next try must not make a second one
  const { tiers, saved, error: tierError } = useTiers(type, isClass);
  const categories = useCategories(type?.category, (name) => setForm((f) => (f.category ? f : { ...f, category: name })));
  useEffect(() => {
    let live = true;
    if (type?.is_class) isClassLengthLocked(type.id).then((v) => { if (live) setLocked(v); });
    return () => { live = false; };
  }, [type?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const tierPrices = prices ?? saved;
  const change = (next) => { setForm(next); setTouched(true); setError(''); };
  const pickKind = (k) => {
    const names = categories.map((c) => c.value);
    setKind(k);
    change({ ...form, category: k === 'private' && names.includes('Private') ? 'Private' : names[0] || form.category });
  };
  const problem = typeProblem(form, isClass) || (tierError && !isClass ? tierError : '') || (touched ? '' : 'No changes yet');

  const saveSession = async () => {
    const wanted = Object.entries(tierPrices).filter(([, v]) => Number(v) > 0).map(([priceTierId, v]) => ({ priceTierId, priceNpr: Number(v) }));
    const id = type?.id || madeId.current;
    const fields = { name: form.name.trim(), priceNpr: Number(form.price), priceType: wanted.length ? 'tiered' : type?.price_type === 'calendar_only' ? undefined : 'fixed', durationMinutes: Number(form.minutes), description: form.description.trim() || null, category: form.category };
    const r = id ? await updateServicePricing({ serviceId: id, ...fields }) : await createService(fields);
    if (r.error) return r;
    const savedId = id || r.data.id;
    madeId.current = savedId;
    if (prices === null) return { data: savedId };
    const t = await setServiceTierPrices(savedId, wanted);
    return t.error ? { error: { message: 'Saved, but the tier prices were not. Please try again.' } } : { data: savedId };
  };
  const save = async () => {
    setSaving(true); setError('');
    const r = isClass
      ? await saveClassType({ id: type?.id, name: form.name.trim(), minutes: Number(form.minutes), price: Number(form.price), category: form.category, description: form.description.trim() })
      : await saveSession();
    setSaving(false);
    if (r.error) { setError(r.error.code === 'DUPLICATE_NAME' ? `${form.name.trim()} is already on your list.` : friendlyError(r.error, "Couldn't save. Please try again.")); return; }
    onSaved({ id: r.data, name: form.name.trim(), created: !type, isClass });
  };

  return (
    <PanelShell title={type ? `Edit ${type.name}` : 'New class or session'} onClose={onClose} dirty={touched} busy={saving} guardRef={guardRef}
      headerExtra={type && !isClass ? <OverflowMenu items={[{ key: 'more', label: 'More settings', icon: 'Settings', run: () => navigate(`/${orgSlug}/services/${type.id}`) }]} /> : undefined}
      reason={problem} primary={{ label: type ? 'Save changes' : 'Create', onClick: save, disabled: !!problem, loading: saving }}>
      <FormBody>
        <InlineError message={error} />
        {!type && (
          <Field label="Type" hint={isClass ? 'Many people at once. You put it on the calendar with days and spots.' : 'One customer. Booked at any free time.'}>
            <Segmented options={[['class', 'Group class'], ['private', 'Private session']]} value={kind} onChange={pickKind} disabled={saving || !!madeId.current} />
          </Field>
        )}
        <ClassTypeFields value={form} onChange={change} categories={categories} lengthLocked={locked} withDescription priceHint={type ? 'For new bookings only.' : undefined}
          placeholder={isClass ? undefined : 'e.g. Private reformer'} priceLabel={isClass ? 'Drop-in price' : tiers.length ? 'Standard price' : 'Price'}>
          {!isClass && tiers.length > 0 && (
            <Field label="Price by instructor tier" hint="Leave empty to charge the standard price. Choose who is in each tier in Settings, Price Tiers.">
              <div className="border border-border rounded-spa divide-y divide-border">
                {tiers.map((t) => (
                  <div key={t.id} className="flex items-center justify-between gap-3 px-3 py-2 text-[13px]">
                    <span className="min-w-0"><span className="block font-medium text-text-primary">{t.name}</span><span className="block text-[12.5px] text-text-tertiary truncate">{t.people || 'No one yet'}</span></span>
                    <span className="w-[140px] shrink-0"><MoneyInput id={`tier-${t.id}`} aria-label={`${t.name} price`} value={tierPrices[t.id] ?? ''} onChange={(v) => { setPrices({ ...tierPrices, [t.id]: v }); setTouched(true); setError(''); }} placeholder={form.price || 'Standard'} /></span>
                  </div>
                ))}
              </div>
            </Field>
          )}
        </ClassTypeFields>
      </FormBody>
    </PanelShell>
  );
};

export default ClassTypePanel;
