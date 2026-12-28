import React, { useState, useEffect, useRef } from 'react';
import { Tabs, TabList, Tab } from 'components/base/tabs/tabs';
import Icon from '../../../components/AppIcon';
import { CONTROL } from '../../../components/ui/control';
import Select from '../../../components/ui/Select';
import Button from '../../../components/ui/Button';
import { parsePhone } from '../../../components/ui/CountryCodeSelect';
import PhoneField, { usePhoneState, phoneFieldProblem, phoneFieldValue } from '../../../components/ui/PhoneField';
import { updateCustomerContact, updateCustomerProfileDetails, fetchCustomerPhotos, uploadCustomerPhoto } from '../../../services/api';
import { useCanAddCustomerPhoto } from '../../../contexts/AuthContext';
import ModalShell from '../../../components/ui/ModalShell';

const GENDER_OPTIONS = [
  { value: 'Male', label: 'Male' },
  { value: 'Female', label: 'Female' },
];

const PRONOUN_OPTIONS = [
  { value: 'He/Him', label: 'He/Him' },
  { value: 'She/Her', label: 'She/Her' },
  { value: 'They/Them', label: 'They/Them' },
  { value: 'Prefer not to say', label: 'Prefer not to say' },
];

const MORE_INFO_FIELDS = [
  { key: 'clientSource', label: 'Client Source', placeholder: 'e.g. Walk-in, Instagram, Referral' },
  { key: 'referredBy', label: 'Referred By', placeholder: "e.g. a friend's name" },
  { key: 'preferredLanguage', label: 'Preferred Language' },
  { key: 'country', label: 'Country' },
  { key: 'occupation', label: 'Occupation' },
  { key: 'additionalEmail', label: 'Additional Email' },
];

const SUB_TABS = [
  { key: 'details', label: 'Details' },
  { key: 'moreInfo', label: 'More Info' },
];

// Pops up when "Edit" is clicked on the customer detail page, matching
// Timely's Edit Customer modal — sub-tabbed (Details / More Info / Photo)
// with one Save button across the form sub-tabs. Photo uploads immediately
// via CustomerPhotosTab (not part of the Save/Cancel form state), same as
// every other gallery upload in this app.
// A stored value may differ in case from the option ('female' vs 'Female') or not be an option at all: show it as the matching option,
// or add it, so the select never reads "Select gender" for a stored value (and a save never blanks it).
const optionFor = (options, stored) => {
  const v = String(stored || '').trim();
  if (!v) return { options, value: '' };
  const hit = options.find((o) => o.value.toLowerCase() === v.toLowerCase());
  return hit ? { options, value: hit.value } : { options: [...options, { value: v, label: v }], value: v };
};

