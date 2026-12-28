import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import Button from 'components/ui/Button';
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader } from 'components/base/drawer/drawer';
import { InlineError } from '../../../components/ui/PanelFormKit';
import { friendlyError } from '../../../utils/friendlyError';
import { useAuth } from '../../../contexts/AuthContext';
import { useBranch } from '../../../contexts/BranchContext';
import { useOrg } from '../../../contexts/OrgContext';
import { useIndustry } from '../../../hooks/useIndustry';
import { createTherapist, fetchTherapistsForManagement, uploadStaffPhoto, upsertTherapistWorkingHours } from '../../../services/api';
import { EMPTY_FORM, DEFAULT_WORKING_HOURS, toProfileFields } from '../profileModel';
import ProfileSection from '../sections/ProfileSection';
import HoursSection from '../sections/HoursSection';
import { TimeGateContext, useTimeGate } from '../../../hooks/useTimeGate';

// The new-staff form in a side panel: the same sections as the profile page. Services are picked there, after saving.
const Form = ({ close, onCreated }) => {
  const navigate = useNavigate();
  const { orgSlug } = useParams();
  const { profile } = useAuth();
  const { branchId, branches, isOverall } = useBranch();
  const { enableStaffRatings } = useOrg();
  const { staffLabel } = useIndustry();
  const word = staffLabel.toLowerCase();
  const isAdmin = profile?.role === 'admin';

  const [form, setForm] = useState(EMPTY_FORM);
  const [hours, setHours] = useState(DEFAULT_WORKING_HOURS);
  const [photoFile, setPhotoFile] = useState(null);
  const [photoPreview, setPhotoPreview] = useState(null);
  const [positions, setPositions] = useState([]);
  const [picked, setPicked] = useState(null);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [timeGap, reportTime] = useTimeGate();

  // Same branch rule as the profile page: a manager or a one-branch tenant has no choice; on Overall an admin must pick.
  const single = (branches || []).length <= 1;
  const effectiveBranchId = profile?.role === 'manager' ? profile.branch_id
    : single && branches?.[0] ? branches[0].id
      : (picked ?? (isOverall ? '' : branchId));

  useEffect(() => {
    if (!effectiveBranchId) { setPositions([]); return; }
    fetchTherapistsForManagement(effectiveBranchId).then(({ data }) => {
      setPositions([...new Set((data || []).flatMap((t) => (t.position ? t.position.split('/').map((p) => p.trim()) : [])))].sort());
    });
  }, [effectiveBranchId]);

  const pickPhoto = (e) => {
    const file = e.target?.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type)) return setError('Only JPEG, PNG, WebP, and GIF images are allowed.');
    if (file.size > 2 * 1024 * 1024) return setError('Image must be less than 2.0MB.');
    setPhotoFile(file); setPhotoPreview(URL.createObjectURL(file)); setError(null);
  };

  const save = async (thenOpen) => {
    if (saving) return;
    if (!form.name.trim()) return setError(`${staffLabel} name is required.`);
    if (!effectiveBranchId) return setError(`Pick a branch for this ${word}.`);
    setSaving(true); setError(null);
    try {
      let fields = toProfileFields(form, '', enableStaffRatings && isAdmin); // checks the phone before anything is uploaded
      if (photoFile) {
        const up = await uploadStaffPhoto(photoFile);
        if (up.error) throw up.error;
        fields = { ...fields, photoUrl: up.url };
      }
      const created = await createTherapist({ ...fields, branchId: effectiveBranchId });
      if (created.error) throw created.error;
      const h = await upsertTherapistWorkingHours(created.data.id, hours);
      onCreated?.();
      close();
      // The person exists even if the hours did not save: their page is where to fix that.
      if (thenOpen || h.error) navigate(`/${orgSlug}/staff/${created.data.id}`);
    } catch (err) {
      setError(friendlyError(err, 'Save failed.')); setSaving(false);
    }
  };

  return (
    <>
      <DrawerHeader title={`Add ${word}`} description="Services are picked on their own page, once saved." />
      <DrawerBody className="flex flex-col gap-4">
        <ProfileSection editing isCreate inDrawer form={form} setForm={setForm} changed={[]} readOnly={false} isAdmin={isAdmin} enableStaffRatings={enableStaffRatings}
          allPositionNames={positions} staffLabel={staffLabel} photoPreview={photoPreview} uploadingPhoto={saving && !!photoFile}
          onPhotoChange={pickPhoto} onRemovePhoto={() => { setPhotoFile(null); setPhotoPreview(null); }}
          branchField={{ label: 'Branch', value: effectiveBranchId || '', options: (branches || []).filter((b) => b.is_active !== false).map((b) => ({ value: b.id, label: b.name })),
            editable: profile?.role !== 'manager' && !single, onChange: setPicked }} />
        <div>
          <p className="text-body-medium text-text-primary">Working hours</p>
          <TimeGateContext.Provider value={reportTime}><HoursSection editing isCreate compact rows={hours} savedRows={DEFAULT_WORKING_HOURS} onChange={setHours} readOnly={false} locked={!effectiveBranchId} /></TimeGateContext.Provider>
        </div>
      </DrawerBody>
      {/* One row on phone too: the stacked default took a sixth of the screen. */}
      <DrawerFooter className="flex flex-row flex-wrap items-center justify-end gap-2">
        {/* The error sits by the buttons: the form is long and the top is usually scrolled away. */}
        {(timeGap || error) && <div className="w-full"><InlineError message={timeGap ? 'Pick a time' : error} /></div>}
        <Button variant="secondary" onClick={close} disabled={saving}>Cancel</Button>
        <Button variant="secondary" onClick={() => save(true)} disabled={saving || !form.name.trim() || timeGap}><span className="sm:hidden">Set up more</span><span className="max-sm:hidden">Create and set up more</span></Button>
        <Button loading={saving} onClick={() => save(false)} disabled={saving || !form.name.trim() || timeGap}>Create {word}</Button>
      </DrawerFooter>
    </>
  );
};

const AddStaffDrawer = ({ isOpen, onOpenChange, onCreated }) => (
  <Drawer isOpen={isOpen} onOpenChange={onOpenChange} size="lg" placement="end" isDismissable={false}>
    {({ close }) => <Form close={close} onCreated={onCreated} />}
  </Drawer>
);

export default AddStaffDrawer;
