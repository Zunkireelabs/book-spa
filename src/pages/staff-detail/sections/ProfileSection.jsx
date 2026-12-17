import React, { useState } from 'react';
import Button from 'components/ui/Button';
import Icon from '../../../components/AppIcon';
import Input from '../../../components/ui/Input';
import Select from '../../../components/ui/Select';
import PhoneField from '../../../components/ui/PhoneField';
import StaffTypeToggle from '../components/StaffTypeToggle';
import PositionSpecialtiesFields from '../components/PositionSpecialtiesFields';
import { FormRow, Changed, Note, KV, Tag } from './ui';
import { SwitchRow } from '../../../components/ui/PanelFormKit';
import { LinkButton } from 'components/base/buttons/link-button';
import { FileUpload } from 'components/base/file-upload/file-upload';

const PHOTO_TYPES = ['jpg', 'jpeg', 'png', 'webp', 'gif'];

import { Textarea } from 'components/base/textarea/textarea';
const GENDER_OPTIONS = [{ value: 'Male', label: 'Male', icon: 'Male' }, { value: 'Female', label: 'Female', icon: 'Female' }];
const PRONOUN_OPTIONS = [
  { value: 'He/Him', label: 'He/Him' },
  { value: 'She/Her', label: 'She/Her' },
  { value: 'They/Them', label: 'They/Them' },
  { value: 'Prefer not to say', label: 'Prefer not to say' },
];

const Label = ({ children }) => <label className="block font-body font-body-medium text-sm text-text-primary mb-1">{children}</label>;

// New staff: each group is its own card (title + hint on top), instead of a ruled row.
const CardRow = ({ title, hint, children }) => (
  <section className="mb-4 rounded-xl border border-border-button-default bg-background-primary-default">
    <div className="border-b border-border/60 px-5 py-3.5">
      <h3 className="font-body font-body-medium text-sm text-text-primary">{title}</h3>
      {hint && <p className="mt-0.5 text-xs text-text-secondary">{hint}</p>}
    </div>
    <div className="p-5">{children}</div>
  </section>
);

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

const initialsOf = (name) => (name || '?').trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('') || '?';

// Specialties live in the form as one comma string; this shows them as removable chips with an add box.
const SpecialtyChips = ({ value, onChange, disabled }) => {
  const [draft, setDraft] = useState('');
  const chips = value.split(',').map((s) => s.trim()).filter(Boolean);
  const commit = (list) => onChange(list.join(', '));
  const add = () => {
    const v = draft.trim().replace(/,$/, '');
    if (v && !chips.some((c) => c.toLowerCase() === v.toLowerCase())) commit([...chips, v]);
    setDraft('');
  };
  return (
    <div>
      <div className="flex flex-wrap gap-1.5 mb-2">
        {chips.length === 0 && <span className="text-xs text-text-tertiary">None yet</span>}
        {chips.map((c) => (
          <span key={c} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-primary/10 text-primary text-xs">
            {c}
            {!disabled && <Button variant="ghost" size="xs" iconOnly iconName="X" aria-label={`Remove ${c}`} onClick={() => commit(chips.filter((x) => x !== c))} />}
          </span>
        ))}
      </div>
      {!disabled && (
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(); } }}
          onBlur={add}
          placeholder="Type a specialty and press Enter"
        />
      )}
    </div>
  );
};

