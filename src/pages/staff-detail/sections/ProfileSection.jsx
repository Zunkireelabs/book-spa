import React, { useState } from 'react';
import Button from 'components/ui/Button';
import { phoneFieldProblem } from '../../../components/ui/PhoneField';
import { COUNTRIES, countryByDial, isoToFlag } from '../../../utils/countries';
import { TagGroup, Tag as BTag } from 'components/base/tag-group/tag-group';
import { Changed, Note, KV, Tag } from './ui';
import { LinkButton } from 'components/base/buttons/link-button';


import { Textarea } from 'components/base/textarea/textarea';
import { Input as BInput } from 'components/base/input/input';
import { Select as BSelect, SelectItem } from 'components/base/select/select';
import { Switch } from 'components/base/switch/switch';
import { SegmentedControl, SegmentedControlItem } from 'components/base/segmented-control/segmented-control';
const GENDER_OPTIONS = [{ value: 'Male', label: 'Male', icon: 'Male' }, { value: 'Female', label: 'Female', icon: 'Female' }];
const PRONOUN_OPTIONS = [
  { value: 'He/Him', label: 'He/Him' },
  { value: 'She/Her', label: 'She/Her' },
  { value: 'They/Them', label: 'They/Them' },
  { value: 'Prefer not to say', label: 'Prefer not to say' },
];

const Label = ({ children }) => <label className="block font-body font-body-medium text-sm text-text-primary mb-1">{children}</label>;

// What the booking page will show, live as the form is filled in (new staff only).
const CustomerPreview = ({ form, photoPreview, staffLabel }) => {
  const chips = form.specialties.split(',').map((x) => x.trim()).filter(Boolean);
  return (
    <aside className="hidden xl:block sticky top-20">
      <p className="mb-2 text-xs font-medium uppercase tracking-wide text-text-tertiary">How customers see them</p>
      <div className="rounded-xl border border-border-button-default bg-background-primary-default p-4">
        {!form.isServiceStaff ? <p className="text-sm text-text-secondary">Support staff don't appear on the booking page.</p>
          : !form.showOnline ? <p className="text-sm text-text-secondary">Hidden from online booking.</p> : (
          <div className="flex flex-col items-center gap-2 text-center">
            <div className="w-20 h-20 rounded-full overflow-hidden bg-primary/10 text-primary text-xl font-medium flex items-center justify-center">
              {photoPreview ? <img src={photoPreview} alt="" className="w-full h-full object-cover" /> : initialsOf(form.name)}
            </div>
            <p className="text-sm font-medium text-text-primary">{form.name.trim() || 'Full name'}</p>
            <p className="text-sm text-text-secondary">{form.positions[0] || staffLabel}{form.experienceYears !== '' ? ` · ${form.experienceYears} yr` : ''}</p>
            {form.bio && <p className="text-sm text-text-secondary">{form.bio}</p>}
            {chips.length > 0 && <div className="flex flex-wrap justify-center">{chips.map((c) => <Tag key={c}>{c}</Tag>)}</div>}
          </div>
        )}
      </div>
    </aside>
  );
};

// The BoardUI phone: a country select + the national digits in a BoardUI Input, same rule and message as the shared PhoneField.
const BoardPhone = ({ dial, national, original, disabled, onChange }) => {
  const problem = phoneFieldProblem({ dial, national, original });
  const iso = countryByDial(dial).iso;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-start gap-2">
        <BSelect aria-label="Country code" className="w-32 shrink-0" isDisabled={disabled} selectedKey={iso} onSelectionChange={(k) => k && onChange({ dial: COUNTRIES.find((c) => c.iso === k)?.dial || dial, national })}>
          {COUNTRIES.map((c) => <SelectItem key={c.iso} id={c.iso} textValue={`${c.name} ${c.dial}`}>{isoToFlag(c.iso)} {c.dial}</SelectItem>)}
        </BSelect>
        <BInput id="staff-phone" aria-label="Phone number" type="tel" inputMode="numeric" placeholder="98XXXXXXXX" value={national} isDisabled={disabled} isInvalid={!!problem}
          onChange={(v) => onChange({ dial, national: String(v ?? '').replace(/\D/g, '') })} className="min-w-0 flex-1" />
      </div>
      {problem && <p role="alert" className="text-caption-1-medium text-error">{problem}</p>}
    </div>
  );
};

