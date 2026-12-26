import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import Button from 'components/ui/Button';
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader } from 'components/base/drawer/drawer';
import { Input } from 'components/base/input/input';
import { NumberField } from 'components/base/number-field/number-field';
import { Select, SelectItem } from 'components/base/select/select';
import { Switch } from 'components/base/switch/switch';
import { Textarea } from 'components/base/textarea/textarea';
import { InlineError } from '../../../components/ui/PanelFormKit';
import { friendlyError } from '../../../utils/friendlyError';
import { createService, fetchActiveCategories } from '../../../services/api';
import { PRICE_TYPE_OPTIONS } from '../priceTypes';

// Only the basics. Staff, locations, price tiers, offers, combos and buffer time are set on the service's own page.
// A service created here is the same as one saved from that page with everything else left at its default.
const Form = ({ close, onCreated }) => {
  const navigate = useNavigate();
  const { orgSlug } = useParams();
  const [categories, setCategories] = useState([]);
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [duration, setDuration] = useState(60);
  const [description, setDescription] = useState('');
  const [priceType, setPriceType] = useState('fixed');
  const [price, setPrice] = useState(NaN);
  const [online, setOnline] = useState(true);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => { fetchActiveCategories().then((r) => { if (!r.error) setCategories(r.data || []); }); }, []);

  const needsAmount = ['fixed', 'calendar_only', 'tiered'].includes(priceType);

  const save = async (thenOpen) => {
    if (saving) return;
    if (!name.trim()) return setError('Service name is required.');
    if (!Number.isInteger(duration) || duration <= 0) return setError('Duration must be a positive whole number.');
    if (needsAmount && !(price > 0)) return setError(priceType === 'tiered' ? 'The standard price must be a positive number.' : 'Price must be a positive number.');

    setSaving(true); setError(null);
    const result = await createService({
      name: name.trim(), priceNpr: needsAmount ? price : 0, priceType, durationMinutes: duration,
      description: description.trim() || null, imageUrl: null, category,
      isCouple: false, isCombo: false, offerEnabled: false, offerType: null, offerValue: null,
      requiresTherapist: true, bookableOnline: online, isAddon: false,
      paddingBeforeMinutes: 0, paddingAfterMinutes: 0, paddingAfterType: 'padding',
    });
    if (result.error) { setError(friendlyError(result.error, 'Save failed.')); setSaving(false); return; }
    onCreated?.();
    close();
    if (thenOpen && result.data?.id) navigate(`/${orgSlug}/services/${result.data.id}`);
  };

  return (
    <>
      <DrawerHeader title="Add service" description="Available for booking at every location as soon as it is created." />
      <DrawerBody className="flex flex-col gap-4">
        <InlineError message={error} />
        <Input label="Name" isRequired placeholder="e.g. Hydra Facial" value={name} onChange={setName} autoFocus />
        <div className="grid grid-cols-2 gap-4">
          <Select label="Category" placeholder="Pick one" selectedKey={category || null} onSelectionChange={(k) => setCategory(String(k))}>
            {categories.map((c) => <SelectItem key={c.name} id={c.name} textValue={c.name}>{c.name}</SelectItem>)}
          </Select>
          <NumberField label="Duration (min)" minValue={1} value={duration} onChange={setDuration} />
        </div>
        <Textarea label="Description" rows={3} placeholder="Shown to customers when they book" value={description} onChange={setDescription} />
        <Select label="Price type" selectedKey={priceType} onSelectionChange={(k) => setPriceType(String(k))}>
          {PRICE_TYPE_OPTIONS.map((o) => <SelectItem key={o.value} id={o.value} textValue={o.label}>{o.label}</SelectItem>)}
        </Select>
        {needsAmount && <NumberField label={priceType === 'tiered' ? 'Standard price (NPR)' : 'Price (NPR)'} minValue={1} placeholder="2000" value={price} onChange={setPrice} />}
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-border-table px-4 py-3">
          <div><p className="text-body-medium text-text-primary">Bookable online</p><p className="text-body-regular text-text-tertiary">Customers can pick it on the booking page.</p></div>
          <Switch aria-label="Bookable online" isSelected={online} onChange={setOnline} />
        </div>
        <p className="text-body-regular text-text-secondary">Staff, locations, price tiers, offers, combos and buffer time are set on the service's own page once it exists.</p>
      </DrawerBody>
      <DrawerFooter className="flex items-center justify-end gap-2">
        <Button variant="secondary" onClick={close} disabled={saving}>Cancel</Button>
        <Button variant="secondary" onClick={() => save(true)} disabled={saving || !name.trim()}>Create and set up more</Button>
        <Button loading={saving} onClick={() => save(false)} disabled={saving || !name.trim()}>Create service</Button>
      </DrawerFooter>
    </>
  );
};

const AddServiceDrawer = ({ isOpen, onOpenChange, onCreated }) => (
  <Drawer isOpen={isOpen} onOpenChange={onOpenChange} size="md" placement="end">
    {({ close }) => <Form close={close} onCreated={onCreated} />}
  </Drawer>
);

export default AddServiceDrawer;