const CustomerEditModal = ({ customer, onClose, onSaved }) => {
  const genderOpt = optionFor(GENDER_OPTIONS, customer.gender);
  const pronounOpt = optionFor(PRONOUN_OPTIONS, customer.pronouns);
  const [subTab, setSubTab] = useState('details');
  // Optional photo: uploads at once (like the Files tab), not part of Save/Cancel. The first photo on file is the header picture.
  const canPhoto = useCanAddCustomerPhoto();
  const [photoUrl, setPhotoUrl] = useState(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState(null);
  const photoInput = useRef(null);
  useEffect(() => { fetchCustomerPhotos(customer.id, { limit: 1 }).then((r) => setPhotoUrl((r.data || [])[0]?.thumb_url || null)); }, [customer.id]);
  const handlePhoto = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPhotoBusy(true); setPhotoError(null);
    const r = await uploadCustomerPhoto(customer.id, customer.branchId, file);
    setPhotoBusy(false);
    if (r.error) { setPhotoError(r.error.message || 'Failed to upload photo.'); return; }
    setPhotoUrl(r.data.thumb_url);
    onSaved?.(); // refresh the page behind so the header picture updates even if this is cancelled
  };
  const initialPhone = parsePhone(customer.phone);
  const additionalPhone = usePhoneState(customer.additionalPhone || '');
  const [form, setForm] = useState({
    fullName: customer.fullName || '',
    phone: initialPhone.national,
    countryCode: initialPhone.dial,
    email: customer.email || '',
    clientSource: customer.clientSource || '',
    referredBy: customer.referredBy || '',
    preferredLanguage: customer.preferredLanguage || '',
    country: customer.country || '',
    occupation: customer.occupation || '',
    additionalEmail: customer.additionalEmail || '',
    gender: genderOpt.value,
    pronouns: pronounOpt.value,
    dateOfBirth: customer.dateOfBirth || '',
    tags: customer.tags || [],
  });
  const [tagInput, setTagInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const addTag = () => {
    const tag = tagInput.trim();
    if (!tag || form.tags.includes(tag)) { setTagInput(''); return; }
    setForm(f => ({ ...f, tags: [...f.tags, tag] }));
    setTagInput('');
  };

  const removeTag = (tag) => {
    setForm(f => ({ ...f, tags: f.tags.filter(t => t !== tag) }));
  };

  const handleSave = async () => {
    const phoneIssue = phoneFieldProblem({ dial: form.countryCode, national: form.phone, original: customer.phone || '' });
    if (phoneIssue) { setSubTab('details'); return; } // the reason is already under the field (the banner is for non-field errors)
    if (additionalPhone.problem) { setSubTab('moreInfo'); return; }
    setSaving(true);
    setError(null);

    const trimmedName = form.fullName.trim();
    const trimmedPhone = phoneFieldValue({ dial: form.countryCode, national: form.phone, original: customer.phone || '' }) || '';
    const trimmedEmail = form.email.trim();

    const [contactResult, detailsResult] = await Promise.all([
      updateCustomerContact(customer.id, {
        fullName: trimmedName !== (customer.fullName || '') ? (trimmedName || null) : null,
        phone: trimmedPhone !== (customer.phone || '') ? (trimmedPhone || null) : null,
        email: trimmedEmail !== (customer.email || '') ? (trimmedEmail || null) : null,
      }),
      updateCustomerProfileDetails(customer.id, {
        clientSource: form.clientSource,
        referredBy: form.referredBy,
        preferredLanguage: form.preferredLanguage,
        country: form.country,
        occupation: form.occupation,
        additionalEmail: form.additionalEmail,
        additionalPhone: additionalPhone.value || '',
        // only what was changed: an untouched stored value (whatever its spelling) is never rewritten or blanked
        gender: form.gender !== genderOpt.value ? form.gender : undefined,
        pronouns: form.pronouns !== pronounOpt.value ? form.pronouns : undefined,
        dateOfBirth: form.dateOfBirth,
        tags: form.tags,
      }),
    ]);

    setSaving(false);

    if (contactResult.error || detailsResult.error) {
      setError((contactResult.error || detailsResult.error).message || 'Failed to save customer.');
      return;
    }

    onSaved?.();
    onClose();
  };

  return (
    <ModalShell onClose={onClose} aria-labelledby="edit-customer-title" className="max-w-2xl max-h-[90vh] overflow-y-auto" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
          <div className="sticky top-0 bg-surface border-b border-border px-5 py-3 flex items-center justify-between z-header">
            <h2 id="edit-customer-title" className="font-heading font-heading-semibold text-headline-medium text-text-primary">Edit Customer</h2>
            <Button variant="ghost" size="sm" iconOnly iconName="X" aria-label="Close" onClick={onClose} />
          </div>

          <div className="px-5 pt-3">
            <Tabs selectedKey={subTab} onSelectionChange={(k) => setSubTab(String(k))}>
              <TabList aria-label="Customer sections">
                {SUB_TABS.map(tab => <Tab key={tab.key} id={tab.key}>{tab.label}</Tab>)}
              </TabList>
            </Tabs>
          </div>

          <div className="px-5 py-4">
            {error && (
              <div className="flex items-center gap-2 p-3 mb-4 bg-error/10 border border-error/20 rounded-spa text-error text-body-medium">
                <Icon name="AlertCircle" size={16} />
                <span>{error}</span>
              </div>
            )}

            {subTab === 'details' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {canPhoto && (
                  <div className="sm:col-span-2 flex items-center gap-4">
                    <div className="relative shrink-0">
                      <div className="w-16 h-16 rounded-full bg-primary/10 text-primary text-title-2-medium grid place-items-center overflow-hidden">
                        {photoUrl ? <img src={photoUrl} alt="" className="w-full h-full object-cover" /> : (form.fullName || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}
                      </div>
                      <button type="button" aria-label="Add a photo" disabled={photoBusy} onClick={() => photoInput.current?.click()} className="absolute -top-1 -right-1 w-6 h-6 rounded-full border border-border bg-surface text-text-secondary grid place-items-center shadow-sm"><Icon name="Plus" size={14} /></button>
                    </div>
                    <div className="flex flex-col items-start gap-1">
                      <p className="text-body-2-regular text-text-primary">{photoBusy ? 'Uploading…' : 'Photo'}</p>
                      <p className="text-caption-1-regular text-text-tertiary">Optional. Tap the + to add one. JPEG, PNG, WebP or GIF, up to 10 MB.</p>
                      {photoError && <p className="text-caption-1-regular text-error">{photoError}</p>}
                    </div>
                    <input ref={photoInput} type="file" accept="image/jpeg,image/png,image/webp,image/gif" onChange={handlePhoto} className="hidden" />
                  </div>
                )}
                <div className="space-y-1 sm:col-span-2">
                  <label className="block font-body font-body-medium text-body-medium text-text-primary">Full Name</label>
                  <input className={CONTROL} value={form.fullName} onChange={(e) => setForm(f => ({ ...f, fullName: e.target.value }))} />
                </div>
                <div className="space-y-1">
                  <label className="block font-body font-body-medium text-body-medium text-text-primary">Telephone</label>
                  <PhoneField
                    id="edit-customer-phone" original={customer.phone || ''}
                    dial={form.countryCode} national={form.phone}
                    onChange={({ dial, national }) => setForm(f => ({ ...f, countryCode: dial, phone: national }))}
                  />
                </div>
                <div className="space-y-1">
                  <label className="block font-body font-body-medium text-body-medium text-text-primary">Email</label>
                  <input className={CONTROL} type="email" value={form.email} onChange={(e) => setForm(f => ({ ...f, email: e.target.value }))} />
                </div>
                <Select
                  label="Gender"
                  options={genderOpt.options}
                  value={form.gender}
                  onChange={(val) => setForm(f => ({ ...f, gender: val }))}
                  placeholder="Select gender"
                />
                <Select
                  label="Pronouns"
                  options={pronounOpt.options}
                  value={form.pronouns}
                  onChange={(val) => setForm(f => ({ ...f, pronouns: val }))}
                  placeholder="Select pronouns"
                />
              </div>
            )}

            {subTab === 'moreInfo' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {MORE_INFO_FIELDS.map(({ key, label, placeholder }) => (
                    <div key={key} className="space-y-1">
                      <label className="block font-body font-body-medium text-body-medium text-text-primary">{label}</label>
                      <input className={CONTROL}
                        value={form[key]}
                        onChange={(e) => setForm(f => ({ ...f, [key]: e.target.value }))}
                        placeholder={placeholder}
                      />
                    </div>
                  ))}
                  <PhoneField {...additionalPhone.field} id="edit-customer-additional-phone" label="Additional Phone" className="space-y-1" />
                  <div className="space-y-1">
                    <label className="block font-body font-body-medium text-body-medium text-text-primary">Date of Birth</label>
                    <input
                      type="date"
                      value={form.dateOfBirth || ''}
                      onChange={(e) => setForm(f => ({ ...f, dateOfBirth: e.target.value }))}
                      className={CONTROL}
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block font-body font-body-medium text-body-medium text-text-primary">Tags</label>
                  {form.tags.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 pb-1">
                      {form.tags.map(tag => (
                        <span key={tag} className="inline-flex items-center gap-1 pl-2 pr-0.5 py-0.5 rounded-md text-caption-1-medium bg-background-secondary-default text-text-secondary">
                          {tag}
                          <Button variant="ghost" size="xs" iconOnly iconName="X" aria-label={`Remove ${tag}`} onClick={() => removeTag(tag)} />
                        </span>
                      ))}
                    </div>
                  )}
                  <input
                    type="text"
                    value={tagInput}
                    onChange={(e) => setTagInput(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTag(); } }}
                    onBlur={addTag}
                    placeholder="Add tag..."
                    className={CONTROL}
                  />
                  <p className="text-caption-1-medium text-text-secondary">Press Enter or comma to add a tag</p>
                </div>
              </div>
            )}
          </div>

          <div className="sticky bottom-0 bg-surface border-t border-border px-5 py-3 flex items-center justify-end gap-2">
            <Button variant="outline" size="sm" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button variant="primary" size="sm" onClick={handleSave} loading={saving}>Save</Button>
          </div>
    </ModalShell>
  );
};

export default CustomerEditModal;