const ProfileEdit = ({
  form, setForm, changed, readOnly, isAdmin, enableStaffRatings, allPositionNames, staffLabel,
  photoPreview, uploadingPhoto, onPhotoChange, onRemovePhoto, isCreate, branchField,
}) => {
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const ch = (k) => changed.includes(k);
  const showRating = form.isServiceStaff && enableStaffRatings;
  const Row = isCreate ? CardRow : FormRow;

  return (
    <div className={isCreate ? 'mt-2 xl:grid xl:grid-cols-[minmax(0,1fr)_280px] xl:gap-6 xl:items-start' : 'mt-2'}>
      <div>
        {branchField && (isCreate || branchField.name) && (
          <Row title={branchField.label} hint={isCreate ? 'Where they work. Their hours and bookings follow this branch.' : null}>
            {branchField.editable ? (
              <div className="max-w-xs"><Select options={branchField.options} value={branchField.value} onChange={branchField.onChange} placeholder={`Pick a ${branchField.label.toLowerCase()}`} /></div>
            ) : (
              <p className="text-sm text-text-primary">{branchField.name}
                {branchField.window && <span className="text-text-secondary"> · {branchField.window}</span>}
                {branchField.onReturn && <> · <LinkButton type="button" onClick={branchField.onReturn} variant="primary" size="small">{branchField.returnLabel || 'Return now'}</LinkButton></>}
                {branchField.onTransfer && <> · <LinkButton type="button" onClick={branchField.onTransfer} variant="primary" size="small">Transfer to branch…</LinkButton></>}
              </p>
            )}
          </Row>
        )}
        <Row title="Type" hint={`Service staff can be booked. Support staff (front desk, cleaning) can't.`}>
          <Changed on={ch('isServiceStaff')} field="type">
            <div className={readOnly ? 'pointer-events-none opacity-70' : ''}>
              <StaffTypeToggle isServiceStaff={form.isServiceStaff} onChange={(v) => set({ isServiceStaff: v })} />
            </div>
          </Changed>
        </Row>

        <Row title="Basics">
          <fieldset disabled={readOnly} className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-2xl">
            <Changed on={ch('name')} field="name">
              <Label>Full name</Label>
              <Input value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Anjali Thapa" />
            </Changed>
            <Changed on={ch('gender')} field="gender">
              <Select label="Gender" options={GENDER_OPTIONS} value={form.gender} onChange={(v) => set({ gender: v })} disabled={readOnly} />
            </Changed>
            <Changed on={ch('pronouns')} field="pronouns">
              <Select label="Pronouns" options={PRONOUN_OPTIONS} value={form.pronouns} onChange={(v) => set({ pronouns: v })} placeholder="Select pronouns" disabled={readOnly} />
            </Changed>
            <Changed on={ch('positions')} className="sm:col-span-2" field="positions">
              <PositionSpecialtiesFields formData={form} setFormData={setForm} allPositionNames={allPositionNames} showSpecialties={false} needsBranch={isCreate && !!branchField && !branchField.value} />
            </Changed>
          </fieldset>
        </Row>

        <Row title="Contact" hint="Only staff see this.">
          <fieldset disabled={readOnly} className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-2xl">
            <Changed on={ch('phone') || ch('countryCode')} field="phone">
              <Label>Phone</Label>
              <PhoneField
                id="staff-phone" original={form.originalPhone} disabled={readOnly}
                dial={form.countryCode || '+977'} national={form.phone}
                onChange={({ dial, national }) => set({ countryCode: dial, phone: national })}
              />
            </Changed>
            <Changed on={ch('email')} field="email">
              <Label>Email</Label>
              <Input type="email" value={form.email} onChange={(e) => set({ email: e.target.value })} placeholder="e.g. anjali@example.com" />
            </Changed>
            <Changed on={ch('address')} field="address">
              <Label>Address</Label>
              <Input value={form.address} onChange={(e) => set({ address: e.target.value })} />
            </Changed>
            <Changed on={ch('city')} field="city">
              <Label>City</Label>
              <Input value={form.city} onChange={(e) => set({ city: e.target.value })} />
            </Changed>
          </fieldset>
        </Row>

        <Row title="Online profile" hint="Shown to customers on the booking page." last>
          <div className="space-y-4 max-w-2xl">
            {form.isServiceStaff && (
              <Changed on={ch('showOnline')} field="showOnline">
                <SwitchRow id="staff-show-online" label="Show on online booking" checked={form.showOnline} disabled={readOnly}
                  description="Off: customers can't pick or be given this person online. You can still book them here."
                  onChange={(v) => set({ showOnline: v })} />
              </Changed>
            )}
            {!isCreate && (<Changed on={ch('photoUrl') || ch('photo')} field="photo">
              <div className="space-y-3">
                <div className="flex items-center gap-3">
                  <div className="w-16 h-16 rounded-full overflow-hidden bg-primary/10 flex items-center justify-center shrink-0 text-primary font-medium">
                    {photoPreview ? <img src={photoPreview} alt="" className="w-full h-full object-cover" /> : initialsOf(form.name)}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {!readOnly && photoPreview && <Button variant="secondary" size="sm" onClick={onRemovePhoto}>Remove photo</Button>}
                    {uploadingPhoto && <span className="text-xs text-text-secondary">Uploading…</span>}
                  </div>
                </div>
                {!readOnly && <FileUpload allowedExtensions={PHOTO_TYPES} maxBytes={2 * 1024 * 1024} onUploadComplete={onPhotoChange} />}
              </div>
            </Changed>)}
            <Changed on={ch('bio')} field="bio">
              <Label>Bio</Label>
              <Textarea value={form.bio ?? ''} onChange={(v) => set({ bio: v })} isDisabled={readOnly} rows={3} placeholder="A short bio shown on the booking page" />
            </Changed>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Changed on={ch('experienceYears')} field="experienceYears">
                <Label>Experience (years)</Label>
                <Input type="number" min="0" value={form.experienceYears} onChange={(e) => set({ experienceYears: e.target.value })} disabled={readOnly} />
              </Changed>
              {showRating && (
                <Changed on={ch('rating')} field="rating">
                  <Label>Rating <span className="text-xs text-text-tertiary font-normal">· admins only</span></Label>
                  <Input type="number" min="0" max="5" step="0.1" value={form.rating} onChange={(e) => set({ rating: e.target.value })} disabled={readOnly || !isAdmin} />
                </Changed>
              )}
            </div>
            {form.isServiceStaff && (
              <Changed on={ch('specialties')} field="specialties">
                <Label>Specialties</Label>
                <SpecialtyChips value={form.specialties} onChange={(v) => set({ specialties: v })} disabled={readOnly} />
              </Changed>
            )}
          </div>
        </Row>
      </div>
      {readOnly && <div className="mt-3"><Note icon="Lock">You can view this profile but not change it.</Note></div>}
      {isCreate && <CustomerPreview form={form} photoPreview={photoPreview} staffLabel={staffLabel} />}
    </div>
  );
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
