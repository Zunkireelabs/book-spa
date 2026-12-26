import { SettingsCard, SettingsRow, SettingsError } from '../Settings/SettingsKit';
import { friendlyError } from '../../../../utils/friendlyError';
import React, { useEffect, useState } from 'react';
import Icon from '../../../../components/AppIcon';
import Button from '../../../../components/ui/Button';
import { useOrg } from '../../../../contexts/OrgContext';
import { updateOrgProfileSetting, updateOrgBranding, uploadOrgBrandingImage } from '../../../../services/api';
import { useIndustry } from '../../../../hooks/useIndustry';

import { Textarea } from 'components/base/textarea/textarea';
const LIST_FIELDS = [
  { key: 'amenities', label: 'Amenities', placeholder: 'e.g. Free WiFi' },
  { key: 'included_with_visit', label: 'Included With Every Visit', placeholder: 'e.g. Welcome drink' },
  { key: 'optional_extras', label: 'Optional Extras', placeholder: null },
];

const ListFieldEditor = ({ label, placeholder, items, onChange }) => {
  const [draft, setDraft] = useState('');

  const addItem = () => {
    const value = draft.trim();
    if (!value) return;
    onChange([...items, value]);
    setDraft('');
  };

  const removeItem = (index) => {
    onChange(items.filter((_, i) => i !== index));
  };

  return (
    <div>
      <div className="space-y-2">
        {items.map((item, index) => (
          <div key={`${item}-${index}`} className="flex items-center gap-2">
            <span className="flex-1 px-3 py-1.5 bg-background border border-border rounded-spa text-sm text-text-primary">
              {item}
            </span>
            <Button variant="ghost" size="xs" iconOnly iconName="X" onClick={() => removeItem(index)} aria-label={`Remove ${item}`} />
          </div>
        ))}
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addItem(); } }}
            placeholder={placeholder}
            className="flex-1 px-3 py-1.5 border border-border rounded-spa text-sm focus:outline-hidden focus:ring-1 focus:ring-primary"
          />
          <Button variant="outline" size="sm" iconName="Plus" iconSize={14} onClick={addItem}>
            Add
          </Button>
        </div>
      </div>
    </div>
  );
};

const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

// Logo/hero upload field — same preview/replace/remove pattern as staff-detail's
// PersonalInfoFields photo upload. Selecting a file only swaps the local preview (via
// an object URL); the actual upload happens when the parent's Save Branding runs, so
// picking the wrong file and immediately picking another doesn't burn two uploads.
const BrandingImageField = ({ label, hint, preview, onFileSelected, onRemove, uploading }) => {
  const handleChange = (e) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // let re-selecting the same file re-fire onChange
    if (!file) return;
    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      onFileSelected(null, 'Only JPEG, PNG, WebP, and GIF images are allowed.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      onFileSelected(null, 'Image must be less than 5MB.');
      return;
    }
    onFileSelected(file, null);
  };

  const picker = <input type="file" accept={ALLOWED_IMAGE_TYPES.join(',')} onChange={handleChange} className="hidden" />;
  return (
    <SettingsRow title={label} help={uploading ? 'Uploading…' : hint}>
      <div className="flex items-center gap-2">
        <span className="flex size-12 items-center justify-center overflow-hidden rounded-lg bg-background-secondary-default">
          {preview ? <img src={preview} alt={`${label} preview`} className="size-full object-cover" /> : <Icon name="Image" size={20} className="text-text-tertiary" />}
        </span>
        <label className="cursor-pointer rounded-2lg border border-border-button-default px-3 py-1.5 text-body-medium text-text-primary hover:bg-background-secondary-default focus-within:ring-2 focus-within:ring-border-button-active">
          {preview ? 'Replace' : 'Upload'}
          {picker}
        </label>
        {preview && <Button variant="ghost" size="sm" iconOnly iconName="Trash2" aria-label={`Remove ${label}`} onClick={onRemove} />}
      </div>
    </SettingsRow>
  );
};