const initialsOf = (name) => (name || '?').trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('') || '?';

// Specialties as BoardUI tags (removable) with a BoardUI Input to add one.
const BoardSpecialties = ({ value, onChange, disabled }) => {
  const [draft, setDraft] = useState('');
  const chips = value.split(',').map((x) => x.trim()).filter(Boolean);
  const commit = (list) => onChange(list.join(', '));
  const add = () => {
    const v = draft.trim().replace(/,$/, '');
    if (v && !chips.some((c) => c.toLowerCase() === v.toLowerCase())) commit([...chips, v]);
    setDraft('');
  };
  return (
    <div className="flex flex-col gap-2">
      <TagGroup label="Specialties" items={chips.map((c) => ({ id: c, name: c }))} emptyState={<span className="text-body-2-regular text-text-tertiary">None yet</span>}
        {...(disabled ? {} : { onRemove: (keys) => commit(chips.filter((c) => !keys.has(c))) })}>
        {(it) => <BTag id={it.id}>{it.name}</BTag>}
      </TagGroup>
      {!disabled && <BInput aria-label="Add a specialty" value={draft} onChange={setDraft} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(); } }} onBlur={add} placeholder="Type a specialty and press Enter" />}
    </div>
  );
};

// Outside ProfileEdit on purpose: defined inside, every keystroke would rebuild the form and drop focus.
const Group = ({ title, hint, children }) => (
  <section className="flex flex-col gap-3 rounded-2xl border border-border-button-default p-4">
    <div><p className="text-body-medium text-text-primary">{title}</p>{hint && <p className="text-body-2-regular text-text-secondary">{hint}</p>}</div>
    {children}
  </section>
);

