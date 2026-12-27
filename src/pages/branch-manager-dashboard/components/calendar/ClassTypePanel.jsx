import React, { useEffect, useState } from 'react';
import { PanelShell, FormBody, InlineError } from 'components/ui/PanelFormKit';
import { saveClassType, isClassLengthLocked } from '../../../../services/api';
import { ClassTypeFields, EMPTY_TYPE, typeProblem, useCategories } from './classFormBits';

// A group class type (fitness): name, category, length, price, description. No tier prices: a class has one price.
const ClassTypePanel = ({ type = null, onClose, onSaved, guardRef }) => {
  const initial = type ? {
    name: type.name || '', category: type.category || '', minutes: String(type.duration_minutes || 60),
    price: String(Number(type.price_npr) || ''), description: type.description || '',
  } : EMPTY_TYPE;
  const [form, setForm] = useState(initial);
  const [first, setFirst] = useState('');
  const [locked, setLocked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const categories = useCategories(type?.category, (name) => { setFirst(name); setForm((f) => (f.category ? f : { ...f, category: name })); });
  useEffect(() => {
    let live = true;
    if (type) isClassLengthLocked(type.id).then((v) => { if (live) setLocked(v); });
    return () => { live = false; };
  }, [type?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const problem = typeProblem(form);
  const dirty = JSON.stringify(form) !== JSON.stringify({ ...initial, category: initial.category || first });
  const save = async () => {
    setSaving(true); setError('');
    const r = await saveClassType({ id: type?.id, name: form.name.trim(), minutes: Number(form.minutes), price: Number(form.price), category: form.category, description: form.description.trim() });
    setSaving(false);
    if (r.error) { setError(r.error.message); return; }
    onSaved({ id: r.data, name: form.name.trim(), created: !type });
  };

  return (
    <PanelShell title={type ? 'Edit group class' : 'New group class'} onClose={onClose} dirty={dirty} busy={saving} guardRef={guardRef}
      reason={problem} primary={{ label: 'Save', onClick: save, disabled: !!problem, loading: saving }}>
      <FormBody>
        <ClassTypeFields value={form} onChange={setForm} categories={categories} lengthLocked={locked} withDescription />
        {type && <p className="text-xs text-text-secondary">A new name, length or price applies to every class of this type.</p>}
        <InlineError message={error} />
      </FormBody>
    </PanelShell>
  );
};

export default ClassTypePanel;