const ProviderProfilePanel = () => {
  const { examples } = useIndustry();
  const org = useOrg();
  const { refreshOrg } = org;
  const [saving, setSaving] = useState(null);
  const [openList, setOpenList] = useState(null);
  const [error, setError] = useState(null);

  const [about, setAbout] = useState(org.org?.settings?.about ?? '');
  const [cancellationPolicy, setCancellationPolicy] = useState(org.org?.settings?.cancellation_policy ?? '');
  // logoPreview/heroPreview are what's shown — either the org's saved URL, an
  // objectURL for a just-picked file (not yet uploaded), or '' if removed.
  // logoFile/heroFile hold the picked File, uploaded only when Save Branding runs.
  const [logoPreview, setLogoPreview] = useState(org.org?.logo_url ?? '');
  const [logoFile, setLogoFile] = useState(null);
  const [heroPreview, setHeroPreview] = useState(org.org?.hero_image_url ?? '');
  const [heroFile, setHeroFile] = useState(null);

  // OrgContext loads org asynchronously, so useState's one-time initializer above
  // mounts with org.org === null on a hard reload and seeds every field to '' — the
  // first Save would then write empty strings over real content. Re-seed once org
  // resolves. Keyed on the id (not the org object identity, which can change on
  // every refreshOrg()) so this fires once per org, not on every re-render, and
  // can't clobber an in-progress edit.
  useEffect(() => {
    if (!org.org?.id) return;
    setAbout(org.org.settings?.about ?? '');
    setCancellationPolicy(org.org.settings?.cancellation_policy ?? '');
    setLogoPreview(org.org.logo_url ?? '');
    setLogoFile(null);
    setHeroPreview(org.org.hero_image_url ?? '');
    setHeroFile(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [org.org?.id]);

  const settingsLists = {
    amenities: org.org?.settings?.amenities || [],
    included_with_visit: org.org?.settings?.included_with_visit || [],
    optional_extras: org.org?.settings?.optional_extras || [],
  };

  const saveSetting = async (key, value) => {
    setSaving(key);
    setError(null);
    const result = await updateOrgProfileSetting(key, value);
    if (result.error) {
      setError(friendlyError(result.error, 'Failed to save.'));
    } else {
      await refreshOrg();
    }
    setSaving(null);
  };

  const handleLogoSelected = (file, validationError) => {
    if (validationError) { setError(validationError); return; }
    setLogoFile(file);
    setLogoPreview(URL.createObjectURL(file));
    setError(null);
  };
  const handleRemoveLogo = () => { setLogoFile(null); setLogoPreview(''); };

  const handleHeroSelected = (file, validationError) => {
    if (validationError) { setError(validationError); return; }
    setHeroFile(file);
    setHeroPreview(URL.createObjectURL(file));
    setError(null);
  };
  const handleRemoveHero = () => { setHeroFile(null); setHeroPreview(''); };

  const saveBranding = async () => {
    setSaving('branding');
    setError(null);

    let finalLogoUrl = logoPreview;
    if (logoFile) {
      const { url, error: uploadErr } = await uploadOrgBrandingImage('logo', logoFile);
      if (uploadErr) { setError(friendlyError(uploadErr, 'Failed to upload logo.')); setSaving(null); return; }
      finalLogoUrl = url;
    }

    let finalHeroUrl = heroPreview;
    if (heroFile) {
      const { url, error: uploadErr } = await uploadOrgBrandingImage('hero', heroFile);
      if (uploadErr) { setError(friendlyError(uploadErr, 'Failed to upload hero image.')); setSaving(null); return; }
      finalHeroUrl = url;
    }

    const result = await updateOrgBranding({ logoUrl: finalLogoUrl, heroImageUrl: finalHeroUrl });
    if (result.error) {
      setError(friendlyError(result.error, 'Failed to save branding.'));
    } else {
      setLogoFile(null);
      setHeroFile(null);
      await refreshOrg();
    }
    setSaving(null);
  };

  return (
    <div className="space-y-4">
      {error && <SettingsError onDismiss={() => setError(null)}>{error}</SettingsError>}

      <SettingsCard title="Branding">
        <BrandingImageField label="Logo" hint="PNG, JPG, WebP or GIF. Max 5MB." preview={logoPreview}
          onFileSelected={handleLogoSelected} onRemove={handleRemoveLogo} uploading={saving === 'branding' && !!logoFile} />
        <BrandingImageField label="Hero image" hint="Banner on the booking page. Max 5MB." preview={heroPreview}
          onFileSelected={handleHeroSelected} onRemove={handleRemoveHero} uploading={saving === 'branding' && !!heroFile} />
        <div className="flex justify-end p-3">
          <Button size="sm" loading={saving === 'branding'} onClick={saveBranding}>Save branding</Button>
        </div>
      </SettingsCard>

      <section className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-body-medium text-text-primary">About</h3>
          <Button variant="secondary" size="xs" loading={saving === 'about'} onClick={() => saveSetting('about', about)}>Save about</Button>
        </div>
        <Textarea aria-label="About" value={about} onChange={(v) => setAbout(v)} rows={4} placeholder="A short description shown on the Overview tab of the booking page." />
      </section>

      <SettingsCard title="Lists">
        {LIST_FIELDS.map((field) => (
          <div key={field.key}>
            <SettingsRow title={field.label} help={settingsLists[field.key].join(' · ') || 'Nothing added yet'}>
              <Button variant="secondary" size="sm" aria-expanded={openList === field.key} onClick={() => setOpenList(openList === field.key ? null : field.key)}>{openList === field.key ? 'Done' : 'Edit'}</Button>
            </SettingsRow>
            {openList === field.key && (
              <div className="px-4 pb-4">
                <ListFieldEditor label={field.label} placeholder={field.placeholder || `e.g. ${examples.extra}`} items={settingsLists[field.key]} onChange={(next) => saveSetting(field.key, next)} />
              </div>
            )}
          </div>
        ))}
      </SettingsCard>

      <section className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-body-medium text-text-primary">Cancellation policy</h3>
          <Button variant="secondary" size="xs" loading={saving === 'cancellation_policy'} onClick={() => saveSetting('cancellation_policy', cancellationPolicy)}>Save policy</Button>
        </div>
        <Textarea aria-label="Cancellation policy" value={cancellationPolicy} onChange={(v) => setCancellationPolicy(v)} rows={4} placeholder="Shown on the Policies tab of the booking page." />
      </section>
    </div>
  );
};

export default ProviderProfilePanel;