const ProfileEdit = ({
  form, setForm, changed, readOnly, isAdmin, enableStaffRatings, allPositionNames, staffLabel,
  photoPreview, uploadingPhoto, onPhotoChange, onRemovePhoto, isCreate, branchField, inDrawer,
}) => {
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const ch = (k) => changed.includes(k);
  const showRating = form.isServiceStaff && enableStaffRatings;

  // The Edit profile drawer and the new-staff form: grouped cards on BoardUI fields (the mockup's layout).
  {
    const pick = (key, items, onPick) => ({ selectedKey: key || null, onSelectionChange: (k) => k && onPick(String(k)), isDisabled: readOnly, children: items });
    const positions = [...new Set([...(allPositionNames || []), ...(form.positions[0] ? [form.positions[0]] : [])])];
    const body = (
      <div className="flex flex-col gap-3">
        <Group title="Basics">
          {(!isCreate || inDrawer) && (
          <div className="flex items-center gap-4">
            <span className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-full bg-avatar-neutral-background text-title-2-medium text-text-secondary">
              {photoPreview ? <img src={photoPreview} alt="" className="size-full object-cover" /> : initialsOf(form.name)}
            </span>
            <div className="flex flex-col items-start gap-1">
              <p className="text-body-medium text-text-primary">Photo</p>
              <p className="text-body-2-regular text-text-secondary">Optional. JPG, PNG or WebP, up to 2 MB.</p>
              <div className="flex items-center gap-2">
                {!readOnly && <Button variant="secondary" size="sm" iconName="Camera" onClick={() => document.getElementById('staff-photo-drawer')?.click()}>{photoPreview ? 'Change photo' : 'Add photo'}</Button>}
                {!readOnly && photoPreview && <Button variant="ghost" size="sm" onClick={onRemovePhoto}>Remove</Button>}
                {uploadingPhoto && <span className="text-caption-1-regular text-text-secondary">Uploading…</span>}
                <input id="staff-photo-drawer" type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="sr-only" onChange={(e) => { onPhotoChange(e); e.target.value = ''; }} />
              </div>
            </div>
          </div>
          )}
          <Changed on={ch('isServiceStaff')} field="type">
            <SegmentedControl aria-label="Type" className="w-fit" isDisabled={readOnly} selectedKeys={[form.isServiceStaff ? 'service' : 'support']} onSelectionChange={(k) => { const v = [...k][0]; if (v) set({ isServiceStaff: v === 'service' }); }}>
              <SegmentedControlItem id="service">Service staff</SegmentedControlItem><SegmentedControlItem id="support">Support staff</SegmentedControlItem>
            </SegmentedControl>
          </Changed>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Changed on={ch('name')} field="name" className="sm:col-span-2"><BInput label="Full name" value={form.name} onChange={(v) => set({ name: v })} isDisabled={readOnly} placeholder="e.g. Anjali Thapa" /></Changed>
            <Changed on={ch('gender')} field="gender"><BSelect label="Gender" {...pick(form.gender, GENDER_OPTIONS.map((o) => <SelectItem key={o.value} id={o.value} textValue={o.label}>{o.label}</SelectItem>), (v) => set({ gender: v }))} /></Changed>
            <Changed on={ch('pronouns')} field="pronouns"><BSelect label="Pronouns" placeholder="Select pronouns" {...pick(form.pronouns, PRONOUN_OPTIONS.map((o) => <SelectItem key={o.value} id={o.value} textValue={o.label}>{o.label}</SelectItem>), (v) => set({ pronouns: v }))} /></Changed>
            <Changed on={ch('positions')} field="positions"><BSelect label="Position" placeholder={positions.length ? 'Select position' : 'No positions yet'} {...pick(form.positions[0], positions.map((n) => <SelectItem key={n} id={n} textValue={n}>{n}</SelectItem>), (v) => set({ positions: [v] }))} /></Changed>
            {isCreate && branchField?.editable && (
              <BSelect label={branchField.label} placeholder={`Pick a ${branchField.label.toLowerCase()}`} {...pick(branchField.value, branchField.options.map((o) => <SelectItem key={o.value} id={o.value} textValue={o.label}>{o.label}</SelectItem>), branchField.onChange)} />
            )}
            {!isCreate && branchField?.name && (
              <div>
                <p className="mb-1.5 text-body-medium text-text-primary">{branchField.label}</p>
                <p className="text-body-regular text-text-primary">{branchField.name}
                  {branchField.window && <span className="text-text-secondary"> · {branchField.window}</span>}
                  {branchField.onReturn && <> · <LinkButton type="button" onClick={branchField.onReturn} variant="primary" size="small">{branchField.returnLabel || 'Return now'}</LinkButton></>}
                  {branchField.onTransfer && <> · <LinkButton type="button" onClick={branchField.onTransfer} variant="primary" size="small">Transfer to branch…</LinkButton></>}
                </p>
              </div>
            )}
          </div>
        </Group>
        <Group title="Contact" hint="Only your team sees this.">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Changed on={ch('phone') || ch('countryCode')} field="phone">
              <Label>Phone</Label>
              <BoardPhone original={form.originalPhone} disabled={readOnly} dial={form.countryCode || '+977'} national={form.phone} onChange={({ dial, national }) => set({ countryCode: dial, phone: national })} />
            </Changed>
            <Changed on={ch('email')} field="email"><BInput label="Email" type="email" value={form.email} onChange={(v) => set({ email: v })} isDisabled={readOnly} placeholder="name@example.com" /></Changed>
            <Changed on={ch('address')} field="address"><BInput label="Address" value={form.address} onChange={(v) => set({ address: v })} isDisabled={readOnly} /></Changed>
            <Changed on={ch('city')} field="city"><BInput label="City" value={form.city} onChange={(v) => set({ city: v })} isDisabled={readOnly} /></Changed>
          </div>
        </Group>
        <Group title="Online profile" hint="Shown to customers on the booking page.">
          {form.isServiceStaff && (
            <Changed on={ch('showOnline')} field="showOnline">
              <div className="flex items-center justify-between gap-3 rounded-2lg border border-border-button-default p-2.5">
                <div><p className="text-body-medium text-text-primary">Show on online booking</p><p className="text-body-2-regular text-text-secondary">Off: customers can't pick them online. You can still book them here.</p></div>
                <Switch size="sm" isSelected={form.showOnline} isDisabled={readOnly} onChange={(v) => set({ showOnline: v })} aria-label="Show on online booking" />
              </div>
            </Changed>
          )}
          <Changed on={ch('bio')} field="bio"><Textarea label="Bio" rows={3} value={form.bio ?? ''} onChange={(v) => set({ bio: v })} isDisabled={readOnly} placeholder="A short bio shown on the booking page" /></Changed>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Changed on={ch('experienceYears')} field="experienceYears"><BInput label="Experience" type="number" value={String(form.experienceYears ?? '')} onChange={(v) => set({ experienceYears: v })} isDisabled={readOnly} trailingAddon={<span className="pe-3 text-body-medium text-text-secondary">years</span>} /></Changed>
            {showRating && <Changed on={ch('rating')} field="rating"><BInput label="Rating · admins only" type="number" value={String(form.rating ?? '')} onChange={(v) => set({ rating: v })} isDisabled={readOnly || !isAdmin} /></Changed>}
          </div>
          {form.isServiceStaff && <Changed on={ch('specialties')} field="specialties"><BoardSpecialties value={form.specialties} onChange={(v) => set({ specialties: v })} disabled={readOnly} /></Changed>}
        </Group>
        {readOnly && <Note icon="Lock">You can view this profile but not change it.</Note>}
      </div>
    );
    return isCreate && !inDrawer ? (
      <div className="xl:grid xl:grid-cols-[minmax(0,1fr)_280px] xl:items-start xl:gap-6">{body}<CustomerPreview form={form} photoPreview={photoPreview} staffLabel={staffLabel} /></div>
    ) : body;
  }
};

