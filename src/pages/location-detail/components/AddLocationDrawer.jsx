import React, { useState } from 'react';
import Button from 'components/ui/Button';
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader } from 'components/base/drawer/drawer';
import { Input } from 'components/base/input/input';
import PhoneField, { usePhoneState } from '../../../components/ui/PhoneField';
import { InlineError } from '../../../components/ui/PanelFormKit';
import { friendlyError } from '../../../utils/friendlyError';
import { useBranch } from '../../../contexts/BranchContext';
import { createBranch, upsertBranchOpeningHours, updateBranchPhoto, uploadBranchPhoto } from '../../../services/api';
import BranchHoursEditor, { closesBeforeOpens } from './BranchHoursEditor';
import { TimeGateContext, useTimeGate } from '../../../hooks/useTimeGate';
import LocationPhotoField from './LocationPhotoField';

const DAY_LABELS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
// Monday to Saturday 10:00–18:00, Sunday closed: the usual week, so most locations only need a name.
const defaultHours = () => DAY_LABELS.map((dayLabel, dayOfWeek) => (
  dayOfWeek < 6 ? { dayOfWeek, dayLabel, startTime: '10:00', endTime: '18:00', isDayOff: false } : { dayOfWeek, dayLabel, startTime: null, endTime: null, isDayOff: true }
));

// Mounted only while the drawer is open, so every opening starts with an empty form.
const Form = ({ close, onCreated }) => {
  const { refreshBranches } = useBranch();
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [mapsUrl, setMapsUrl] = useState('');
  const phone = usePhoneState('', { kind: 'business' });
  const [hours, setHours] = useState(defaultHours);
  const [photoFile, setPhotoFile] = useState(null);
  const [photoPreview, setPhotoPreview] = useState('');
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [timeGap, reportTime] = useTimeGate();

  const save = async () => {
    if (!name.trim()) return setError('Name is required.');
    if (phone.problem) return setError(phone.problem);
    const badDay = hours.find(closesBeforeOpens);
    if (badDay) return setError(`${badDay.dayLabel} closes before it opens. Fix the hours to save.`);

    setSaving(true); setError(null);
    const created = await createBranch({ name: name.trim(), address: address.trim() || null, phone: phone.value || null, mapsUrl: mapsUrl.trim() || null });
    if (created.error) { setError(friendlyError(created.error, 'Operation failed.')); setSaving(false); return; }
    const id = created.data?.id;
    await refreshBranches(); // the location exists now, even if a step below fails

    let url = null;
    if (photoFile) {
      const up = await uploadBranchPhoto(id, photoFile);
      if (up.error) { setError(friendlyError(up.error, 'Saved location, but failed to upload photo.')); setSaving(false); return; }
      url = up.url;
    }
    const steps = [url && updateBranchPhoto(id, url), upsertBranchOpeningHours(id, hours)].filter(Boolean);
    const failed = (await Promise.all(steps)).find((r) => r.error);
    if (failed) { setError(friendlyError(failed.error, 'Saved location, but failed to save photo or hours.')); setSaving(false); return; }

    setSaving(false);
    onCreated?.();
    close();
  };

  return (
    <>
      <DrawerHeader title="Add location" description="A place customers can book. Rooms and staff are added to it afterwards." />
      <DrawerBody className="flex flex-col gap-6">
        <InlineError message={error} />
        <div>
          <p className="text-body-medium text-text-primary">Photo</p>
          <p className="mb-2 text-body-regular text-text-tertiary">Shown on the booking page. Optional.</p>
          <LocationPhotoField
            preview={photoPreview}
            onFileSelected={(file, err) => { if (err) return setError(err); setPhotoFile(file); setPhotoPreview(URL.createObjectURL(file)); setError(null); }}
            onRemove={() => { setPhotoFile(null); setPhotoPreview(''); }}
            uploading={saving && !!photoFile}
          />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input label="Name" isRequired placeholder="e.g. Lazimpat Studio" value={name} onChange={setName} autoFocus className="sm:col-span-2" />
          <Input label="Address" placeholder="Street, area, city" value={address} onChange={setAddress} className="sm:col-span-2" />
          <div><p className="mb-1.5 text-body-medium text-text-primary">Phone</p><PhoneField {...phone.field} id="loc-phone" kind="business" /></div>
          <Input label="Map link" hint="Optional. Sent on the booking confirmation." placeholder="https://maps.google.com/..." value={mapsUrl} onChange={setMapsUrl} />
        </div>
        <div>
          <p className="text-body-medium text-text-primary">Opening hours</p>
          <p className="mb-2 text-body-regular text-text-tertiary">Customers see these when they book.</p>
          <div className="rounded-2xl border border-border-table px-4 py-3"><TimeGateContext.Provider value={reportTime}><BranchHoursEditor rows={hours} onChange={setHours} /></TimeGateContext.Provider></div>
        </div>
      </DrawerBody>
      <DrawerFooter className="flex items-center justify-end gap-2">
        {timeGap && <p role="alert" className="mr-auto text-caption-1-medium text-error">Pick a time</p>}
        <Button variant="secondary" onClick={close} disabled={saving}>Cancel</Button>
        <Button loading={saving} onClick={save} disabled={saving || !name.trim() || timeGap}>Create location</Button>
      </DrawerFooter>
    </>
  );
};

const AddLocationDrawer = ({ isOpen, onOpenChange, onCreated }) => (
  <Drawer isOpen={isOpen} onOpenChange={onOpenChange} size="lg" placement="end">
    {({ close }) => <Form close={close} onCreated={onCreated} />}
  </Drawer>
);

export default AddLocationDrawer;