const ProfileView = ({ form, canEdit, onAdd, isAdmin, enableStaffRatings, staffLabel, branchField }) => {
  const add = (field, label) => (canEdit ? { add: label, onAdd: () => onAdd(field) } : {});
  const chips = form.specialties.split(',').map((s) => s.trim()).filter(Boolean);
  const showRating = form.isServiceStaff && enableStaffRatings;
  return (
    <KV items={[
      { group: 'Basics' },
      ...(branchField?.name ? [{ label: branchField.label, value: (
        <>{branchField.name}
          {branchField.window && <span className="text-text-secondary"> · {branchField.window}</span>}
          {branchField.onReturn && <> · <LinkButton type="button" onClick={branchField.onReturn} variant="primary" size="small">{branchField.returnLabel || 'Return now'}</LinkButton></>}
          {branchField.onTransfer && <> · <LinkButton type="button" onClick={branchField.onTransfer} variant="primary" size="small">Transfer to branch…</LinkButton></>}
        </>) }] : []),
      { label: 'Type', value: form.isServiceStaff ? 'Service staff · takes bookings' : `Support staff · not bookable` },
      { label: 'Position', value: form.positions[0] || null, ...add('positions', 'Add position') },
      { label: 'Gender', value: form.gender },
      { label: 'Pronouns', value: form.pronouns || null, ...add('pronouns', 'Add pronouns') },
      { group: 'Contact · only your team sees this' },
      { label: 'Phone', value: form.phone ? `${form.countryCode} ${form.phone}` : null, ...add('phone', 'Add phone') },
      { label: 'Email', value: form.email || null, ...add('email', 'Add email') },
      { label: 'Address', wide: true, value: [form.address, form.city].filter(Boolean).join(', ') || null, ...add('address', 'Add address') },
      ...(form.isServiceStaff ? [
        { group: 'Online profile · shown on your booking page' },
        { label: 'Online booking', value: form.showOnline ? 'Shown' : 'Hidden · you can still book them here' },
        { label: 'Bio', wide: true, value: form.bio || null, ...add('bio', 'Add a bio') },
        { label: 'Experience', value: form.experienceYears !== '' ? `${form.experienceYears} year${form.experienceYears === '1' ? '' : 's'}` : null, ...add('experienceYears', 'Add experience') },
        ...(showRating ? [{ label: 'Rating', value: form.rating !== '' ? <>★ {form.rating} <span className="text-text-secondary text-xs">· set by admins</span></> : null, ...(isAdmin ? add('rating', 'Add rating') : {}) }] : []),
        { label: 'Specialties', wide: true, value: chips.length ? chips.map((c) => <Tag key={c}>{c}</Tag>) : null, ...add('specialties', 'Add specialties') },
      ] : []),
    ]} />
  );
};

const ProfileSection = ({ editing, ...props }) => (editing
  ? <ProfileEdit {...props} />
  : <ProfileView form={props.form} canEdit={!props.readOnly} onAdd={props.onAdd} isAdmin={props.isAdmin} enableStaffRatings={props.enableStaffRatings} staffLabel={props.staffLabel} branchField={props.branchField} />);

export default ProfileSection;
